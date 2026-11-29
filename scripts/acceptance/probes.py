"""Real checks against today's jarvisd (Contract A). Each reads daemon state and raises CheckFailed
when it is wrong; every RPC it makes is recorded as evidence by LiveContext.call.

Only methods that exist in daemon/src/ControlServer.cpp today are used. Checks are read-only or
clean up after themselves (the probe session is deleted at the end of the run; the restart probe
removes its test rule).
"""

from __future__ import annotations

import asyncio
import os
import subprocess
import time

from verifier import CheckFailed


def _require(cond: bool, msg: str) -> None:
    if not cond:
        raise CheckFailed(msg)


# --- transport / sessions ------------------------------------------------------------------------

async def ping(ctx) -> None:
    r = await ctx.call("ping")
    _require(r.get("pong") is True, f"ping did not pong: {r}")


async def status_reports_real_state(ctx) -> None:
    """status.get carries the running build and live counters (what boot lines must be built from)."""
    r = await ctx.call("status.get")
    for k in ("version", "sessions_live", "mcp"):
        _require(k in r, f"status.get missing {k!r}")
    _require(isinstance(r["sessions_live"], int), "sessions_live is not a number")


async def session_opened_fanout(ctx) -> None:
    """session.create yields an unsolicited session.opened for the same id on a subscribed socket
    (the single choke-point every surface relies on to show the same session)."""
    sid = await ctx.probe_session()
    data = await ctx.wait_event("session.opened", lambda d: d.get("session_id") == sid, timeout=20.0)
    _require(data is not None, f"no session.opened event for {sid} within 20s")


async def session_listed(ctx) -> None:
    sid = await ctx.probe_session()
    r = await ctx.call("session.list")
    rows = r.get("sessions", r.get("items", []))
    ids = [s.get("id", s.get("session_id")) for s in rows if isinstance(s, dict)]
    _require(sid in ids, f"probe session {sid} not in session.list ({len(ids)} sessions)")


async def session_history_windowed(ctx) -> None:
    """The windowed history page (what a reconnecting client replays) answers for a real session."""
    sid = await ctx.probe_session()
    r = await ctx.call("session.history", {"session_id": sid, "compact": True, "limit": 20})
    _require(isinstance(r.get("events"), list), "session.history returned no events list")
    _require("has_more" in r, "windowed session.history has no has_more")
    sess = r.get("session", {})
    _require(sess.get("id", sid) == sid, f"history is for another session: {sess.get('id')}")


async def history_unknown_session_refused(ctx) -> None:
    err = await ctx.expect_error("session.history", {"session_id": "acceptance-no-such-session"})
    _require(err.get("code") == "no_session", f"unexpected error code {err.get('code')}")


async def session_streams_reply(ctx) -> None:
    """A real turn streams NormalizedBrainEvents back (needs a signed-in brain on the daemon)."""
    sid = await ctx.probe_session()
    await ctx.call("session.subscribe", {"session_id": sid})
    await ctx.call("session.send", {"session_id": sid, "text": "Reply with exactly the word PONG and stop."})

    def terminal(d):
        return d.get("session_id") == sid and d.get("ev", {}).get("kind") in ("message", "final", "error")

    data = await ctx.wait_event("session.event", terminal, timeout=float(ctx.env.get("JARVIS_ACCEPT_TURN_S", "120")))
    _require(data is not None, "no message/final/error event for the turn")
    kind = data.get("ev", {}).get("kind")
    _require(kind != "error", f"brain turn errored: {data.get('ev')}")
    hist = await ctx.call("session.history", {"session_id": sid, "compact": True, "limit": 50})
    _require(len(hist.get("events", [])) > 0, "the streamed turn was not persisted to history")


# --- approvals / policy --------------------------------------------------------------------------

async def forged_approval_refused(ctx) -> None:
    """A daemon-gated approval id that was never issued (forged/enumerated) is refused; only ids in
    the pending-approval registry for that exact session resolve (ControlServer::respondApprovalFor)."""
    sid = await ctx.probe_session()
    err = await ctx.expect_error("approval.respond",
                                 {"session_id": sid, "approval_id": f"takeover-{sid}", "decision": "allow"})
    _require("pending approval" in err.get("message", "") or err.get("code") == "no_session",
             f"refused for an unexpected reason: {err}")


