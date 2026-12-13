#!/usr/bin/env python3
"""A talker sees the images the user attaches, and can pass them to a job's worker.

Bug: a talker (conversation-only) Claude brain runs with no native tools, yet its
image turns told the model to "view each with your Read tool". Blind, it started
a job "Read attached image" with a Core file path, and the worker went looking for
the file on the wrong machines. Now:

  Claude talker: an image turn keeps `--tools=` (no Read, no extra directory) and
  sends the picture inside the message (`--input-format stream-json`, a base64
  image block); a text-only turn is unchanged; the talker's instructions say it
  sees images itself. start_job{attachments:true} gives the worker the chat's
  latest images the same way (copied into the worker's own attachment folder);
  without the flag a worker gets none, and a chat with no images is refused.
  Codex talker: the image reaches turn/start as a localImage, and a job's worker
  gets its copy the same way.

A fake `claude` on PATH records argv, stdin and the system-prompt file per call.

env -u PYTHONPATH python3 scripts/talker_image_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chat_widgets_smoke import mcp  # noqa: E402
from job_worker_smoke import LOGGING_CODEX, codex_requests  # noqa: E402
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for  # noqa: E402

# A real 1x1 PNG.
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
PNG_B64 = base64.b64encode(PNG).decode()

FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, sys, uuid
argv = sys.argv[1:]
stdin = sys.stdin.read()
system = ""
if "--append-system-prompt-file" in argv:
    try:
        system = open(argv[argv.index("--append-system-prompt-file") + 1]).read()
    except OSError:
        pass
sid = ""
for flag in ("--session-id", "--resume"):
    if flag in argv:
        sid = argv[argv.index(flag) + 1]
sid = sid or str(uuid.uuid4())
with open(os.path.join(os.environ["HOME"], "claude_calls.jsonl"), "a") as log:
    log.write(json.dumps({"argv": argv, "stdin": stdin, "system": system}) + "\n")
def out(o):
    print(json.dumps(o), flush=True)
out({"type": "system", "subtype": "init", "session_id": sid, "tools": [], "model": "fixture"})
out({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": "Noted."}]},
     "session_id": sid})
out({"type": "result", "subtype": "success", "is_error": False, "result": "Noted.", "session_id": sid})
'''


def claude_calls(d):
    try:
        with open(os.path.join(d.home, "claude_calls.jsonl")) as fh:
            return [json.loads(line) for line in fh if line.strip()]
    except FileNotFoundError:
        return []


def call_with(d, marker):
    return next((c for c in claude_calls(d) if marker in c["stdin"]), None)


def stream_message(call):
    """The single stream-json user message on a call's stdin, or None."""
    try:
        line = json.loads(call["stdin"])
    except (ValueError, TypeError):
        return None
    return line.get("message") if line.get("type") == "user" else None


def images_in(message):
    return [b for b in (message or {}).get("content", []) if b.get("type") == "image"]


def text_in(message):
    return "".join(b.get("text", "") for b in (message or {}).get("content", []) if b.get("type") == "text")


async def call_tool(auth, name, arguments):
    status, reply = await mcp(auth, "tools/call", {"name": name, "arguments": arguments})
    assert status == 200, reply
    result = reply["result"]
    return result["content"][0]["text"], bool(result.get("isError"))


async def job(rpc, job_id):
    return (await rpc.call("jobs.get", {"id": job_id}))["job"]


async def until_job(rpc, job_id, pred, timeout=30.0):
    async def check():
        row = await job(rpc, job_id)
        return row if pred(row) else None
    return await wait_for(check, timeout, 0.2)


async def session_row(rpc, sid):
    listed = await rpc.call("session.list")
    return next((s for s in listed.get("sessions", []) if s.get("id") == sid), {})


async def idle(rpc, sid):
    async def check():
        return (await session_row(rpc, sid)).get("state") not in ("running", "starting")
    await wait_for(check, 30, 0.2)
    await asyncio.sleep(0.5)


