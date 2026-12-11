#!/usr/bin/env python3
"""Exercise the native catalog, actor scoping and consent through a real Core."""
from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from onboarding_smoke import FIXTURE, history, start, turn, until
from smoke_lib import Daemon, approval_phone, control, find_jarvisd, finish, ok, pair_device


CANVAS_TOKEN = "canvas-smoke-only-auth"
FIXTURE_CALL = r'''
        if any(marker in actual for marker in ("NATIVE_CONTEXT", "TEAM_SMOKE_START", "TEAM_SMOKE_REQUEST", "TEAM_SMOKE_REPLY")):
            import os
            import urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            url = option.split("=", 1)[1].strip('"')
            headers = {"Authorization": "Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"],
                       "Content-Type": "application/json"}

            def mcp(method, params):
                req = urllib.request.Request(url, headers=headers, data=json.dumps(
                    {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode())
                with urllib.request.urlopen(req, timeout=10) as reply:
                    return json.load(reply)["result"]

            try:
                catalog = mcp("tools/list", {})
                assert any(t["name"] == "native__context_budget" for t in catalog["tools"]), catalog
                def native(name, args):
                    result = mcp("tools/call", {"name": "native__" + name, "arguments": args})
                    assert not result.get("isError", True), result
                    payload = json.loads(result["content"][0]["text"])
                    assert not payload.get("approval_required") and payload.get("state") != "needs_approval", payload
                    return payload

                if "NATIVE_CONTEXT" in actual:
                    assert native("context_budget", {})["window"] > 0
                    response = "Native context returned to the provider."
                elif "TEAM_SMOKE_START" in actual:
                    assert native("inbox_send", {"to": "exec", "body": "TEAM_SMOKE_REQUEST. Send me the chord plan."})["id"]
                    response = "Team request sent."
                else:
                    events = json.loads(next(line for line in actual.splitlines() if line.startswith("[{")))
                    event = next(item for item in events if item.get("type") == "teammate.message.received"
                                 and item.get("body", "").startswith(("TEAM_SMOKE_REQUEST", "TEAM_SMOKE_REPLY")))
                    assert native("inbox_ack", {"id": event["message_id"]})["ok"]
                    if "TEAM_SMOKE_REQUEST" in actual:
                        reply = {"to": event["from"], "thread": event["thread"]}
                        assert native("inbox_send", {**reply, "body": "TEAM_SMOKE_REPLY. Practise C and G chords."})["id"]
                        assert native("inbox_send", {**reply, "body": "Duplicate attempt."})["duplicate"]
                    response = "Teammate turn finished."
            except Exception as error:
                response = f"Native fixture failure: {type(error).__name__}: {error}"
'''
PROVIDER = FIXTURE.replace(
    "        emit(id=rid, result=result)", FIXTURE_CALL + "        emit(id=rid, result=result)",
).replace('assert data.get("sandbox") == "read-only", data',
          'assert data.get("sandbox") in ("read-only", "workspace-write"), data')


