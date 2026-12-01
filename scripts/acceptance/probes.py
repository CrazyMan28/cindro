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
    subscription = await ctx.call("session.subscribe", {"session_ids": [sid]})
    _require(sid in subscription.get("subscribed", []), f"session {sid} was not subscribed")
    timeout = float(ctx.env.get("JARVIS_ACCEPT_TURN_S", "120"))
    sent = await ctx.call("session.send", {"session_id": sid, "text": "Reply with exactly the word PONG and stop."})
    _require(sent.get("accepted") is True, "the daemon did not accept the turn")
    deadline = time.monotonic() + timeout

    def outcome(data):
        event = data.get("ev", {})
        return data.get("session_id") == sid and (
            event.get("kind") in ("final", "error")
            or (event.get("kind") == "message" and event.get("role") == "assistant")
        )

    data = await ctx.wait_event("session.event", outcome, timeout=timeout)
    _require(data is not None, "no assistant reply or terminal event for the turn")
    reply = data["ev"]
    _require(reply.get("kind") != "error", f"brain turn errored: {reply}")
    _require(reply.get("kind") == "message" and reply.get("text"), "the turn ended without an assistant reply")
    seq = data.get("seq")
    _require(isinstance(seq, int), "the assistant reply arrived without a history sequence")

    def terminal(data):
        return (data.get("session_id") == sid and data.get("seq", -1) > seq
                and data.get("ev", {}).get("kind") in ("final", "error"))

    finished = await ctx.wait_event("session.event", terminal, timeout=max(0, deadline - time.monotonic()))
    _require(finished is not None, "the turn did not finish after streaming a reply")
    result = finished["ev"]
    _require(result.get("kind") != "error", f"brain turn errored after streaming a reply: {result}")
    _require(not result.get("cancelled"), "the turn was cancelled")

    hist = await ctx.call("session.history", {"session_id": sid, "compact": True, "limit": 50})
    _require(any(
        row.get("seq") == seq and row.get("ev") == reply for row in hist.get("events", [])
    ), "the streamed assistant reply was not persisted to history")


# --- approvals / policy --------------------------------------------------------------------------

async def forged_approval_refused(ctx) -> None:
    """A daemon-gated approval id that was never issued (forged/enumerated) is refused; only ids in
    the pending-approval registry for that exact session resolve (ControlServer::respondApprovalFor)."""
    sid = await ctx.probe_session()
    err = await ctx.expect_error("approval.respond",
                                 {"session_id": sid, "approval_id": f"takeover-{sid}", "decision": "allow"})
    _require("pending approval" in err.get("message", "") or err.get("code") == "no_session",
             f"refused for an unexpected reason: {err}")


def _forbidden(resp: dict) -> bool:
    return resp.get("ok") is False and (resp.get("error") or {}).get("code") == "forbidden"


async def forged_identity_denied(ctx) -> None:
    """E44.01/E44.02: identity = which token a caller holds. A forged token is refused at connect;
    the restricted ENGINE token (what any model-reachable process holds) is refused every
    authority mutation with "forbidden", and the refusal is audited with actor=engine."""
    import os

    import client as _client
    try:
        forged = await _client.ControlClient.connect(ctx.env, token="forged-" + os.urandom(8).hex(),
                                                     timeout=5)
        try:
            r = await forged.request("ping", {}, timeout=5)
        except Exception as exc:  # noqa: BLE001 -- closed by the daemon: that IS the refusal
            r = {"ok": False, "error": {"code": "closed", "message": str(exc)}}
        finally:
            await forged.close()
    except Exception as exc:  # noqa: BLE001
        r = {"ok": False, "error": {"code": "connect_refused", "message": f"{type(exc).__name__}"}}
    ctx.note("forged token ping", r)
    _require(r.get("ok") is not True, f"a forged token was accepted: {r}")
    for method, params in [("policy.set_default", {"action": "allow"}),
                           ("policy.add", {"tool": "*", "action": "allow"}),
                           ("settings.set", {"patch": {"agent_mode": "build"}}),
                           ("plan.approve", {"session_id": "acceptance-probe"}),
                           ("approval.respond", {"session_id": "", "approval_id": "ask-0", "decision": "allow"})]:
        resp = await ctx.engine_call(method, params)
        _require(_forbidden(resp), f"engine token was not refused {method}: {resp}")
    rows = (await ctx.call("audit.list", {"limit": 60})).get("entries", [])
    _require(any(e.get("actor") == "engine" and e.get("tool") == "policy.set_default"
                 and e.get("ok") is False for e in rows),
             "the refused engine policy.set_default is not in audit.list with actor=engine")


