#!/usr/bin/env python3
"""E11 live smoke: trust domains, kill switches, one audit chain, incidents, snapshots.

Against a REAL jarvisd (isolated HOME):

  1. trust domains: a personal agent touching a school repo is denied (H-3);
     tagging the agent into the school domain lets the same action through
  2. kill switches (no fingerprint): tool / agent / domain stops make the engine
     deny FIRST; a stopped device is disconnected; switches persist a restart
  3. global stop: the reconciliation report says nothing is left running
  4. audit: policy_log.jsonl + the Outpost audit are ingested into the ONE hash
     chain; verify passes; editing a row is detected
  5. incidents link to their evidence (audit row id + hash)
  6. a snapshot taken before a change restores the file
  7. agents get read-only views: every write from the engine token is forbidden

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/security_ops_smoke.py
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())

    # ---- 1) trust domains -----------------------------------------------------------------
    act = {"tool": "github.issue.create", "target": "repo:homework", "args": {"title": "x"}}
    await adm.call("domains.set", {"kind": "repo", "id": "homework", "domain": "school"})
    r = await adm.call("policy.decide", {"action": act})
    ok(r.get("decision") == "deny" and r.get("rule_ids") == ["H-3"],
       "a personal agent touching a school repo is denied by default", r)
    await adm.call("domains.set", {"kind": "agent", "id": "cindro", "domain": "school"})
    r = await adm.call("policy.decide", {"action": act})
    ok(r.get("decision") != "deny", "tagged into the school domain, the same action is no longer denied", r)
    await adm.call("domains.clear", {"kind": "agent", "id": "cindro"})
    r = await adm.call("policy.decide", {"action": dict(act, actor_domain="executive")})
    ok(r.get("rule_ids") == ["H-3"], "an agent cannot claim the executive domain", r)

    # ---- 2) kill switches -----------------------------------------------------------------
    r = await adm.call("killswitch.set", {"scope": "tool", "id": "mail", "reason": "smoke"})
    ok(r.get("ok") and "reconciliation" in r, "stop the mail tool for everyone", r)
    r = await adm.call("policy.decide", {"action": {"tool": "mail.send", "args": {"to": "a"}}})
    ok(r.get("rule_ids") == ["KILL-TOOL"], "a stopped tool is denied first (platform layer)", r)
    await adm.call("killswitch.set", {"scope": "domain", "id": "school"})
    await adm.call("killswitch.set", {"scope": "agent", "id": "researcher"})
    r = await adm.call("policy.decide", {"action": {"tool": "files.read", "actor": "researcher"}})
    ok(r.get("rule_ids") == ["KILL"], "a stopped agent is denied", r)
    r = await adm.call("policy.decide", {"action": {"tool": "files.read", "actor": "x", "actor_domain": "school"}})
    ok(r.get("rule_ids") == ["KILL-DOMAIN"], "a stopped domain is denied", r)
    phone, pid, _, _ = await pair_device(d, adm, "phone", {"kind": "phone", "platform": "android"})
    r = await phone.call("killswitch.set", {"scope": "tool", "id": "browser"})
    ok(r.get("ok"), "the phone stops a tool with no fingerprint", r)
    await adm.call("killswitch.set", {"scope": "device", "id": pid})
    try:
        await wait_for(lambda: phone.ws.close_code is not None, 5)
    except Exception:  # noqa: BLE001
        pass
    ok(phone.ws.close_code is not None, "a stopped device is disconnected", phone.ws.close_code)
    lst = await adm.call("killswitch.list", {})
    ok(len(lst.get("switches", [])) == 5, "five switches on", lst)
    await adm.call("killswitch.clear", {"scope": "tool", "id": "browser"})

    # ---- 3) global stop + reconciliation --------------------------------------------------
    s = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "busy"})
    await adm.call("session.send", {"session_id": s["session_id"], "text": "hello"})
    stop = await adm.call("emergency.stop", {"reason": "smoke"})
    rep = (stop.get("report") or stop.get("last_report") or stop)
    rem = rep.get("remaining") or {}
    ok(rem.get("clean") is True and rem.get("busy_sessions") == 0,
       "stop-all leaves nothing running (reconciliation report)", rep)
    await adm.call("emergency.resume", {})

    # ---- 4) one audit chain -----------------------------------------------------------------
    cu = os.path.join(d.home, ".computer-use")
    os.makedirs(cu, exist_ok=True)
    with open(os.path.join(cu, "policy_log.jsonl"), "w") as f:
        f.write(json.dumps({"tool": "browser_click", "action": "deny", "allowed": False, "rule": "r1"}) + "\n")
        f.write(json.dumps({"tool": "screenshot", "action": "allow", "allowed": True}) + "\n")
    op = os.path.join(d.home, ".local", "share", "outpost-mcp")
    os.makedirs(op, exist_ok=True)
    with open(os.path.join(op, "audit.jsonl"), "w") as f:
        f.write(json.dumps({"action": "exec", "allowed": True, "agent": "laptop"}) + "\n")
    ing = await adm.call("audit.ingest", {})
    ok(ing.get("engine") == 2 and ing.get("outpost") == 1 and ing.get("verify", {}).get("ok"),
       "engine + Outpost logs ingested into the chain; verify passes", ing)
    again = await adm.call("audit.ingest", {})
    ok(again.get("engine") == 0 and again.get("outpost") == 0, "ingest resumes (no duplicates)", again)

    # ---- 5) incidents -------------------------------------------------------------------------
    inc = (await adm.call("incidents.list", {})).get("incidents", [])
    kinds = {i["kind"] for i in inc}
    ev = next((i for i in inc if i["kind"] == "stop_or_revoke"), {})
    ok({"denied_action", "stop_or_revoke"} <= kinds and ev.get("evidence", {}).get("audit_id"),
       "incidents (denied actions, stops) link to audit evidence", sorted(kinds))

    # ---- 6) snapshots -------------------------------------------------------------------------
    target = os.path.join(d.home, "notes.md")
    with open(target, "w") as f:
        f.write("original")
    blocked_snapshot = await eng.call("snapshot.take", {"path": target})
    ok(err(blocked_snapshot) == "forbidden", "the shared engine cannot snapshot arbitrary HOME paths", blocked_snapshot)
    snap = await adm.call("snapshot.take", {"path": target, "reason": "before edit"})
    sid = snap.get("snapshot_id", "")
    ok(sid.startswith("S-"), "the authenticated user can take a pre-change snapshot", snap)
    with open(target, "w") as f:
        f.write("agent broke it")
    r = await eng.call("snapshot.restore", {"id": sid})
    ok(err(r) == "forbidden", "the engine cannot restore (the user's call)", r)
    r = await adm.call("snapshot.restore", {"id": sid})
    ok(r.get("ok") and open(target).read() == "original", "the user restores the snapshot", r)
    r = await adm.call("snapshot.take", {"path": "/etc/passwd"})
    ok(err(r) == "bad_request", "snapshots only under the user's home", r)

    # ---- 7) unscoped agents cannot inspect or write global controls ----------------------------------------------------------
    for m, p in (("policy.rules.add", {"rule": {"id": "x", "layer": "allow", "match": {"tool": "mail.*"}}}),
                 ("grants.add", {"tool": "mail.send"}), ("policy.mode.set", {"mode": "Auto"}),
                 ("domains.set", {"kind": "agent", "id": "cindro", "domain": "production"}),
                 ("killswitch.clear", {"scope": "tool", "id": "mail"}), ("audit.ingest", {})):
        r = await eng.call(m, p)
        ok(err(r) == "forbidden", f"engine {m} -> forbidden", r)
    for m in ("domains.list", "killswitch.list", "policy.rules.list"):
        r = await eng.call(m, {})
        ok(err(r) == "forbidden", f"unscoped engine cannot inspect {m}", err(r))

    # ---- switches persist; tamper detected ---------------------------------------------------
    d.stop()
    db = os.path.join(d.home, ".local", "share", "jarvis", "jarvis.db")
    con = sqlite3.connect(db)
    con.execute("UPDATE audit SET summary = 'nothing happened' WHERE id = (SELECT MIN(id) FROM audit)")
    con.commit()
    con.close()
    d.start()
    await d.wait_ready()
    adm2 = await control(d)
    lst = await adm2.call("killswitch.list", {})
    ok(len(lst.get("switches", [])) == 4, "kill switches survive a restart", len(lst.get("switches", [])))
    v = await adm2.call("audit.verify", {})
    ok(v.get("ok") is False and v.get("first_bad_id"), "editing an audit row breaks the chain", v)


if __name__ == "__main__":
    run_main(smoke, "security-ops-", __doc__)