async def claude_run(d):
    desktop = await control(d)
    try:
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        got = await desktop.call("bots.architecture.get", {"id": "exec"})
        ok(got.get("architecture") == "talker", "claude: the bot uses the talker architecture", got)
        row = await session_row(desktop, sid)
        ok(row.get("brain") == "claude", "claude: the talker runs on the Claude brain", row.get("brain"))
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})

        text, err = await call_tool(auth, "start_job", {"title": "Use the image", "instructions": "x",
                                                        "attachments": True})
        ok(err and "no attached images" in text, "claude: attachments are refused when the chat has no images", text)

        # --- the talker's own image turn
        sent = await desktop.call("session.send", {"session_id": sid, "text": "What colour is this pixel q1?",
                                                   "images": [{"mime": "image/png", "b64": PNG_B64}]})
        ok("__error__" not in sent, "claude: an image message is accepted", sent)
        call = await wait_for(lambda: call_with(d, "pixel q1"), 30)
        ok(call is not None, "claude: the talker took a turn for the image message")
        call = call or {"argv": [], "stdin": "", "system": ""}
        argv = call["argv"]
        ok("--tools=" in argv, "claude: the image turn still has no native tools", argv)
        ok("--input-format" in argv and argv[argv.index("--input-format") + 1] == "stream-json",
           "claude: the image turn sends stream-json input", argv)
        ok(not any(a.startswith("--add-dir=") and "attachments" in a for a in argv),
           "claude: no attachment directory is opened to the talker", [a for a in argv if "add-dir" in a])
        ok(not any("Read" in a for a in argv), "claude: Read is never allowed", argv)
        message = stream_message(call)
        ok(message is not None and message.get("role") == "user", "claude: stdin is one stream-json user message",
           call["stdin"][:200])
        images = images_in(message)
        ok(len(images) == 1 and images[0]["source"] == {"type": "base64", "media_type": "image/png", "data": PNG_B64},
           "claude: the talker's model receives the image bytes", [i.get("source", {}).get("media_type") for i in images])
        said = text_in(message)
        ok("pixel q1" in said and "included in this message" in said and "Read tool" not in said
           and "/attachments/" not in said, "claude: the note says the image is in the message, with no file path",
           said[-200:])
        ok("you can see them directly" in call["system"] and "never start a job just to look at an image" in call["system"],
           "claude: the talker is told it sees images itself", call["system"][-400:])
        await idle(desktop, sid)

        # --- a text-only talker turn is unchanged
        await desktop.call("session.send", {"session_id": sid, "text": "Plain words q2"})
        plain = await wait_for(lambda: call_with(d, "Plain words q2"), 30)
        ok(plain is not None and "--input-format" not in plain["argv"] and "--tools=" in plain["argv"]
           and stream_message(plain) is None, "claude: a text-only talker turn keeps plain stdin and no tools",
           plain and plain["argv"])
        await idle(desktop, sid)

        # --- a job that needs the image gets it the same way
        text, err = await call_tool(auth, "start_job", {"title": "Screenshot into README",
                                                        "instructions": "Put the attached screenshot in README q3.",
                                                        "attachments": True})
        ok(not err, "claude: start_job with attachments starts a worker", text)
        job_id = json.loads(text)["job_id"] if not err else ""
        worker_call = await wait_for(lambda: call_with(d, f"[JOB {job_id}]"), 30)
        ok(worker_call is not None, "claude: the worker took its first turn")
        worker_call = worker_call or {"argv": [], "stdin": ""}
        wmessage = stream_message(worker_call)
        wimages = images_in(wmessage)
        ok(len(wimages) == 1 and wimages[0]["source"].get("data") == PNG_B64,
           "claude: the worker's model receives the chat's image", len(wimages))
        ok("--tools=" in worker_call["argv"] and not any("Read" in a for a in worker_call["argv"]),
           "claude: the worker gets the image without a Read tool", worker_call["argv"])
        ok("come with this message" in text_in(wmessage) and "/attachments/" not in text_in(wmessage),
           "claude: the worker is told the image comes with the task, not where to find it", text_in(wmessage)[-300:])
        row = await until_job(desktop, job_id, lambda j: j["worker_session_id"], 10)
        worker = (row or {}).get("worker_session_id", "")
        copies = os.path.join(d.home, ".local", "share", "jarvis", "attachments", worker)
        ok(worker and os.path.isdir(copies) and any(open(os.path.join(copies, f), "rb").read() == PNG
                                                    for f in os.listdir(copies)),
           "claude: the image is copied into the worker's own attachment folder", copies)
        await until_job(desktop, job_id, lambda j: not j["active"], 30)
        await idle(desktop, sid)

        # --- without the flag a worker gets no images
        text, err = await call_tool(auth, "start_job", {"title": "Plain job", "instructions": "Count files q4."})
        plain_job = json.loads(text)["job_id"] if not err else ""
        pcall = await wait_for(lambda: call_with(d, f"[JOB {plain_job}]"), 30)
        ok(pcall is not None and stream_message(pcall) is None and "--input-format" not in pcall["argv"],
           "claude: a job without attachments gets no images", pcall and pcall["argv"])
        await until_job(desktop, plain_job, lambda j: not j["active"], 30)
        await idle(desktop, sid)

        text, err = await call_tool(auth, "start_job", {"title": "Code it", "instructions": "x", "agent": "claude_code",
                                                        "attachments": True})
        ok(err and "coding agent" in text, "claude: attachments are refused for a laptop coding agent", text)

        # --- a client-supplied path outside Core's attachment folder is never sent or passed on
        await desktop.call("session.send", {"session_id": sid, "text": "And this one q7?", "images": ["/etc/hostname"]})
        odd = await wait_for(lambda: call_with(d, "this one q7"), 30)
        ok(odd is not None and not images_in(stream_message(odd)) and "could not be included" in odd["stdin"],
           "claude: a non-image file is reported to the model, not sent", odd and odd["stdin"][-200:])
        await idle(desktop, sid)
        text, err = await call_tool(auth, "start_job", {"title": "Use it", "instructions": "x", "attachments": True})
        ok(err and "no attached images" in text, "claude: a path outside the chat's attachments never reaches a worker",
           text)
    finally:
        await desktop.close()