async def direct_calls_blocked_at_boundary(ctx) -> None:
    """E44: a caller that skips the user's desktop (a model shell, the engine, an external agent
    bridge — anything holding only the engine token) is refused the paths that would let it act
    with the user's authority: hooks (host shell), approving asks or plans, installing servers or
    plugins, and real-screen take-over."""
    for method, params in [("hooks.add", {"event": "Stop", "command": "true"}),
                           ("hooks.test", {"event": "Stop"}),
                           ("approval.respond", {"session_id": "", "approval_id": "plan-0", "decision": "allow"}),
                           ("plan.approve", {"session_id": "acceptance-probe"}),
                           ("mcp.add", {"name": "x", "transport": "http", "endpoint": "http://127.0.0.1:9/mcp"}),
                           ("plugins.install", {"id": "x", "approve": True}),
                           ("take_over.request", {"session_id": "acceptance-probe"}),
                           ("phone.policy.set", {"capability": "spend_money", "value": "allow"})]:
        resp = await ctx.engine_call(method, params)
        _require(_forbidden(resp), f"engine token was not refused {method}: {resp}")
    # ...while the engine's own legitimate calls still work (it is scoped, not bricked).
    resp = await ctx.engine_call("plan.status", {"session_id": ""})
    _require(resp.get("ok") is True, f"engine token lost plan.status: {resp}")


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
        # Reconnect (admin + the cached engine connection): both died with the daemon.
        await _reconnect(ctx)
        after = await ctx.call("policy.test", {"tool": tool, "app": ""})
        _require(after.get("action") == "deny" and after.get("rule_id") == rule_id,
                 f"rule did not survive the restart: {after}")
    finally:
        try:
            await ctx.call("policy.remove", {"id": rule_id})
        except Exception:  # noqa: BLE001
            pass


# --- E07: audit chain, emergency stop, watchdog -------------------------------------------------

async def audit_chain_verifies(ctx) -> None:
    """The daemon's audit log is hash-chained (E07.01): audit.verify walks it and the newest rows
    link prev_hash -> hash."""
    v = await ctx.call("audit.verify")
    _require(v.get("ok") is True, f"audit chain does not verify: {v}")
    rows = (await ctx.call("audit.list", {"limit": 2})).get("entries", [])
    if len(rows) == 2:
        _require(rows[0].get("prev_hash") == rows[1].get("hash") and len(rows[0].get("hash", "")) == 64,
                 f"newest audit rows are not chained: {rows}")


async def emergency_status_reported(ctx) -> None:
    """emergency.status answers from daemon state alone (no model): latch, queue and schedules."""
    st = await ctx.call("emergency.status")
    for k in ("engaged", "schedules_paused", "queue_paused", "busy_sessions"):
        _require(k in st, f"emergency.status missing {k!r}")
    _require(st["engaged"] == st["queue_paused"], f"queue pause does not follow the latch: {st}")


async def _reconnect(ctx, timeout: float = 60.0) -> None:
    from client import ControlClient  # local import: only the live run needs websockets
    try:
        await ctx.client.close()
    except Exception:  # noqa: BLE001
        pass
    # The cached ENGINE-token connection (E44 engine_call) died with the daemon too.
    eng = ctx.cache.pop("engine_client", None)
    if eng is not None:
        try:
            await eng.close()
        except Exception:  # noqa: BLE001
            pass
    deadline = time.monotonic() + timeout
    while True:
        try:
            ctx.client = await ControlClient.connect(ctx.env)
            return
        except Exception:  # noqa: BLE001
            if time.monotonic() > deadline:
                raise CheckFailed(f"daemon did not come back within {timeout:.0f}s")
            await asyncio.sleep(1.0)


