#!/usr/bin/env python3
"""Talker/worker jobs over the real Cindro control and MCP gateway protocols.

A standing bot switched to the talker architecture gets only conversation
tools; start_job runs a worker (a fake Codex), its result lands in the chat's
event queue and wakes the talker without a user bubble; ask_user/message_job
round-trip a question; cancel_job stops a worker for good; a user message sent
while the talker is busy appears at once and is handled after the turn. A
worker's first turn already carries the [WORKER] preamble; Stop in the chat
cancels the chat's jobs (running and waiting) and the talker still drains
later events; stopping a worker session cancels its job and tells the talker.

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/job_worker_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import shlex
import time

from chat_widgets_smoke import mcp
from smoke_lib import (FAKE_CODEX_APP_SERVER, FAKE_CODEX_LEGACY_ECHO, Daemon, control, find_jarvisd, finish,
                       ok, wait_for)

# The standard fake Codex, but every app-server request is also logged per
# process, so the smoke can see the instructions a worker's first turn got.
LOGGING_APP_SERVER = FAKE_CODEX_APP_SERVER.replace(
    "    request = json.loads(line)\n",
    "    request = json.loads(line)\n"
    "    with open(os.path.join(os.environ[\"HOME\"], \".codex_requests\"), \"a\") as log:\n"
    "        log.write(json.dumps({\"pid\": os.getpid(), \"request\": request}) + \"\\n\")\n", 1)
assert LOGGING_APP_SERVER != FAKE_CODEX_APP_SERVER
# A job whose instructions carry HOLD keeps its worker's turn open until Cindro
# interrupts it, so "stop a running job" checks never race the fixture's delay.
HOLD = "[HOLD: keep working until stopped]"
_HELD = LOGGING_APP_SERVER.replace(
    "def complete(turn, number, stopped):\n    global active\n"
    "    if stopped.wait(float(os.environ.get(\"FAKE_CODEX_DELAY\", \"0.2\"))):",
    "def complete(turn, number, stopped, hold=False):\n    global active\n"
    "    if stopped.wait(600.0 if hold else float(os.environ.get(\"FAKE_CODEX_DELAY\", \"0.2\"))):", 1)
_HELD = _HELD.replace(
    "threading.Thread(target=complete, args=(turn, number, stopped), daemon=True).start()",
    "threading.Thread(target=complete, args=(turn, number, stopped, " + repr(HOLD) + " in json.dumps(params)),"
    " daemon=True).start()", 1)
assert _HELD.count("hold") >= 2 and repr(HOLD) in _HELD, "the fake app-server's hold hook did not apply"
LOGGING_APP_SERVER = _HELD
LOGGING_CODEX = FAKE_CODEX_LEGACY_ECHO.rsplit("exit 0", 1)[0] + (
    'case " $* " in *" app-server "*) exec python3 -u -c '
    + shlex.quote(LOGGING_APP_SERVER) + ';; esac\nexit 0\n')
# A job whose instructions carry FAIL_TURN has its worker's turn refused by the
# fake, so the job fails on its own (the daemon's failJob path, not a Stop).
FAIL_TURN = "[FAIL TURN: refuse this turn]"
_FAILING = LOGGING_APP_SERVER.replace(
    "    request = json.loads(line)\n",
    "    request = json.loads(line)\n"
    "    if request.get(\"method\") == \"turn/start\" and " + repr(FAIL_TURN) + " in json.dumps(request):\n"
    "        emit(id=request.get(\"id\"), error={\"code\": -32000, \"message\": \"the fixture refuses this turn\"})\n"
    "        continue\n", 1)
assert _FAILING != LOGGING_APP_SERVER, "the fake app-server's fail hook did not apply"
LOGGING_CODEX = LOGGING_CODEX.replace(shlex.quote(LOGGING_APP_SERVER), shlex.quote(_FAILING), 1)
assert "FAIL TURN" in LOGGING_CODEX, "the fake codex does not run the failing app-server"

TALKER_TOOLS = {"send_message", "start_job", "check_job", "cancel_job", "message_job", "ask_user", "call_user", "end_call",
                "notes_read", "notes_append", "list_worker_sessions",
                "proactive_act", "loop_add", "loop_close", "order_propose"}


def question_events(rpc, kind, **match):
    """The question.asked / question.resolved pushes a client received, filtered by data fields."""
    return [e["data"] for e in rpc.events if e.get("event") == kind
            and all(e["data"].get(k) == v for k, v in match.items())]


async def until(call, predicate, timeout=30.0):
    deadline = time.monotonic() + timeout
    result = None
    while time.monotonic() < deadline:
        result = await call()
        if predicate(result):
            return result
        await asyncio.sleep(0.2)
    return result


# Face states that mean the session's model turn (or a worker it is waiting on)
# is still running. session.list computes face_state from the live brain, so it
# is the daemon's own answer to "is this chat busy?" (BotFaceState.h).
BUSY_FACES = {"thinking", "talking", "working", "using_tool"}


async def wait_turn_done(rpc, sid, timeout=30.0):
    """Wait until session `sid` is no longer mid-turn. Fails the smoke (instead
    of returning quietly) on an RPC error, an unknown session or a timeout, so a
    check that follows can't pass just because nothing waited."""
    async def face():
        reply = await rpc.call("session.list", {})
        assert "__error__" not in reply, f"session.list failed while waiting for {sid}: {reply}"
        rows = [r for r in reply.get("sessions", []) if r.get("id") == sid]
        assert rows, f"session {sid} is not in session.list"
        return rows[0].get("face_state", "")

    state = await until(face, lambda f: f not in BUSY_FACES, timeout)
    ok(state not in BUSY_FACES, f"the chat finishes its turn within {timeout:.0f} s", state)
    return state