async def policy_decides(ctx) -> None:
    """The daemon (not the client) evaluates a tool call against the stored trust rules."""
    r = await ctx.call("policy.test", {"tool": "acceptance.probe_tool", "app": ""})
    _require(r.get("action") in ("allow", "ask", "deny"), f"policy.test gave no decision: {r}")
    lst = await ctx.call("policy.list")
    _require("default" in lst and isinstance(lst.get("rules"), list),
             f"policy.list has no default/rules: {sorted(lst)}")


async def settings_expose_no_secrets(ctx) -> None:
    """Clients only ever see whether a key is set, never its value."""
    r = await ctx.call("settings.get")
    flags = r.get("api_keys_set", {})
    _require(isinstance(flags, dict), "settings.get has no api_keys_set map")
    bad = [k for k, v in flags.items() if not isinstance(v, bool)]
    _require(not bad, f"api_keys_set leaks non-boolean values for {bad}")


# --- devices / tools / schedules -----------------------------------------------------------------

async def devices_listed_without_keys(ctx) -> None:
    r = await ctx.call("devices.list")
    devs = r.get("devices")
    _require(isinstance(devs, list), "devices.list returned no devices array")
    for d in devs:
        _require("id" in d and "last_seen" in d, f"device row missing id/last_seen: {sorted(d)}")
        leaked = [k for k in d if k in ("pubkey", "public_key", "private_key", "secret", "token")]
        _require(not leaked, f"device row exposes key material: {leaked}")


async def revoke_unknown_device_refused(ctx) -> None:
    err = await ctx.expect_error("devices.revoke", {"id": "acceptance-no-such-device"})
    _require(err.get("code") == "no_device", f"unexpected error code {err.get('code')}")


async def shared_tool_registry(ctx) -> None:
    """One registry serves every session: the built-in computer-use server is in mcp.list."""
    r = await ctx.call("mcp.list")
    ids = [s.get("id") for s in r.get("servers", [])]
    _require("computer-use" in ids, f"mcp.list has no built-in computer-use ({ids})")


async def schedules_listed(ctx) -> None:
    r = await ctx.call("schedule.list")
    _require(isinstance(r.get("schedules"), list), "schedule.list returned no schedules array")


# --- global rule 3: user rules survive restarts --------------------------------------------------

async def rule_survives_restart(ctx) -> None:
    """Add a deny rule, restart jarvisd with JARVIS_ACCEPT_RESTART_CMD, reconnect, and prove the rule
    is still stored and still decides. The rule is removed afterwards."""
    from client import ControlClient  # local import: only the live run needs websockets

    rule_id = f"acceptance-rule3-{int(time.time())}"
    tool = "acceptance.rule3_probe"
    await ctx.call("policy.add", {"id": rule_id, "tool": tool, "app": "", "action": "deny",
                                  "note": "acceptance suite: global rule 3 restart probe"})
    try:
        before = await ctx.call("policy.test", {"tool": tool, "app": ""})
        _require(before.get("action") == "deny", f"new rule did not decide before restart: {before}")
        cmd = ctx.env["JARVIS_ACCEPT_RESTART_CMD"]
        proc = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=120)
        ctx.note("restart command", {"cmd": cmd, "rc": proc.returncode, "stderr": proc.stderr[-300:]})
        _require(proc.returncode == 0, f"restart command failed rc={proc.returncode}")
        # Reconnect: the old socket died with the daemon.
        await ctx.client.close()
        deadline = time.monotonic() + 60
        while True:
            try:
                ctx.client = await ControlClient.connect(ctx.env)
                break
            except Exception:  # noqa: BLE001
                if time.monotonic() > deadline:
                    raise CheckFailed("daemon did not come back within 60s of the restart")
                await asyncio.sleep(1.0)
        after = await ctx.call("policy.test", {"tool": tool, "app": ""})
        _require(after.get("action") == "deny" and after.get("rule_id") == rule_id,
                 f"rule did not survive the restart: {after}")
    finally:
        try:
            await ctx.call("policy.remove", {"id": rule_id})
        except Exception:  # noqa: BLE001
            pass


# Env switches for checks that need more than a reachable daemon.
NEEDS_BRAIN = ("JARVIS_ACCEPT_BRAIN",)            # a brain signed in on the daemon (a real turn)
NEEDS_RESTART = ("JARVIS_ACCEPT_RESTART_CMD",)    # e.g. "systemctl --user restart jarvisd"

__all__ = [n for n in dir() if not n.startswith("_") and n not in ("asyncio", "os", "subprocess", "time")]
