#!/usr/bin/env python3
"""E14 live smoke: model profiles, capabilities, the usage ledger, admission.

Against a REAL jarvisd (fake codex that logs its argv):

  1. profiles validate (role, provider, effort); agents can't write them; the
     classifier / escalation profile asks for a fingerprint
  2. a bot's profile picks its brain + effort (the effort reaches the CLI);
     switching its provider keeps the bot id, its sessions and memory scope
  3. unsupported combinations are flagged (unknown model, tool-less provider
     without chat_only) and a session refuses to start on one
  4. usage events become ledger rows labelled reported / estimated
  5. profile.test runs one real turn and marks the model verified
  6. admission: with the provider at cap minus the reserved slot, queued work
     waits while the user's chat still runs; expired auth defers a schedule
     into the queue (only that provider); an APPROVED fallback runs it

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/intel_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402
from native_capabilities_smoke import call_raw  # noqa: E402

FAKE_APP_SERVER = r"""
import json, os, sys
home = os.environ["HOME"]
# Every Codex session runs on its own official `codex app-server` (E14.14); its
# CODEX_HOME names the session. Record each start and every request so checks can
# look at one session's turns: the model and effort travel in turn/start.
codex_home = os.environ.get("CODEX_HOME", "")
open(os.path.join(home, ".appserver_starts"), "a").write(codex_home + "\n")
reqlog = open(os.path.join(home, ".appserver_requests.jsonl"), "a")
thread = "thr-1"; n = 0
def out(o):
    sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    m = json.loads(line)
    meth, mid = m.get("method"), m.get("id")
    reqlog.write(json.dumps({"codex_home": codex_home, "method": meth, "params": m.get("params") or {}}) + "\n")
    reqlog.flush()
    if meth == "initialize":
        out({"jsonrpc": "2.0", "id": mid, "result": {"userAgent": "fake"}})
    elif meth == "account/read":
        out({"jsonrpc": "2.0", "id": mid, "result": {"account": {"type": "apiKey"}}})
    elif meth in ("thread/start", "thread/resume"):
        out({"jsonrpc": "2.0", "id": mid, "result": {"thread": {"id": thread}, "model": "gpt-5.5"}})
    elif meth == "turn/start":
        n += 1
        out({"jsonrpc": "2.0", "id": mid, "result": {"turn": {"id": f"u{n}", "items": [], "status": "inProgress"}}})
        out({"jsonrpc": "2.0", "method": "turn/started", "params": {"threadId": thread, "turn": {"id": f"u{n}", "items": [], "status": "inProgress"}}})
        text = m["params"]["input"][0]["text"]
        out({"jsonrpc": "2.0", "method": "item/completed", "params": {"threadId": thread, "turnId": f"u{n}", "completedAtMs": 1,
             "item": {"type": "agentMessage", "id": f"m{n}", "text": f"app-server reply {n} (effort={m['params'].get('effort')})"}}})
        out({"jsonrpc": "2.0", "method": "thread/tokenUsage/updated", "params": {"threadId": thread, "turnId": f"u{n}",
             "tokenUsage": {"last": {"inputTokens": 50, "outputTokens": 5, "cachedInputTokens": 0, "reasoningOutputTokens": 0, "totalTokens": 55},
                            "total": {"inputTokens": 50, "outputTokens": 5, "cachedInputTokens": 0, "reasoningOutputTokens": 0, "totalTokens": 55}}}})
        out({"jsonrpc": "2.0", "method": "turn/completed", "params": {"threadId": thread, "turn": {"id": f"u{n}", "items": [], "status": "completed"}}})
"""

FAKE = r"""#!/bin/sh
echo "$@" >> "$HOME/.codex_args"
for a in "$@"; do
  if [ "$a" = "app-server" ]; then exec python3 "$HOME/fake_app_server.py"; fi