class Canvas(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get("Authorization") == "token github-smoke-only-auth":
            if self.path == "/repos/sample/music/commits/" + "a" * 40 + "/check-runs":
                payload = {"check_runs": [{"id": 9, "name": "build", "status": "completed", "conclusion": "failure"}]}
            elif self.path == "/repos/sample/music/issues/12":
                payload = {"number": 12, "title": "Fix the lag spike", "body": "Reproduce the lag.", "state": "open"}
            else:
                self.send_error(404)
                return
            body = json.dumps(payload).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path != "/api/v1/courses?enrollment_state=active" or self.headers.get("Authorization") != f"Bearer {CANVAS_TOKEN}":
            self.send_error(403)
            return
        if self.server.block:
            self.server.waiting.set()
            self.server.release.wait(15)
        payload = json.dumps([{"id": 101, "name": "Introduction to Music", "token": CANVAS_TOKEN}]).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def request(auth, method, params):
    req = urllib.request.Request(auth["url"], data=json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
        headers={"Authorization": f"Bearer {auth['token']}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=35) as response:
            return response.status, json.load(response)["result"]
    except urllib.error.HTTPError as error:
        return error.code, {}


async def call_raw(auth, name, args=None):
    status, result = await asyncio.to_thread(request, auth, "tools/call",
                                             {"name": name, "arguments": args or {}})
    assert status == 200, status
    value = result["content"][0]["text"]
    return value if result.get("isError") else json.loads(value)


async def call(auth, name, args=None):
    return await call_raw(auth, f"native__{name}", args)


async def catalog(auth):
    status, result = await asyncio.to_thread(request, auth, "tools/list", {})
    assert status == 200, status
    return {t["name"] for t in result["tools"]}


async def action_outcome(rpc, action_id):
    final = {"completed", "denied", "expired", "canceled", "failed", "uncertain"}
    return (await until(
        lambda: rpc.call("action.get", {"action_id": action_id}),
        lambda reply: reply.get("action", {}).get("status") in final,
        timeout=30))["action"]


async def run(daemon, server):
    adm = await control(daemon)
    eng = await control(daemon, daemon.engine_token())
    await adm.call("policy.mode.set", {"mode": "Auto"})
    # Default quiet hours (22:00-07:00) defer teammate wakes, so a woken bot would
    # have no active task and its tool calls are refused: run time-independently.
    quiet = await adm.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
    assert quiet.get("quiet_start") == quiet.get("quiet_end") == "", quiet
    state = await start(adm, False)
    sid = state["session_id"]
    phone = await approval_phone(daemon, adm, "native-capabilities-phone")
    limits = await adm.call("desktop.budget.get")
    ok(type(limits.get("enforced")) is bool and {"cpu_percent", "memory_mib", "active_cap"} <= limits.keys(),
       "the local desktop can read Core's desktop limits", limits)
    ok(await phone.rpc.call("desktop.budget.get") == limits, "the paired phone reads the same desktop limits")
    ok(isinstance((await adm.call("desktop.list")).get("desktops"), list), "the local desktop can read live resource usage")
    if limits.get("enforced") is False:
        rejected = await adm.call("desktop.budget.set", {"cpu_percent": 50, "memory_mib": 1024})
        ok(rejected.get("__error__", {}).get("code") == "unavailable" and await adm.call("desktop.budget.get") == limits,
           "Core without resource enforcement rejects edits without changing its desktop limits")
    ok((await eng.call("desktop.budget.get")).get("__error__", {}).get("code") == "forbidden",
       "the engine token cannot read the user's desktop limits")
    await until(lambda: adm.call("onboarding.get"), lambda s: not s.get("busy"), timeout=90)
    events = await turn(adm, sid, "NATIVE_CONTEXT. Search for the smoke-history marker.")
    replies = [item["ev"].get("text") for item in events if item["ev"].get("role") == "assistant"]
    ok(any(text and "Native context returned" in text for text in replies),
       "the isolated Codex adapter discovers and invokes a native tool during its turn", replies)

    auth = await adm.call("mcp.gateway.token", {"session_id": sid})

    async def complete_approval(result):
        aid = result["approval_id"]
        approved = await phone.approve(aid, session_id=result.get("session_id", sid))
        if "__error__" in approved:
            raise AssertionError(approved)
        if result.get("action_id"):
            outcome = await action_outcome(adm, result["action_id"])
            if outcome["status"] != "completed":
                return outcome.get("error") or outcome["status"]
            return outcome["result"]
        status = await until(lambda: adm.call("approval.status", {"approval_id": aid}),
                             lambda row: row.get("action_state") in {"completed", "failed"})
        return status.get("action_result", {}) if status["action_state"] == "completed" else "Approval execution failed"

    async def consent(name, args):
        result = await call(auth, name, args)
        if isinstance(result, dict) and (result.get("status") == "awaiting_approval" or
                                         result.get("state") == "needs_approval"):
            return await complete_approval(result)
        return result

    tools = await catalog(auth)
    native = {name for name in tools if name.startswith("native__")}
    print(f"Standing executive catalog: {len(tools - native)} other tools, {len(native)} capability registry tools, {len(tools)} total")
    ok(len(native) >= 25 and "native__canvas_courses" not in native, "catalog exposes working Core tools and hides unconfigured connectors")
    ok("__error__" in await eng.call("mcp.studio.native"), "engine token cannot inspect user tool administration")
    matrix = (await adm.call("mcp.studio.native"))["native_tools"]
    ok((await phone.rpc.call("mcp.studio.native")).get("native_tools") == matrix,
       "paired devices receive the same human-facing access matrix")
    ok(any(t["id"] == "native__canvas_courses" and t["access"][0]["status"] == "configuration" for t in matrix),
       "Tool Studio reports the missing connection separately")
    other = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "Different audience"})
    foreign = await adm.call("mcp.gateway.token", {"session_id": other["session_id"]})
    status, _ = await asyncio.to_thread(request, {**auth, "token": foreign["token"]}, "tools/list", {})
    ok(status == 401 and "native__memory_list" not in await catalog(foreign), "foreign token and non-standing access are rejected")
    ok(isinstance(await call(auth, "memory_list", {"session_id": other["session_id"]}), str),
       "tool schema rejects a caller-supplied session identity")

    found_history = await call(auth, "conversation_search", {"q": "smoke-history"})
    ok(isinstance(found_history, dict) and any("smoke-history" in hit["text"] for hit in found_history["matches"]),
       "search is scoped to the current conversation")
    saved = await consent("memory_add", {"text": "I practise gently on a birch recorder.", "kind": "fact"})
    ok(isinstance(saved, dict) and "id" in saved, "memory stores a typed, private fact", saved)
    if isinstance(saved, dict) and saved.get("id"):
        memory_id = saved["id"]
        found = await call(auth, "memory_search", {"q": "birch recorder"})
        ok(any(memory_id == row["id"] for row in found.get("memories", [])), "search returns the stored fact", found)
        detail = await call(auth, "memory_expand", {"id": memory_id})
        ok(detail.get("owner") == "exec", "memory creation used the authenticated bot", detail.get("owner"))
        correction = {"id": memory_id, "text": "I practise on a maple recorder.", "reason": "The user corrected the wood."}
        corrected = await consent("memory_correct", correction)
        ok(isinstance(corrected, dict) and corrected.get("ok"), "a correction persists through the policy lane", corrected)
    ok(isinstance(await call(auth, "memory_add", {"text": "ghp_" + "x" * 36}), str),
       "credential-shaped fact is rejected")

    workspaces = await call(auth, "workspace_list")
    root = workspaces["roots"][0]["id"]
    rows = (await adm.call("workspace.list", {"bot": "exec"}))["roots"]
    path = Path(next(w["server_path"] for w in rows if w["id"] == root))
    ok("server_path" not in json.dumps(workspaces), "workspace discovery omits server paths")
    sync = await call(auth, "workspace_sync_status", {"root_id": root})
    ok(isinstance(sync, dict) and sync.get("transport") == "native",
       "workspace synchronization status is read through the authorized root", sync)
    path.joinpath("notes.txt").write_text("A chord is two or more notes.", encoding="utf-8")
    path.joinpath(".env").write_text("Test exclusion.")
    path.joinpath("linked.txt").symlink_to(path / "notes.txt")
    entries = await call(auth, "workspace_files", {"root_id": root})
    names = {entry["name"] for entry in entries["entries"]}
    ok("notes.txt" in names and not names.intersection({".env", "linked.txt"}), "file discovery excludes links and sensitive names", entries)
    body = await call(auth, "workspace_read", {"root_id": root, "path": "notes.txt"})
    ok(body["text"] == "A chord is two or more notes.", "workspace reads through the descriptor broker")
    denied = await adm.call("policy.rules.add", {"rule": {"id": "native-workspace-deny", "layer": "deny",
        "match": {"tool": "workspace.*", "path_glob": f"{path}/notes.txt"}}})
    ok("__error__" not in denied, "test path denial was installed", denied)
    read = await call(auth, "workspace_read", {"root_id": root, "path": "notes.txt"})
    entries = await call(auth, "workspace_files", {"root_id": root})
    ok(isinstance(read, str) and all(entry["name"] != "notes.txt" for entry in entries["entries"]),
       "path policy hides entries and refuses direct reads")
    ok(isinstance(await call(auth, "workspace_read", {"root_id": root, "path": "../notes.txt"}), str),
       "relative traversal is rejected")
    write_args = {"root_id": root, "path": "lesson.txt", "text": "Practice on Tuesday."}
    write = await consent("workspace_write", write_args)
    ok(isinstance(write, dict) and len(write.get("revision", "")) == 67
       and (path / "lesson.txt").read_text() == write_args["text"], "broker writes the approved text exactly", write)
    if isinstance(write, dict) and write.get("revision"):
        revision = await call(auth, "workspace_read", {"root_id": root, "path": "lesson.txt"})
        ok(revision.get("revision") == write["revision"], "the native response preserves the broker's revision")
        update_args = {**write_args, "text": "Practice on Thursday.", "revision": revision["revision"]}
        update = await consent("workspace_write", update_args)
        ok(isinstance(update, dict) and update.get("revision") != revision["revision"]
           and (path / "lesson.txt").read_text() == update_args["text"], "matching revision updates the file", update)
        stale = await consent("workspace_write", {**update_args, "text": "Unreviewed overwrite."})
        ok(isinstance(stale, str) and (path / "lesson.txt").read_text() == update_args["text"],
           "a stale revision cannot overwrite the newer file", stale)
        await turn(adm, sid, "Try the previous revision again.")
        stale = await consent("workspace_write", update_args)
        ok(isinstance(stale, str) and (path / "lesson.txt").read_text() == update_args["text"],
           "a previous task's completed action does not bypass this task's revision check", stale)
        write_args["text"] = update_args["text"]
    proposal = await call(auth, "workspace_request", {"name": "Music plans"})
    ok(proposal.get("status") == "awaiting_approval" and "Music plans" not in json.dumps(await call(auth, "workspace_list")),
       "a managed workspace request appears only after approval", proposal)
    if proposal.get("approval_id"):
        await phone.approve(proposal["approval_id"], session_id=sid)
        completed = await action_outcome(adm, proposal["action_id"])
        ok(completed["status"] == "completed" and "Music plans" in json.dumps(await call(auth, "workspace_list")),
           "native signed workspace request is applied automatically")
    evening = (datetime.now(timezone.utc) + timedelta(hours=2)).strftime("%H:%M")
    schedule_args = {"name": "Music reminder", "when": f"daily {evening}",
                     "tz": "UTC", "prompt": "Remind me to practise.", "continuation": "silent"}
    pending = await call(auth, "schedule_create", schedule_args)
    ok(pending.get("status") == "awaiting_approval" and pending.get("approval_required")
       and not (await call(auth, "schedule_list"))["schedules"],
       "scheduling requires a bound approval and cannot run before it")
    if pending.get("approval_id"):
        ok("__error__" in await eng.call("approval.respond", {"approval_id": pending["approval_id"], "decision": "allow"}),
           "engine cannot forge a schedule approval")
        same = await call(auth, "schedule_create", schedule_args)
        ok(same.get("action_id") == pending["action_id"] and same.get("approval_id") == pending["approval_id"],
           "an identical pending request shares one action and approval")
        response = await phone.approve(pending["approval_id"], session_id=sid)
        ok("__error__" not in response, "the user approves the exact schedule", response)
        completed = await action_outcome(adm, pending["action_id"])
        scheduled = completed.get("result", {})
        persisted = (await call(auth, "schedule_list"))["schedules"]
        ok([row["id"] for row in persisted] == [scheduled.get("id")],
           "signed approval creates the exact schedule without a tool retry", persisted)
        repeated = await call(auth, "schedule_create", schedule_args)
        ok(repeated.get("action_id") == pending["action_id"] and repeated.get("status") == "completed"
           and repeated.get("result", {}).get("id") == scheduled.get("id")
           and len((await call(auth, "schedule_list"))["schedules"]) == 1,
           "repeating a completed call returns the prior result without another schedule")
        changed = await call(auth, "schedule_create", {**schedule_args, "prompt": "Different purpose."})
        schedules = (await call(auth, "schedule_list"))["schedules"]
        ok(isinstance(changed, dict) and changed.get("status") == "awaiting_approval"
           and changed.get("action_id") != pending["action_id"]
           and len(schedules) == 1 and schedules[0].get("prompt") == schedule_args["prompt"],
           "an approval for one schedule cannot be spent on changed text")
        if isinstance(changed, dict) and changed.get("approval_id"):
            await phone.approve(changed["approval_id"], session_id=sid, decision="deny")
            denied_again = await call(auth, "schedule_create", {**schedule_args, "prompt": "Different purpose."})
            ok(isinstance(denied_again, dict) and denied_again.get("status") == "denied"
               and denied_again.get("action_id") == changed["action_id"]
               and denied_again.get("approval_id") == changed["approval_id"],
               "a denied call returns the same action without another approval")
        ok(completed["status"] == "completed" and scheduled.get("bot_id") == "exec",
           "the approved schedule is persisted and bound to the executive", scheduled)
        if isinstance(scheduled, dict) and scheduled.get("id"):
            paused = await consent("schedule_update", {"id": scheduled["id"], "enabled": False})
            ok(isinstance(paused, dict) and paused.get("enabled") is False,
               "a signed edit pauses the schedule", paused)
            cancelled = await consent("schedule_cancel", {"id": scheduled["id"]})
            ok(isinstance(cancelled, dict) and cancelled.get("cancelled")
               and not (await call(auth, "schedule_list"))["schedules"],
               "a signed cancellation removes the schedule", cancelled)

    drafted = await call_raw(auth, "team__propose_specialist", {
        "name": "Practice Coach", "responsibilities": "Help the user review music practice.",
        "personality": "Encouraging"})
    hire = await adm.call("onboarding.card", {"card_id": drafted["card_id"], "action": "apply"})
    approved = await phone.approve(hire["approval_id"], session_id=sid)
    ok("__error__" not in approved, "the separate standing specialist was approved")
    bot = next(b for b in (await adm.call("bots.list"))["bots"] if b.get("kind") == "specialist")
    associated = await adm.call("bots.standing", {"id": bot["id"]})
    specialist = await adm.call("mcp.gateway.token", {"session_id": associated["session_id"]})
    ok("native__memory_list" in await catalog(specialist) and
       "native__core_resources" not in await catalog(specialist), "specialists have scoped tools without executive privileges")
    if proposal.get("action_id"):
        private = await call(specialist, "action_get", {"action_id": proposal["action_id"]})
        ok(isinstance(private, str), "a second bot cannot read a foreign action record")
    if isinstance(saved, dict) and saved.get("id"):
        other_memory = await call(specialist, "memory_expand", {"id": saved["id"]})
        ok(isinstance(other_memory, str), "a valid second bot cannot expand a foreign private memory")
    shared = {"bot": "exec", "recipient": bot["id"], "root_id": root, "access": "read"}
    target = {"root_id": root, "path": "lesson.txt"}
    ok(isinstance(await call(specialist, "workspace_read", target), str), "cross-bot file access requires a share")
    grant = await adm.call("workspace.grant.request", shared)
    ok("__error__" not in await phone.approve(grant["approval_id"]), "a separate signed share grants read access")
    ok((await call(specialist, "workspace_read", target)).get("text") == write_args["text"],
       "a signed share takes effect on the existing specialist gateway token")
    ok(isinstance(await call(specialist, "workspace_write", {**target, "text": "Forbidden write."}), str),
       "read-only share does not allow a write")
    revoke = await adm.call("workspace.grant.request", {**shared, "access": "none"})
    ok("__error__" not in await phone.approve(revoke["approval_id"]), "signed revocation removed the share")
    ok(isinstance(await call(specialist, "workspace_read", target), str), "file access revocation takes effect immediately")
    directory = await call(auth, "team_directory")
    ok(any(b["id"] == bot["id"] for b in directory["teammates"]), "the executive can discover the active specialist")

    sent = await consent("inbox_send", {"to": bot["id"], "kind": "msg", "body": "Please prepare a chord practice outline."})
    ok(isinstance(sent, dict) and sent.get("id"), "a message can be delegated to an eligible teammate", sent)
    inbox = await call(specialist, "inbox_list")
    matching = [item for item in inbox.get("messages", []) if item["id"] == sent.get("id")]
    ok(bool(matching), "the follow-up appears in that bot's inbox")
    if matching:
        thread = await call(specialist, "inbox_thread", {"thread": sent["thread"]})
        ok(any(item["id"] == sent["id"] for item in thread.get("messages", [])),
           "the inbox thread is visible to its recipient")
        await turn(adm, associated["session_id"], "Please review and respond to the teammate's message.")
        ack = await call(specialist, "inbox_ack", {"id": sent["id"]})
        ok(isinstance(ack, dict) and not ack.get("approval_id"), "teammate acknowledgements run within existing permissions")
        response = await call(specialist, "inbox_send", {"to": "exec", "kind": "result",
            "thread": sent["thread"], "wake": "quiet", "body": "The practice outline is ready."})
        replies = await call(auth, "inbox_thread", {"thread": sent["thread"]})
        ok(isinstance(response, dict) and response.get("id") and not response.get("approval_id")
           and any(item["id"] == response["id"] for item in replies.get("messages", [])),
           "the specialist's reply reaches the executive in the same thread", response)

    # The provider sends from the supervised bot. Both recipients wake and use
    # their scoped gateway automatically, with no tool calls from the test.
    await adm.call("onboarding.suspend")
    quiet = await adm.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
    assert quiet.get("quiet_start") == quiet.get("quiet_end") == "", quiet
    auth = await adm.call("mcp.gateway.token", {"session_id": sid})
    before_approvals = await adm.call("approval.list")
    day_sid = associated["session_id"]
    await turn(adm, day_sid, "TEAM_SMOKE_START")
    async def received_reply():
        events = [row["ev"] for row in await history(adm, day_sid)]
        return {"messages": [e for e in events if e.get("role") == "teammate"
                             and e.get("text", "").startswith("TEAM_SMOKE_REPLY")]}
    reply = (await until(received_reply, lambda r: bool(r["messages"])))["messages"][0]
    ok(reply.get("sender_id") == "exec" and reply.get("sender_name") and "[INBOX" not in reply["text"],
       "the specialist conversation persists a visible teammate reply", reply)
    async def exchange():
        return await call(specialist, "inbox_thread", {"thread": reply["thread"]})
    mutual = await until(exchange, lambda r: len(r["messages"]) == 2 and all(m["state"] == "acked" for m in r["messages"]))
    ok({m["from"] for m in mutual["messages"]} == {bot["id"], "exec"}
       and (await adm.call("approval.list")) == before_approvals,
       "both bots wake, reply, and acknowledge the same thread without duplicate sends or approvals", mutual)
    ok(isinstance(await call(specialist, "inbox_ack", {"id": mutual["messages"][0]["id"]}), str),
       "a bot cannot acknowledge an inbox receipt owned by another bot")

    skill = await consent("skill_create", {"name": "Chords for practice", "description": "Organize a short chord rehearsal.",
                                           "body": "## Rehearsal\n\nPlay each chord slowly."})
    ok(isinstance(skill, dict) and skill.get("ok"), "the executive can create a reviewed Markdown skill", skill)
    discovered = await call(auth, "skills_list")
    notes = await call(auth, "skill_read", {"name": "Chords for practice"})
    ok(any(row["name"] == "Chords for practice" for row in discovered.get("skills", []))
       and "Play each chord slowly" in notes.get("markdown", ""), "the new skill is discoverable and readable")

    briefing = await consent("briefing_run", {})
    ok(isinstance(briefing, dict) and briefing.get("id"), "the executive can publish a scoped briefing", briefing)
    if isinstance(briefing, dict) and briefing.get("id"):
        latest = await call(auth, "briefing_get", {"id": briefing["id"]})
        ok(isinstance(latest, dict) and latest.get("native_session") == sid,
           "briefing is read back through its owning conversation")
    metrics = await call(auth, "core_resources")
    ok(isinstance(metrics, dict) and {"cpu_percent", "memory_percent", "storage_percent", "uptime_hours"}.issubset(metrics),
       "Core resource metrics come from the shared live meter")

    # Configure a real local HTTP account endpoint. The only fixture data is the
    # remote response, which is dispatched through ConnectorBroker and scoped MCP.
    connected = await adm.call("connector.canvas.set", {"base_url": f"http://127.0.0.1:{server.server_port}",
                                                       "token": CANVAS_TOKEN})
    ok(connected.get("ok"), "configured the disposable Canvas endpoint")
    ok("native__canvas_courses" not in await catalog(auth), "connection alone does not grant a companion access")
    await adm.call("connector.grant", {"bot": "exec", "scope": "canvas.read"})
    ok("native__canvas_courses" in await catalog(auth), "a new grant updates discovery for the same gateway token")
    courses = await call(auth, "canvas_courses")
    ok(isinstance(courses, dict) and courses["courses"][0]["name"] == "Introduction to Music"
       and CANVAS_TOKEN not in json.dumps(courses), "native connector read is live and keeps the bearer server-side", courses)
    await adm.call("connector.github.token.set", {"token": "github-smoke-only-auth"})
    await adm.call("connector.grant", {"bot": "exec", "scope": "github.read"})
    checks = await call(auth, "github_checks", {"repo": "sample/music", "sha": "a" * 40})
    issue = await call(auth, "github_issue", {"repo": "sample/music", "number": 12})
    ok(isinstance(checks, dict) and checks.get("checks", [{}])[0].get("conclusion") == "failure"
       and isinstance(issue, dict) and issue.get("issue", {}).get("title") == "Fix the lag spike",
       "GitHub check and issue evidence is fetched through the authorized gateway", (checks, issue))
    ok(isinstance(await call(auth, "github_checks", {"repo": "sample/music", "sha": "../other"}), str)
       and isinstance(await call(auth, "github_issue", {"repo": "sample/../other", "number": 12}), str),
       "malformed commit and repository paths are rejected")
    await adm.call("connector.ungrant", {"bot": "exec", "scope": "github.read"})
    ok(isinstance(await call(auth, "github_checks", {"repo": "sample/music", "sha": "a" * 40}), str)
       and isinstance(await call(auth, "github_issue", {"repo": "sample/music", "number": 12}), str),
       "revoking the GitHub grant blocks both evidence tools")
    await adm.call("connector.grant", {"bot": "exec", "scope": "github.read"})
    denied = await adm.call("policy.rules.add", {"rule": {"id": "native-github-deny", "layer": "deny",
        "match": {"tool": "github.*"}}})
    ok("__error__" not in denied and "native__github_pulls" not in await catalog(auth),
       "GitHub-specific policy removes the connected capability from discovery")
    ok(isinstance(await call(auth, "github_pulls", {"repo": "sample/music"}), str),
       "a connected GitHub account does not bypass the tool policy")
    ok(isinstance(await call(auth, "github_checks", {"repo": "sample/music", "sha": "a" * 40}), str)
       and isinstance(await call(auth, "github_issue", {"repo": "sample/music", "number": 12}), str),
       "GitHub policy denial also blocks check and issue evidence")
    server.block = True
    in_flight = asyncio.create_task(call(auth, "canvas_courses"))
    ok(await asyncio.to_thread(server.waiting.wait, 10), "connector request reached the test server")
    active = await adm.call("mcp.gateway.status")
    ok(active.get("in_flight_calls", 0) >= 1, "gateway tracks a connector call until its upstream operation completes", active)
    url = urlsplit(auth["url"])
    reader, writer = await asyncio.open_connection(url.hostname, url.port)
    body = json.dumps({"jsonrpc":"2.0", "id":17, "method":"tools/call",
                       "params":{"name":"native__canvas_courses", "arguments":{}}}).encode()
    writer.write((f"POST {url.path} HTTP/1.1\r\nHost: {url.netloc}\r\nAuthorization: Bearer {auth['token']}\r\n"
                  f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n").encode() + body)
    await writer.drain()
    async def two_calls():
        return await adm.call("mcp.gateway.status")
    ok(bool(await until(two_calls, lambda value: value.get("in_flight_calls", 0) >= 2, 10)),
       "a second connector call is tracked independently")
    writer.close()
    await writer.wait_closed()
    active = await adm.call("mcp.gateway.status")
    ok(active.get("in_flight_calls", 0) >= 2, "client disconnect does not declare an upstream call finished", active)
    pending_task = await adm.call("task.create", {"title":"Gateway hold fixture", "prompt":"Inspect the pending connector call",
        "spec":{"not_before":int(time.time() * 1000) + 120000}})
    task_id = pending_task["id"]
    database = Path(daemon.home, ".local/share/jarvis/jarvis.db")
    with sqlite3.connect(database) as db:
        db.execute("UPDATE work_queue SET status='execution_unconfirmed',session_id=? WHERE id=?", (sid, task_id))
        db.execute("INSERT INTO task_revision_delivery(task_id,revision,session_id,thread_id,turn_id,state) VALUES(?,?,?,?,?,?)",
                   (task_id, 1, sid, "fixture-thread", "fixture-turn", "unconfirmed"))
    held_review = await adm.call("task.reconcile", {"id":task_id, "confirmed_stopped":True})
    ok(held_review.get("__error__", {}).get("code") == "actions_unsettled" and
       "in-flight tool calls" in held_review["__error__"].get("message", ""),
       "a disconnected but unfinished connector call prevents releasing a revision hold", held_review)
    await adm.call("connector.ungrant", {"bot": "exec", "scope": "canvas.read"})
    server.release.set()
    ok(isinstance(await in_flight, str), "a revoked connector grant blocks an in-flight response")
    async def no_calls():
        return await adm.call("mcp.gateway.status")
    settled = await until(no_calls, lambda value: value.get("in_flight_calls") == 0, 10)
    ok(bool(settled), "completed gateway calls release their in-flight records", settled)
    with sqlite3.connect(database) as db:
        db.execute("DELETE FROM task_revision_delivery WHERE task_id=?", (task_id,))
        db.execute("UPDATE work_queue SET status='cancelled' WHERE id=?", (task_id,))
    ok("native__canvas_courses" not in await catalog(auth) and isinstance(await call(auth, "canvas_courses"), str),
       "revocation updates both catalog and direct calls")
    await adm.call("onboarding.suspend")
    suspended = await adm.call("mcp.gateway.token", {"session_id": sid})
    ok("native__context_budget" in await catalog(suspended), "native Core tools remain present when onboarding is suspended")

    # Keep one logical task across both restarts. Other scenarios deliver
    # structured events that can legitimately start new tasks in the executive chat.
    restart_bot = (await adm.call("bots.hire", {"bot": {
        "name": "Restart Fixture", "identity": {"name": "Restart Fixture"},
    }}))["bot"]
    restart_sid = (await adm.call("bots.standing", {"id": restart_bot["id"]}))["session_id"]
    await turn(adm, restart_sid, "Prepare the restart-safe recurring check-in.")
    restart_auth = await adm.call("mcp.gateway.token", {"session_id": restart_sid})
    restart_args = {**schedule_args, "name": "Restart-safe reminder"}
    restart_pending = await call(restart_auth, "schedule_create", restart_args)
    approval_id = restart_pending["approval_id"]
    await phone.rpc.ws.close()
    await eng.ws.close()
    await adm.ws.close()
    daemon.stop()
    daemon.start()
    await daemon.wait_ready()
    adm = await control(daemon)
    phone.rpc, restored_device, _, _ = await pair_device(daemon, adm, "native-capabilities-phone",
                                                        {"kind": "phone", "platform": "android"}, sk=phone.sk)
    ok(restored_device == phone.device_id and await phone.challenge(approval_id),
       "the same phone can review the saved signed action after Core restarts")
    completed = await complete_approval(restart_pending)
    await phone.rpc.close()
    await adm.close()
    daemon.stop()
    daemon.start()
    await daemon.wait_ready()
    adm = await control(daemon)
    restart_auth = await adm.call("mcp.gateway.token", {"session_id": restart_sid})
    schedules = (await call(restart_auth, "schedule_list"))["schedules"]
    retry = await call(restart_auth, "schedule_create", restart_args)
    ok([row["id"] for row in schedules] == [completed["id"]] and retry.get("status") == "completed"
       and retry.get("action_id") == restart_pending["action_id"]
       and retry.get("result", {}).get("id") == completed["id"],
       "completion and duplicate suppression survive another Core restart")
    await adm.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("pass --jarvisd PATH")
    server = ThreadingHTTPServer(("127.0.0.1", 0), Canvas)
    server.block = False
    server.waiting = threading.Event()
    server.release = threading.Event()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    daemon = Daemon(binary, "cindro-native-", fake_codex=PROVIDER, extra_env={"JARVIS_ROLE": "server", "JARVIS_GITHUB_API": f"http://127.0.0.1:{server.server_port}"})
    try:
        daemon.start()
        await daemon.wait_ready()
        await run(daemon, server)
    finally:
        server.release.set()
        server.shutdown()
        server.server_close()
        daemon.stop()
        daemon.log.close()
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