async def call_tool(auth, name, arguments):
    status, reply = await mcp(auth, "tools/call", {"name": name, "arguments": arguments})
    assert status == 200, reply
    result = reply["result"]
    return result["content"][0]["text"], bool(result.get("isError"))


async def history(rpc, sid):
    return (await rpc.call("session.history", {"session_id": sid}))["events"]


def messages(events, role):
    return [e["ev"] for e in events if e["ev"].get("kind") == "message" and e["ev"].get("role") == role]


async def job(rpc, job_id):
    return (await rpc.call("jobs.get", {"id": job_id}))["job"]


async def cancel_audit(rpc, job_id):
    """The jobs.cancel audit entries that name `job_id`, oldest first."""
    reply = await rpc.call("audit.list", {"limit": 500})
    assert "__error__" not in reply, reply
    return [e for e in reversed(reply.get("entries", []))
            if e.get("tool") == "jobs.cancel" and job_id in e.get("summary", "")]


def codex_requests(daemon):
    try:
        with open(os.path.join(daemon.home, ".codex_requests")) as fh:
            return [json.loads(line) for line in fh if line.strip()]
    except FileNotFoundError:
        return []


def first_turn_instructions(daemon, marker):
    """The thread instructions in force for the first turn whose input has `marker`."""
    reqs = codex_requests(daemon)
    for i, entry in enumerate(reqs):
        req = entry["request"]
        if req.get("method") == "turn/start" and marker in json.dumps(req):
            for prior in reversed(reqs[:i]):
                if prior["pid"] == entry["pid"] and prior["request"].get("method") in ("thread/start", "thread/resume"):
                    return json.dumps(prior["request"].get("params", {}))
            return ""
    return None


def aside_messages(events):
    return [m for m in messages(events, "assistant") if m.get("aside")]