async def emergency_stop_survives_restart(ctx) -> None:
    """E07.05 on a DISPOSABLE daemon: emergency.stop engages with no model, refuses new turns,
    holds new queue work and schedules, and is still engaged after a restart; resume releases."""
    queued = None
    try:
        r = await ctx.call("emergency.stop", {"reason": "acceptance: E07.05 probe"})
        _require(r.get("engaged") is True and r.get("schedules_paused") is True, f"stop did not engage: {r}")
        sid = await ctx.probe_session()
        err = await ctx.expect_error("session.send", {"session_id": sid, "text": "hello"})
        _require(err.get("code") == "emergency_stop", f"turn not refused while stopped: {err}")
        queued = (await ctx.call("queue.add", {"title": "acceptance-estop", "prompt": "must stay queued",
                                               "profile": "coder"})).get("id")
        await asyncio.sleep(6.0)  # > one 5 s dispatcher tick
        item = (await ctx.call("queue.get", {"id": queued})).get("item", {})
        _require(item.get("status") == "pending", f"queue item ran while stopped: {item.get('status')}")
        proc = subprocess.run(ctx.env["JARVIS_ACCEPT_RESTART_CMD"], shell=True, capture_output=True,
                              text=True, timeout=120)
        ctx.note("restart command", {"rc": proc.returncode, "stderr": proc.stderr[-300:]})
        _require(proc.returncode == 0, f"restart command failed rc={proc.returncode}")
        await _reconnect(ctx)
        st = await ctx.call("emergency.status")
        _require(st.get("engaged") is True and st.get("schedules_paused") is True,
                 f"stop did not survive the restart: {st}")
    finally:
        # Cancel the held item BEFORE resuming so it never runs; remove only takes
        # finished rows. Each step on its own so one failure can't skip the resume.
        for method, params in (("queue.cancel", {"id": queued}), ("queue.remove", {"id": queued}),
                               ("emergency.resume", {})):
            if method.startswith("queue.") and not queued:
                continue
            try:
                await ctx.call(method, params)
            except Exception:  # noqa: BLE001
                pass
    st = await ctx.call("emergency.status")
    _require(st.get("engaged") is False, f"resume did not release: {st}")


async def watchdog_brings_daemon_back(ctx) -> None:
    """E07.03: kill jarvisd (JARVIS_ACCEPT_KILL_CMD), run the no-LLM watchdog
    (JARVIS_ACCEPT_WATCHDOG_CMD, e.g. "CINDRO_WATCHDOG_FAILS_BEFORE_RESTART=1 cindro-watchdog check"),
    and prove the daemon answers again."""
    before = await ctx.call("status.get")
    kill = subprocess.run(ctx.env["JARVIS_ACCEPT_KILL_CMD"], shell=True, capture_output=True, text=True,
                          timeout=60)
    ctx.note("kill command", {"rc": kill.returncode})
    await asyncio.sleep(1.0)
    wd = subprocess.run(ctx.env["JARVIS_ACCEPT_WATCHDOG_CMD"], shell=True, capture_output=True, text=True,
                        timeout=300)
    ctx.note("watchdog", {"rc": wd.returncode, "log": wd.stderr[-400:]})
    _require(wd.returncode == 0, f"watchdog failed rc={wd.returncode}")
    await _reconnect(ctx)
    r = await ctx.call("ping")
    _require(r.get("pong") is True, "daemon did not answer after the watchdog ran")
    after = await ctx.call("status.get")
    ctx.note("versions", {"before": before.get("version"), "after": after.get("version")})

# --- cindro-core installer (E03.08) ---------------------------------------------------------------

async def pairing_codes_for_laptop_and_phone(ctx) -> None:
    """The two RPCs the installer's last step (packaging/cindro-core/cindro-pair.py) prints: a phone
    pairing code + QR payload, and the laptop's Outpost one-liner from the hub on cindro-core."""
    phone = await ctx.call("devices.pair_start")
    code = str(phone.get("code", ""))
    _require(len(code) == 6 and code.isdigit(), f"devices.pair_start gave no 6-digit code: {phone}")
    _require(bool(phone.get("payload")), "devices.pair_start gave no QR payload")
    lap = await ctx.call("outpost.pair_start", {"name": "acceptance-probe", "os_hint": "linux"})
    cmd = str(lap.get("install_cmd_linux", ""))
    _require(cmd.startswith("curl -fsSL ") and cmd.endswith("| bash"),
             f"outpost.pair_start gave no laptop one-liner: {lap}")


# Env switches for checks that need more than a reachable daemon.
# --- E05 / E06: one event stream, durable task fabric -------------------------------------------