async def codex_run(d):
    desktop = await control(d)
    try:
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        await desktop.call("session.send", {"session_id": sid, "text": "What is this q5?",
                                            "images": [{"mime": "image/png", "b64": PNG_B64}]})

        def turn_with(marker):
            for entry in codex_requests(d):
                req = entry["request"]
                if req.get("method") == "turn/start" and marker in json.dumps(req):
                    return req["params"]["input"]
            return None

        talker_input = await wait_for(lambda: turn_with("q5"), 30)
        local = [i for i in talker_input or [] if i.get("type") == "localImage"]
        ok(len(local) == 1 and open(local[0]["path"], "rb").read() == PNG,
           "codex: the talker's turn carries the image as a localImage", talker_input)
        await idle(desktop, sid)
        text, err = await call_tool(auth, "start_job", {"title": "Use it", "instructions": "Crop the image q6.",
                                                        "attachments": True})
        ok(not err, "codex: start_job with attachments starts a worker", text)
        job_id = json.loads(text)["job_id"] if not err else ""
        worker_input = await wait_for(lambda: turn_with(f"[JOB {job_id}]"), 30)
        row = await until_job(desktop, job_id, lambda j: j["worker_session_id"], 10)
        worker = (row or {}).get("worker_session_id", "")
        wlocal = [i for i in worker_input or [] if i.get("type") == "localImage"]
        ok(len(wlocal) == 1 and f"/attachments/{worker}/" in wlocal[0]["path"]
           and open(wlocal[0]["path"], "rb").read() == PNG,
           "codex: the worker's first turn carries its own copy of the image", wlocal)
        await until_job(desktop, job_id, lambda j: not j["active"], 30)
    finally:
        await desktop.close()


def make_daemon(binary, prefix, brain, **kwargs):
    d = Daemon(binary, prefix, extra_env={"JARVIS_DEFAULT_BOT_ARCHITECTURE": ""}, **kwargs)
    if brain == "claude":
        cfg = os.path.join(d.cfg, "config.toml")
        with open(cfg) as fh:
            body = fh.read().replace('default_brain = "codex"', 'default_brain = "claude"', 1)
        with open(cfg, "w") as fh:
            fh.write(body)
        path = os.path.join(d.home, "bin", "claude")
        with open(path, "w") as fh:
            fh.write(FAKE_CLAUDE)
        os.chmod(path, 0o755)
        os.makedirs(os.path.join(d.home, ".claude"), exist_ok=True)
        with open(os.path.join(d.home, ".claude", ".claude.json"), "w") as fh:
            json.dump({"oauthAccount": {"accountUuid": "fixture"}}, fh)
    return d


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")

    async def main():
        rc = 0
        for brain, runner, kwargs in (("claude", claude_run, {}), ("codex", codex_run, {"fake_codex": LOGGING_CODEX})):
            d = make_daemon(binary, f"cindro-talker-img-{brain}-", brain, **kwargs)
            print(f"--- {brain}: HOME={d.home}")
            d.start()
            try:
                await d.wait_ready()
                await runner(d)
            except Exception as error:
                import traceback
                traceback.print_exc()
                ok(False, f"{brain}: smoke raised {type(error).__name__}: {error}")
            rc = finish(d, args.keep)
        return rc

    raise SystemExit(asyncio.run(main()))