async def run(daemon):
    desktop = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    try:
        standing = await desktop.call("bots.standing", {"id": "exec"})
        sid = standing["session_id"]
        await desktop.call("session.subscribe", {"session_ids": [sid]})

        got = await desktop.call("bots.architecture.get", {"id": "exec"})
        ok(got.get("architecture") == "talker", "bots start on the talker architecture", got)
        got = await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "classic"})
        ok(got.get("architecture") == "classic", "a bot can be switched to classic", got)
        ok("__error__" in await engine.call("bots.architecture.set", {"id": "exec", "architecture": "talker"}),
           "an engine token cannot switch a bot's architecture")
        ok("__error__" in await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "bogus"}),
           "unknown architectures are refused")
        got = await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "talker"})
        ok(got.get("architecture") == "talker", "the bot switches to the talker architecture", got)

        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        status, listed = await mcp(auth, "tools/list")
        names = {t["name"] for t in listed["result"]["tools"]}
        ok(names == TALKER_TOOLS, "the talker lists only conversation tools", sorted(names))
        send = next(t for t in listed["result"]["tools"] if t["name"] == "send_message")
        ok("status" not in send["inputSchema"]["properties"], "talker tools carry no status argument")

        text, err = await call_tool(auth, "render_widget", {"id": "x", "spec": {"type": "text", "text": "hi"}})
        ok(err, "the talker cannot call work tools", text)

        text, err = await call_tool(auth, "send_message", {"text": "Hello there.", "suggested_replies": ["Hi", "Not now"]})
        ok(not err, "send_message succeeds", text)
        said = messages(await history(desktop, sid), "assistant")
        ok(said and said[-1].get("text") == "Hello there." and said[-1].get("suggested_replies") == ["Hi", "Not now"]
           and said[-1].get("via") == "send_message", "send_message posts a message with suggested replies",
           said[-1] if said else None)
        # Chips never sink a message: extras and bad ones are dropped, hidden characters removed.
        text, err = await call_tool(auth, "send_message", {"text": "Chips", "suggested_replies": [
            "a", "b", "", 7, "x" * 200, "No\u202etw", "Not\u2800now", "c", "d", "e"]})
        said = messages(await history(desktop, sid), "assistant")
        ok(not err and said[-1].get("text") == "Chips"
           and said[-1].get("suggested_replies") == ["a", "b", "Notw", "Notnow"],
           "bad suggested replies are dropped or cleaned, the message still posts", said[-1] if said else text)
        text, err = await call_tool(auth, "send_message", {"text": "Stringly", "suggested_replies": '["Yes", "No"]'})
        said = messages(await history(desktop, sid), "assistant")
        ok(not err and said[-1].get("suggested_replies") == ["Yes", "No"],
           "a JSON-string list of replies is accepted", said[-1] if said else text)

        # --- a job runs to completion and reports into the chat's event queue
        text, err = await call_tool(auth, "start_job", {"title": "Count files", "instructions": "Count the files."})
        ok(not err, "start_job starts a worker", text)
        first = json.loads(text)["job_id"] if not err else ""
        row = await until(lambda: job(desktop, first), lambda j: j["state"] in ("done", "failed"), 40)
        ok(row["state"] == "done" and "reply" in row["result"], "the worker's answer becomes the job result", row)
        ok(row["worker_session_id"] and not row["active"], "the job records its worker and ends", row["worker_session_id"])
        listed = await desktop.call("jobs.list", {"session_id": sid})
        ok(any(j["id"] == first for j in listed["jobs"]), "jobs.list shows the chat's jobs")
        changed = [e for e in desktop.events if e.get("event") == "job.changed" and e["data"]["id"] == first]
        ok(changed and changed[-1]["data"]["state"] == "done", "clients receive job.changed", len(changed))

        events = await until(lambda: history(desktop, sid),
                             lambda h: any(m.get("aside") for m in messages(h, "assistant")), 30)
        asides = [m for m in messages(events, "assistant") if m.get("aside")]
        ok(bool(asides), "the job result wakes the talker; its free text is marked as an aside", len(asides))
        users = messages(events, "user")
        ok(not any("[CHAT EVENTS]" in m.get("text", "") for m in users), "event turns add no user bubble",
           [m.get("text", "")[:40] for m in users])
        text, err = await call_tool(auth, "check_job", {"job_id": first})
        ok(not err and json.loads(text)[0]["state"] == "done", "check_job reads the job record", text[:120])
        instructions = first_turn_instructions(daemon, f"[JOB {first}]")
        ok(instructions is not None and "[WORKER]" in instructions,
           "the worker's first turn already has the [WORKER] preamble",
           None if instructions is None else instructions[-160:])

        # --- ask_user / message_job round trip
        text, err = await call_tool(auth, "start_job", {"title": "Pick a colour", "instructions": "Ask which colour."})
        second = json.loads(text)["job_id"]
        worker = (await until(lambda: job(desktop, second), lambda j: j["worker_session_id"], 10))["worker_session_id"]
        wauth = await desktop.call("mcp.gateway.token", {"session_id": worker})
        status, wlisted = await mcp(wauth, "tools/list")
        wnames = {t["name"] for t in wlisted["result"]["tools"]}
        ok({"ask_user", "notes_read", "notes_append"} <= wnames and "start_job" not in wnames,
           "a worker gets ask_user and the notes, not the talker tools", sorted(wnames & (TALKER_TOOLS | {"ask_user"})))
        ok(all(t.get("_meta", {}).get("cindro/lane") == "worker" for t in wlisted["result"]["tools"]),
           "every worker tool is labelled lane: worker")
        text, err = await call_tool(wauth, "ask_user", {"status": "Asking about colour",
                                                        "question": "Red or blue?", "options": ["Red", "Blue"]})
        ok(not err, "ask_user is accepted", text)
        row = await job(desktop, second)
        ok(row["state"] == "needs_input" and row["question"] == "Red or blue?" and row["options"] == ["Red", "Blue"],
           "the job waits for the user's answer", row["state"])
        ok(await wait_for(lambda: question_events(desktop, "question.asked", job_id=second), 5),
           "a worker's ask_user pushes a question card to the apps")
        card = question_events(desktop, "question.asked", job_id=second)[-1]
        ok(card["question"] == "Red or blue?" and card["options"] == ["Red", "Blue"] and card["session_id"] == sid
           and card["title"] == "Pick a colour" and card["question_id"], "the card carries the question, options and job", card)
        listed_q = await desktop.call("question.list", {"session_id": sid})
        ok([q["question_id"] for q in listed_q["questions"]] == [card["question_id"]],
           "question.list replays the open card to an app that connects later", listed_q)
        ok(not (await desktop.call("question.list", {"session_id": "no-such-chat"}))["questions"],
           "question.list is scoped to a chat")
        ok("__error__" in await engine.call("question.answer", {"question_id": card["question_id"], "answer": "Red"}),
           "an engine token cannot answer a question")
        ok("__error__" in await engine.call("question.list", {}), "an engine token cannot read the open questions")
        bad = await desktop.call("question.answer", {"question_id": card["question_id"], "answer": "  "})
        ok(bad.get("__error__", {}).get("code") == "bad_request", "an empty answer is refused", bad)
        await asyncio.sleep(4)  # the worker's turn ends; the job must keep waiting
        row = await job(desktop, second)
        ok(row["state"] == "needs_input", "a finished worker turn does not end a job that awaits input", row["state"])
        text, err = await call_tool(auth, "message_job", {"job_id": second, "text": "Blue"})
        ok(not err, "message_job passes the answer", text)
        ok(await wait_for(lambda: question_events(desktop, "question.resolved", question_id=card["question_id"]), 5),
           "answering through the talker closes the worker's card on every app")
        ok(not (await desktop.call("question.list", {"session_id": sid}))["questions"], "no card stays open")
        row = await until(lambda: job(desktop, second), lambda j: j["state"] in ("done", "failed"), 40)
        ok(row["state"] == "done", "the worker continues with the answer and finishes", row["state"])
        wh = await history(desktop, worker)
        ok(any("Blue" in m.get("text", "") for m in messages(wh, "user")), "the worker received the answer as a turn")

        # --- Stop on a job that already ended says so and leaves the job done
        late = await desktop.call("jobs.cancel", {"id": second})
        ok("__error__" not in late, "Stop on an ended job is not an error (it is what Stop wanted)", late)
        ok(late.get("cancelled") is False and late.get("state") == "done" and late.get("id") == second,
           "jobs.cancel on a finished job says it was not cancelled and that it is done", late)
        row = await job(desktop, second)
        ok(row["state"] == "done" and not row["active"], "a finished job stays done after a late Stop", row)
        stops = await cancel_audit(desktop, second)
        ok(stops and not any(e["summary"].startswith("cancelled job") for e in stops)
           and "already ended" in stops[-1]["summary"],
           "the audit log says the late Stop found the job already ended, not that it was cancelled", stops)
        missing = await desktop.call("jobs.cancel", {"id": "no-such-job"})
        ok(missing.get("__error__", {}).get("code") == "not_found", "Stop on an unknown job is still not_found", missing)

        # --- a job that fails on its own is not logged as if someone pressed Stop
        text, err = await call_tool(auth, "start_job", {"title": "Doomed", "instructions": "Try this. " + FAIL_TURN})
        ok(not err, "a job that will fail starts", text)
        doomed = json.loads(text)["job_id"]
        row = await until(lambda: job(desktop, doomed), lambda j: j["state"] in ("done", "failed", "cancelled"), 30)
        ok(row["state"] == "failed", "a worker whose turn is refused fails its job", row)
        ok(not await cancel_audit(desktop, doomed), "a failed job writes no jobs.cancel audit entry",
           await cancel_audit(desktop, doomed))
        late = await desktop.call("jobs.cancel", {"id": doomed})
        ok(late.get("cancelled") is False and late.get("state") == "failed",
           "Stop on a failed job says it was not cancelled and that it failed", late)

        # --- cancel stops the worker for good
        text, err = await call_tool(auth, "start_job", {"title": "Long task", "instructions": "Take your time."})
        third = json.loads(text)["job_id"]
        text, err = await call_tool(auth, "cancel_job", {"job_id": third})
        ok(not err, "cancel_job stops a job", text)
        await asyncio.sleep(4)
        row = await job(desktop, third)
        ok(row["state"] == "cancelled", "a cancelled job stays cancelled after its worker winds down", row["state"])
        text, err = await call_tool(auth, "message_job", {"job_id": third, "text": "more"})
        ok(err, "an ended job takes no messages", text)

        # --- question cards: the answer goes straight back to whoever asked
        await wait_turn_done(desktop, sid)
        text, err = await call_tool(auth, "ask_user", {"question": "Which folder?", "options": ["Docs", "Desk"]})
        ok(not err, "the talker has ask_user", text)
        ok(await wait_for(lambda: [q for q in question_events(desktop, "question.asked") if not q.get("job_id")
                                   and q["question"] == "Which folder?"], 5), "the talker's ask_user opens a card")
        tcard = [q for q in question_events(desktop, "question.asked") if q["question"] == "Which folder?"][-1]
        ok(tcard["session_id"] == sid and tcard["options"] == ["Docs", "Desk"] and not tcard.get("job_id"),
           "the talker's card belongs to its chat and has no job", tcard)
        text, err = await call_tool(auth, "ask_user", {"question": "x" * 1001})
        ok(err, "an over-long question is refused", text[:60])
        text, err = await call_tool(auth, "ask_user", {"question": "Pick", "options": ["a", "b", "c", "d", "e"]})
        ok(err, "more than 4 options are refused", text[:60])
        before_users = len(messages(await history(desktop, sid), "user"))
        before_asides = len(aside_messages(await history(desktop, sid)))
        got = await desktop.call("question.answer", {"question_id": tcard["question_id"], "answer": "Docs"})
        ok("__error__" not in got and got.get("answered"), "the user answers the talker's card", got)
        ok(await wait_for(lambda: question_events(desktop, "question.resolved", question_id=tcard["question_id"]), 5),
           "the card closes once answered")
        again = await desktop.call("question.answer", {"question_id": tcard["question_id"], "answer": "Desk"})
        ok(again.get("__error__", {}).get("code") == "stale", "a second answer loses the race", again)
        users = messages(await history(desktop, sid), "user")
        ok(len(users) == before_users + 1 and users[-1]["text"] == "Docs",
           "the answer reaches the talker as the user's message", [m["text"] for m in users][-2:])
        events = await until(lambda: history(desktop, sid),
                             lambda h: len(aside_messages(h)) > before_asides, 30)
        ok(len(aside_messages(events)) > before_asides, "the talker takes a turn on the answer")
        await wait_turn_done(desktop, sid)

        # typing in the chat instead of tapping the card also answers the talker's question
        text, err = await call_tool(auth, "ask_user", {"question": "Tea or coffee?"})
        ok(not err, "the talker asks again", text)
        ok(await wait_for(lambda: [q for q in question_events(desktop, "question.asked")
                                   if q["question"] == "Tea or coffee?"], 5), "the second card opens")
        qid = [q for q in question_events(desktop, "question.asked") if q["question"] == "Tea or coffee?"][-1]["question_id"]
        sent = await desktop.call("session.send", {"session_id": sid, "text": "Coffee please"})
        ok("__error__" not in sent, "the user types an answer in the chat", sent)
        ok(await wait_for(lambda: question_events(desktop, "question.resolved", question_id=qid), 5),
           "typing in the chat closes the talker's card")
        await wait_turn_done(desktop, sid)

        # a worker's card, answered with question.answer (no talker relay)
        text, err = await call_tool(auth, "start_job", {"title": "Card job", "instructions": "Ask which size."})
        qjob = json.loads(text)["job_id"]
        qworker = (await until(lambda: job(desktop, qjob), lambda j: j["worker_session_id"], 10))["worker_session_id"]
        qauth = await desktop.call("mcp.gateway.token", {"session_id": qworker})
        text, err = await call_tool(qauth, "ask_user", {"status": "Asking about size", "question": "Small or large?",
                                                        "options": ["Small", "Large"]})
        ok(not err, "the worker asks", text)
        ok(await wait_for(lambda: question_events(desktop, "question.asked", job_id=qjob), 5), "its card opens")
        wcard = question_events(desktop, "question.asked", job_id=qjob)[-1]
        got = await desktop.call("question.answer", {"question_id": wcard["question_id"], "answer": "Large"})
        ok("__error__" not in got and got.get("answered"), "the user answers the worker's card", got)
        ok(await wait_for(lambda: question_events(desktop, "question.resolved", question_id=wcard["question_id"]), 5),
           "the worker's card closes")
        row = await until(lambda: job(desktop, qjob), lambda j: j["state"] in ("done", "failed"), 40)
        ok(row["state"] == "done", "the worker continues with the answer and finishes", row["state"])
        wh = await history(desktop, qworker)
        ok(any("Large" in m.get("text", "") for m in messages(wh, "user")), "the worker received the answer as a turn")
        users = messages(await history(desktop, sid), "user")
        ok(any(m.get("text") == "Large" and m.get("via") == "question_answer" for m in users),
           "the chat shows what the user answered", [m.get("text") for m in users][-3:])
        again = await desktop.call("question.answer", {"question_id": wcard["question_id"], "answer": "Small"})
        ok(again.get("__error__", {}).get("code") == "stale", "an answered worker card cannot be answered twice", again)

        # --- the user is never blocked by a busy talker
        await wait_turn_done(desktop, sid)
        a = await desktop.call("session.send", {"session_id": sid, "text": "First question"})
        b = await desktop.call("session.send", {"session_id": sid, "text": "Second question"})
        ok("__error__" not in a and "__error__" not in b, "two quick messages are both accepted", (a, b))
        quick = messages(await history(desktop, sid), "user")
        ok([m["text"] for m in quick][-2:] == ["First question", "Second question"],
           "a message sent while the talker is busy shows at once", [m["text"] for m in quick][-2:])
        events = await until(lambda: history(desktop, sid),
                             lambda h: sum(1 for m in messages(h, "assistant") if m.get("aside")) >= len(asides) + 2, 40)
        later = [m for m in messages(events, "assistant") if m.get("aside")]
        ok(len(later) >= len(asides) + 2, "the queued message is handled in a later talker turn", len(later))
        ok(sum(1 for m in messages(events, "user") if m["text"] == "Second question") == 1,
           "the queued message is not duplicated")

        # --- shared notes
        text, err = await call_tool(auth, "notes_append", {"title": "Prefs", "text": "Likes blue."})
        ok(not err, "notes_append adds a note", text)
        text, err = await call_tool(auth, "notes_read", {})
        ok("Likes blue." in text and "SHARED NOTES" in text, "notes_read returns the notes block", text[:80])
        notes = await desktop.call("notes.list")
        ok(notes["notes"] and notes["notes"][0]["title"] == "Prefs", "notes.list shows the note")
        text, err = await call_tool(auth, "notes_append", {"title": "Key", "text": "token ghp_" + "a" * 36})
        ok(err, "notes refuse credentials", text)

        # --- the Settings editors (desktop and phone): notes.put / list / remove
        ok(notes.get("max", 0) > 0 and notes.get("size", 0) > 0, "notes.list reports size and cap",
           {k: notes.get(k) for k in ("size", "max")})
        seen = len([e for e in desktop.events if e.get("event") == "notes.changed"])
        put = await desktop.call("notes.put", {"title": "Home", "body": "The NAS is nas.local."})
        nid = put.get("id", "")
        ok(nid.startswith("note_"), "notes.put creates a note", put)
        ok(await wait_for(lambda: len([e for e in desktop.events if e.get("event") == "notes.changed"]) > seen, 5),
           "notes.put broadcasts notes.changed")
        put = await desktop.call("notes.put", {"id": nid, "title": "Home", "body": "The NAS is nas.lan."})
        listed = await desktop.call("notes.list")
        mine = [n for n in listed["notes"] if n["id"] == nid]
        ok(put.get("id") == nid and mine and mine[0]["body"] == "The NAS is nas.lan."
           and mine[0]["updated_by"] == "user", "notes.put with an id edits in place", mine)
        bad = await desktop.call("notes.put", {"title": "Key", "body": "token ghp_" + "a" * 36})
        ok(bad.get("__error__", {}).get("code") == "bad_request", "notes.put refuses credentials", bad)
        bad = await desktop.call("notes.put", {"title": "ghp_" + "b" * 36, "body": "harmless"})
        ok(bad.get("__error__", {}).get("code") == "bad_request", "notes.put refuses a credential title", bad)
        big = await desktop.call("notes.put", {"title": "Big", "body": "x" * (listed["max"] + 1)})
        ok(big.get("__error__", {}).get("code") == "too_large", "notes.put refuses going over the cap", big)
        gone = await desktop.call("notes.remove", {"id": nid})
        listed = await desktop.call("notes.list")
        ok(gone.get("removed") and all(n["id"] != nid for n in listed["notes"]), "notes.remove deletes it")
        again = await desktop.call("notes.remove", {"id": nid})
        ok(again.get("__error__", {}).get("code") == "not_found", "notes.remove of a missing note is not_found", again)

        # --- Stop in the chat cancels the chat's jobs, running or waiting
        await wait_turn_done(desktop, sid)
        text, err = await call_tool(auth, "start_job", {"title": "Wait then stop", "instructions": "Ask first."})
        waiting_job = json.loads(text)["job_id"]
        waiter = (await until(lambda: job(desktop, waiting_job), lambda j: j["worker_session_id"], 10))["worker_session_id"]
        wauth = await desktop.call("mcp.gateway.token", {"session_id": waiter})
        text, err = await call_tool(wauth, "ask_user", {"status": "Asking", "question": "Go on?"})
        ok(not err and (await job(desktop, waiting_job))["state"] == "needs_input", "a job waits for input", text)
        ok(any(q.get("job_id") == waiting_job for q in (await desktop.call("question.list", {"session_id": sid}))["questions"]),
           "the waiting job has an open card")
        text, err = await call_tool(auth, "start_job", {"title": "Stop me", "instructions": "Work slowly. " + HOLD})
        running_job = json.loads(text)["job_id"]
        ok((await job(desktop, running_job))["state"] == "running", "another job is running")
        stopped = await desktop.call("session.cancel", {"session_id": sid})
        ok("__error__" not in stopped, "the user stops the chat", stopped)
        rows = [await until(lambda j=j: job(desktop, j), lambda r: r["state"] != "running" and r["state"] != "needs_input", 10)
                for j in (running_job, waiting_job)]
        ok(all(r["state"] == "cancelled" for r in rows), "Stop in the chat cancels its running and waiting jobs",
           [(r["state"], r["error"]) for r in rows])
        ok(not any(q.get("job_id") == waiting_job for q in (await desktop.call("question.list", {"session_id": sid}))["questions"]),
           "Stop closes the cards of the jobs it cancelled")
        await asyncio.sleep(4)  # the workers wind down; their turn ends must not revive or re-finish the jobs
        rows = [await job(desktop, j) for j in (running_job, waiting_job)]
        ok(all(r["state"] == "cancelled" and not r["active"] for r in rows), "the stopped jobs stay cancelled",
           [r["state"] for r in rows])
        text, err = await call_tool(wauth, "notes_read", {})
        ok(err, "a stopped job's worker has no job tools any more", text[:80])

        before = len(aside_messages(await history(desktop, sid)))
        sent = await desktop.call("session.send", {"session_id": sid, "text": "What happened?"})
        ok("__error__" not in sent, "the user can talk again after Stop", sent)
        events = await until(lambda: history(desktop, sid), lambda h: len(aside_messages(h)) > before, 30)
        ok(len(aside_messages(events)) > before, "the talker takes its next turn after Stop", len(aside_messages(events)))

        # --- stopping a job's worker session cancels the job and tells the talker
        await wait_turn_done(desktop, sid)
        await asyncio.sleep(1)
        text, err = await call_tool(auth, "start_job", {"title": "Worker stop", "instructions": "Work slowly. " + HOLD})
        lone = json.loads(text)["job_id"]
        worker = (await until(lambda: job(desktop, lone), lambda j: j["worker_session_id"], 10))["worker_session_id"]
        before = len(aside_messages(await history(desktop, sid)))
        stopped = await desktop.call("session.cancel", {"session_id": worker})
        ok("__error__" not in stopped, "the user stops the worker's session", stopped)
        row = await until(lambda: job(desktop, lone), lambda r: not r["active"], 10)
        ok(row["state"] == "cancelled" and "stopped" in row["error"], "a stopped worker cancels its job",
           (row["state"], row["error"]))
        events = await until(lambda: history(desktop, sid), lambda h: len(aside_messages(h)) > before, 30)
        ok(len(aside_messages(events)) > before, "the talker is woken to report the stopped job", len(aside_messages(events)))
        await asyncio.sleep(3)
        ok((await job(desktop, lone))["state"] == "cancelled", "the job stays cancelled after the worker winds down")

        # --- Stop on a job card (jobs.cancel) while the talker is idle: it hears at its next turn
        await wait_turn_done(desktop, sid)
        await asyncio.sleep(1)
        # start_job comes from outside a talker turn, so the talker stays idle
        # while the (held) worker runs; the card's Stop must find it running.
        text, err = await call_tool(auth, "start_job", {"title": "Card stop zq7", "instructions": "Work slowly. " + HOLD})
        card = json.loads(text)["job_id"]
        row = await until(lambda: job(desktop, card), lambda j: j["worker_session_id"], 10)
        ok(row["active"] and row["state"] == "running", "the job is still running when its card's Stop is pressed",
           row["state"])
        stopped = await desktop.call("jobs.cancel", {"id": card})
        ok(stopped.get("cancelled"), "jobs.cancel stops a job from its card", stopped)
        await desktop.call("session.send", {"session_id": sid, "text": "Anything new?"})
        heard = lambda: any("Card stop zq7" in json.dumps(r) and "cancelled" in json.dumps(r) for r in codex_requests(daemon))
        await wait_for(heard, 30)
        ok(heard(),
           "the talker's next turn includes the job stopped from its card")

        # --- back to classic restores the normal tool list
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "classic"})
        status, listed = await mcp(auth, "tools/list")
        names = {t["name"] for t in listed["result"]["tools"]}
        ok("send_message" not in names and "setup__computer_card" in names, "classic restores the normal tools")
    finally:
        await desktop.close()
        await engine.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")

    async def main():
        # Slow fake turns so the smoke can act while a worker or the talker runs.
        daemon = Daemon(binary, "cindro-jobs-", fake_codex=LOGGING_CODEX, extra_env={"FAKE_CODEX_DELAY": "2", "JARVIS_DEFAULT_BOT_ARCHITECTURE": ""})
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon)
        except Exception as error:
            import traceback
            traceback.print_exc()
            ok(False, f"smoke raised {type(error).__name__}: {error}")
        return finish(daemon, args.keep)

    raise SystemExit(asyncio.run(main()))