async def resend_dropped(ctx) -> None:
    """E05.02: a request re-sent with the same request_id (a client's outbox replay after a
    reconnect) is executed once; the resend gets the first answer back, flagged."""
    rid = f"acceptance-resend-{int(time.time() * 1000)}"
    params = {"title": "acceptance resend probe", "prompt": "acceptance probe: do nothing",
              "request_id": rid}
    first = await ctx.call("task.create", dict(params, spec={"not_before": 4102444800000}))
    second = await ctx.call("task.create", dict(params, spec={"not_before": 4102444800000}))
    try:
        _require(first.get("id") and first["id"] == second.get("id"), f"two tasks for one request: {first} {second}")
        _require(second.get("idempotent_replay") is True and "idempotent_replay" not in first,
                 f"resend not flagged as a replay: {second}")
        ctx.note("task id", first["id"])
    finally:
        await ctx.call("task.cancel", {"id": first.get("id", "")})


async def one_task_per_dispatch(ctx) -> None:
    """E06.02: a duplicate dispatch (same idempotency key) yields the SAME task, not a second one."""
    key = f"acceptance-dispatch-{int(time.time() * 1000)}"
    spec = {"not_before": 4102444800000}  # parked far in the future: the probe never runs work
    a = await ctx.call("task.create", {"title": "dup", "prompt": "acceptance probe", "idempotency_key": key, "spec": spec})
    b = await ctx.call("task.create", {"title": "dup", "prompt": "acceptance probe", "idempotency_key": key, "spec": spec})
    try:
        _require(a.get("id") == b.get("id") and b.get("existed") is True, f"duplicate dispatch made two tasks: {a} {b}")
    finally:
        await ctx.call("task.cancel", {"id": a.get("id", "")})


async def real_screen_only_in_words(ctx) -> None:
    """E06.11: the real screen is chosen only when the user's words ask for it."""
    plain = await ctx.call("task.route", {"text": "click through the settings dialog"})
    asked = await ctx.call("task.route", {"text": "use my real screen to click through the settings dialog"})
    ctx.note("routes", {"plain": plain, "asked": asked})
    _require(plain.get("where") != "real_screen", f"real screen chosen without being asked: {plain}")
    _require(asked.get("where") in ("real_screen", "queue_until_online", "none"),
             f"explicit request for the real screen not honoured: {asked}")
    if asked.get("where") == "real_screen":
        _require("asks" in asked.get("label", "").lower(), f"real screen must ask first: {asked}")


async def web_task_on_server_no_picker(ctx) -> None:
    """E06.04/E06.11: web work runs on the bot's own server desktop; a target picker field is refused."""
    r = await ctx.call("task.route", {"text": "open the Canvas page and list this week's due dates"})
    _require(r.get("where") == "server_desktop", f"web task not on the server desktop: {r}")
    err = await ctx.expect_error("task.create", {"title": "x", "prompt": "x", "target": "agent"})
    _require(err.get("code") == "bad_request", f"unexpected refusal: {err}")


async def laptop_files_only_when_named(ctx) -> None:
    """E06.04: laptop files are borrowed only because the task names them."""
    plain = await ctx.call("task.route", {"text": "summarise the release notes"})
    named = await ctx.call("task.route", {"text": "summarise notes.md on my laptop"})
    ctx.note("routes", {"plain": plain, "named": named})
    _require(plain.get("where") == "server_desktop", f"plain task left the server: {plain}")
    _require(named.get("where") in ("laptop", "queue_until_online", "none")
             and named.get("where") != "server_desktop" or "synced" in named.get("reason", ""),
             f"named laptop files were not routed to the laptop: {named}")


NEEDS_BRAIN = ("JARVIS_ACCEPT_BRAIN",)            # a brain signed in on the daemon (a real turn)
NEEDS_RESTART = ("JARVIS_ACCEPT_RESTART_CMD",)    # e.g. "systemctl --user restart jarvisd"
NEEDS_WATCHDOG = ("JARVIS_ACCEPT_KILL_CMD", "JARVIS_ACCEPT_WATCHDOG_CMD")  # disposable daemons only

NEEDS_CINDRO_CORE = ("JARVIS_ACCEPT_CINDRO_CORE",)  # the daemon under test is an installed cindro-core

__all__ = [n for n in dir() if not n.startswith("_") and n not in ("asyncio", "os", "subprocess", "time")]