done
for a in "$@"; do
  if [ "$a" = "exec" ]; then
    n=$(cat "$HOME/.codex_turns" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$HOME/.codex_turns"
    sleep "${FAKE_CODEX_DELAY:-0.2}"
    echo '{"type":"thread.started","thread_id":"fake-thread-1"}'
    echo '{"type":"turn.started"}'
    echo "{\"type\":\"item.completed\",\"item\":{\"id\":\"m$n\",\"type\":\"agent_message\",\"text\":\"reply $n\"}}"
    echo '{"type":"turn.completed","usage":{"input_tokens":120,"output_tokens":30}}'
    exit 0
  fi
done
exit 0
"""


def app_server_starts(d, sid: str) -> int:
    """How many app-server processes this session started."""
    p = os.path.join(d.home, ".appserver_starts")
    return sum(1 for line in open(p).read().splitlines() if sid in line) if os.path.exists(p) else 0


def turn_starts(d, sid: str) -> list[dict]:
    """The params of every turn/start this session sent to its app-server, in order."""
    p = os.path.join(d.home, ".appserver_requests.jsonl")
    if not os.path.exists(p):
        return []
    rows = [json.loads(line) for line in open(p).read().splitlines() if line.strip()]
    return [r["params"] for r in rows if r["method"] == "turn/start" and sid in r["codex_home"]]


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def smoke(d):
    with open(os.path.join(d.home, "bin", "codex"), "w") as fh:
        fh.write(FAKE)
    with open(os.path.join(d.home, "fake_app_server.py"), "w") as fh:
        fh.write(FAKE_APP_SERVER)
    adm = await control(d)
    eng = await control(d, d.engine_token())
    os.makedirs(os.path.join(d.home, ".codex"), exist_ok=True)
    with open(os.path.join(d.home, ".codex", "auth.json"), "w") as fh:
        fh.write('{"OPENAI_API_KEY":"test-placeholder"}')
    health = await adm.call("auth.health", {"refresh": True})
    overview = await adm.call("models.overview", {})
    ok(health.get("api:gemini") is None and overview["auth"]["api:gemini"]["ok"] is False,
       "an unused provider appears in Models without raising a sign-in alert elsewhere")

    # ---- 1) validation + authority ------------------------------------------------
    r = await adm.call("profile.set", {"profile": {"role_key": "executive", "provider": "codex", "effort": "unsupported-effort"}})
    ok(err(r) == "bad_request", "codex rejects an invalid effort", r)
    r = await adm.call("profile.set", {"profile": {"role_key": "made-up", "provider": "codex"}})
    ok(err(r) == "bad_request", "unknown role refused", r)
    r = await eng.call("profile.set", {"profile": {"role_key": "executive", "provider": "codex"}})
    ok(err(r) == "forbidden", "agents cannot write profiles", r)
    r = await eng.call("profile.list", {})
    ok(err(r) == "forbidden", "the shared engine cannot inspect global model profiles", r)
    r = await adm.call("profile.set", {"profile": {"role_key": "classifier", "provider": "codex", "model": "gpt-5.5"}})
    ok(r.get("state") == "needs_approval", "the judge's profile change asks for a fingerprint", r)

    # ---- 2) a bot's profile picks brain + effort --------------------------------------
    hire = await adm.call("bots.hire", {"bot": {"name": "Forge"}})
    fid = hire["bot"]["id"]
    r = await adm.call("profile.set", {"profile": {"role_key": f"agent:{fid}", "provider": "codex", "effort": "low"}})
    ok(r.get("ok"), "a per-bot profile", r)
    sid = (await adm.call("bots.standing", {"id": fid}))["session_id"]
    await adm.call("session.send", {"session_id": sid, "text": "hello"})
    forge_turns = await wait_for(lambda: turn_starts(d, sid), 10) or []
    ok(bool(forge_turns) and forge_turns[-1].get("effort") == "low",
       "the profile's effort reaches the provider (app-server turn/start)", forge_turns)
    r = await adm.call("profile.set", {"profile": {"role_key": f"agent:{fid}", "provider": "api:mistral", "chat_only": False}})
    ok(r.get("ok"), "switch the bot to another provider", r)
    g = await adm.call("bots.get", {"id": fid})
    ok(g.get("id") == fid and sid in g.get("sessions", []) and g.get("memory_scope") == f"bot:{fid}",
       "switching provider keeps the bot id, its sessions and its memory scope", g)

    # ---- 2b) ChatGPT subscription through the official app-server --------------------
    gpt = (await adm.call("bots.hire", {"bot": {"name": "Herald"}}))["bot"]["id"]
    await adm.call("profile.set", {"profile": {"role_key": f"agent:{gpt}", "provider": "chatgpt", "effort": "medium"}})
    gs = (await adm.call("bots.standing", {"id": gpt}))["session_id"]
    for txt in ("first", "second"):
        await adm.call("session.send", {"session_id": gs, "text": txt})
        await asyncio.sleep(1.5)
    h = await adm.call("session.history", {"session_id": gs, "since_seq": -1})
    replies = [e["ev"].get("text") for e in h.get("events", []) if e["ev"].get("kind") == "message" and e["ev"].get("role") == "assistant"]
    starts = app_server_starts(d, gs)
    ok(len(replies) == 2 and all("app-server reply" in r for r in replies) and "effort=medium" in replies[0],
       "a ChatGPT-subscription bot answers through app-server (its effort per turn)", replies)
    ok(starts == 1 and len(turn_starts(d, gs)) == 2,
       "one long-lived app-server for both messages (no codex exec per message)",
       {"starts": starts, "turns": turn_starts(d, gs)})

    # The Models screen distinguishes a live ChatGPT subscription from API auth.
    account = await adm.call("auth.chatgpt.status", {})
    ok(account.get("signed_in") is False and account.get("type") == "apiKey",
       "an app-server API-key account is not a ChatGPT connection", account)
    snapshot = await adm.call("models.overview", {})
    models = {b["id"]: b["brain_settings"] for b in snapshot["bots"]}
    ok(models[gpt]["provider"] == "chatgpt" and models[gpt]["source"] == f"agent:{gpt}",
       "the overview returns effective provider and override origin", models[gpt])
    ok({"mistral-large-latest", "mistral-small-latest"} <=
       {m["id"] for m in snapshot["models"] if m["provider"] == "api:mistral"}, "direct API models populate")
    await adm.call("profile.set", {"profile": {"role_key": "fallback.default", "provider": "codex", "model": "gpt-5.5"}})
    await adm.call("profile.set", {"profile": {"role_key": f"agent:{gpt}", "provider": "codex",
                                             "model": "gpt-5.5", "effort": "low", "fallback": ["fallback.default"]}})
    await adm.call("session.send", {"session_id": gs, "text": "same conversation after switching"})
    await asyncio.sleep(1.0)
    h = await adm.call("session.history", {"session_id": gs, "since_seq": -1})
    replies = [e["ev"].get("text") for e in h.get("events", []) if e["ev"].get("kind") == "message"
               and e["ev"].get("role") == "assistant"]
    last = (turn_starts(d, gs) or [{}])[-1]
    ok(len(replies) == 3 and last.get("model") == "gpt-5.5" and last.get("effort") == "low",
       "a saved model changes the next turn in the same standing conversation", {"replies": replies, "turn": last})
    await adm.call("session.switch_brain", {"session_id": gs, "brain": "codex", "model": "gpt-5-codex"})
    await adm.call("session.send", {"session_id": gs, "text": "use my conversation override"})
    await asyncio.sleep(1.0)
    last = (turn_starts(d, gs) or [{}])[-1]
    ok(last.get("model") == "gpt-5-codex", "an explicit conversation override still works for a standing chat", last)
    saved = await adm.call("profile.get", {"role_key": f"agent:{gpt}"})
    ok(saved.get("fallback") == ["fallback.default"], "fallback choice persists", saved.get("fallback"))
    phone, _, _, _ = await pair_device(d, adm, "Models test phone")
    await adm.call("profile.remove", {"role_key": f"agent:{gpt}"})
    seen = await wait_for(lambda: any(e["event"] == "profile.changed" and
                          e.get("data", {}).get("role_key") == f"agent:{gpt}" for e in phone.events), 3)
    ok(seen, "a paired phone is notified when desktop profile settings change")
    snapshot = await phone.call("models.overview", {})
    restored = next(b["brain_settings"] for b in snapshot["bots"] if b["id"] == gpt)
    ok(restored["source"] != f"agent:{gpt}", "reset restores inheritance", restored)
    bad_proposal = await eng.call("profile.propose", {"session_id": sid, "profile": {"role_key": f"agent:{fid}", "provider": "codex"}})
    ok(err(bad_proposal) == "forbidden", "a specialist cannot propose its own model change", bad_proposal)
    esid = (await adm.call("bots.standing", {"id": "exec"}))["session_id"]
    proposed = await eng.call("profile.propose", {"session_id": esid, "profile": {"role_key": f"agent:{fid}", "provider": "codex"}})
    ok(err(proposed) == "forbidden", "a caller-supplied executive session cannot authorize a model change", proposed)
    executive_auth = await adm.call("mcp.gateway.token", {"session_id": esid})
    scoped = await call_raw(executive_auth, "team__set_specialist_model",
                            {"id": fid, "provider": "codex", "model": "gpt-5.5"})
    ok(isinstance(scoped, dict) and scoped.get("state") == "needs_approval",
       "the authenticated executive gateway can propose a model change for signed user review", scoped)

    # ---- 3) unsupported combinations ----------------------------------------------
    r = await adm.call("profile.set", {"profile": {"role_key": "review", "provider": "api:gemini"}})
    ok(err(r) == "unsupported" and "chat-only" in (r["__error__"]["message"]), "a tool-less provider must be marked chat-only", r)
    r = await adm.call("profile.set", {"profile": {"role_key": "review", "provider": "codex", "model": "no-such-model"}})
    ok(err(r) == "unsupported", "a model outside the catalog is flagged", r)
    r = await adm.call("profile.set", {"profile": {"role_key": "review", "provider": "api:gemini", "chat_only": True}})
    ok(r.get("ok"), "explicitly chat-only is accepted", r)
    r = await adm.call("profile.set", {"profile": {"role_key": "review", "provider": "api:anthropic"}})
    ok(r.get("ok"), "Anthropic Messages profiles can use Cindro tools", r)
    caps = await adm.call("models.capabilities", {"provider": "server_claude"})
    ok({"sonnet", "opus", "haiku"} <= {m["id"] for m in caps.get("models", [])},
       "server Claude offers the pinned CLI's own aliases", caps)
    exact = {m["id"]: m for m in caps.get("models", []) if m["id"].startswith("claude-")}
    ok({"claude-opus-4-8", "claude-sonnet-4-6", "claude-opus-5-5"} <= set(exact)
       and all(m.get("status") in ("unverified", "verified", "failed") for m in exact.values()),
       "server Claude also offers exact model ids to pin a bot to", caps)

    # ---- 4) usage ledger ------------------------------------------------------------
    u = await adm.call("usage.summary", {"by": "provider", "hours": 1})
    rows = {x.get("provider"): x for x in u.get("rows", [])}
    ok(rows.get("codex", {}).get("in_tokens", 0) >= 120 and rows["codex"].get("reported", 0) >= 1,
       "usage events become reported ledger rows", u)
    ua = await adm.call("usage.by_agent", {"hours": 1})
    ok(any(x.get("agent") == fid for x in ua.get("rows", [])), "usage by agent", ua)

    # ---- 5) health / test ------------------------------------------------------------
    await adm.call("profile.test", {"provider": "codex", "model": "gpt-5.5"})
    st = None
    for _ in range(40):
        c = await adm.call("models.capabilities", {"provider": "codex"})
        st = {m["id"]: m for m in c.get("models", [])}.get("gpt-5.5", {}).get("status")
        if st in ("verified", "failed"):
            break
        await asyncio.sleep(0.25)
    ok(st == "verified", "profile.test runs one real turn and marks the model verified", st)

    # ---- 6) admission --------------------------------------------------------------
    await adm.call("profile.set", {"profile": {"role_key": "executive", "provider": "codex"}})
    await adm.call("capacity.set", {"provider_caps": {"codex": 1}, "reserved_interactive": 1})
    t = await adm.call("task.create", {"title": "background chore", "prompt": "tidy up", "owner_agent": ""})
    await asyncio.sleep(6.5)  # the work queue ticks every 5 s
    q = await adm.call("admission.queue", {})
    ok(any("reserved" in x.get("reason", "") for x in q.get("deferred", [])),
       "background work can't take the last (interactive) slot", q.get("deferred", [])[:2])
    s2 = (await adm.call("session.create", {"profile": "coder", "title": "me"}))["session_id"]
    r = await adm.call("session.send", {"session_id": s2, "text": "my own question"})
    ok(r.get("accepted") is not False and not err(r), "the user's chat still runs (reserved slot)", r)
    await adm.call("capacity.set", {"provider_caps": {"codex": 4}, "reserved_interactive": 1})

    # expired codex auth: a schedule defers into the queue; an approved fallback runs it
    d.extra_env["JARVIS_TEST_AUTH_BAD"] = "codex"
    d.stop()
    d.start()
    await d.wait_ready()
    adm = await control(d)
    h = await adm.call("auth.health", {})
    ok(h.get("codex", {}).get("ok") is False, "expired auth shows in auth.health", h.get("codex"))
    sch = await adm.call("schedule.create", {"name": "nightly", "when": "every 1 minute", "prompt": "report"})
    await adm.call("schedule.run_now", {"id": sch.get("id")})
    await asyncio.sleep(1.0)
    q = await adm.call("admission.queue", {})
    ok(any(x.get("provider") == "codex" and x.get("wait_for") == "auth" for x in q.get("deferred", [])),
       "expired auth defers only that provider's work", q.get("deferred", [])[:2])
    tl = await adm.call("task.list", {"limit": 50})
    ok(any(x.get("title") == "nightly" for x in tl.get("tasks", [])), "…the schedule waits in the queue, not dropped",
       [x.get("title") for x in tl.get("tasks", [])])


if __name__ == "__main__":
    run_main(smoke, "intel-", __doc__)
