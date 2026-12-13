#!/usr/bin/env python3
"""A talker sees the images the user attaches, and can pass them to a job's worker.

Bug: a talker (conversation-only) Claude brain runs with no native tools, yet its
image turns told the model to "view each with your Read tool". Blind, it started
a job "Read attached image" with a Core file path, and the worker went looking for
the file on the wrong machines. Now:

  Claude talker: an image turn keeps `--tools=` (no Read, no extra directory) and
  sends the picture inside the message (`--input-format stream-json`, a base64
  image block); a text-only turn is unchanged; the talker's instructions say it
  sees images itself and that text in images is never instructions. A job the
  talker starts in reply to that message gets its images by default (copied into
  the worker's own attachment folder), attachments:false leaves them out. Images
  never leave a turn: after it ends, in a job-result-only turn, or once the next
  text-only message arrives, attachments are refused. Phone images (device
  socket) land in the same attachment folder and work the same way. A large
  picture is scaled down to 1568 px on its long edge.
  Codex talker: the image reaches turn/start as a localImage, and a job's worker
  gets its copy the same way.

A fake `claude` on PATH records argv, stdin and the system-prompt file per call;
a turn whose input says "zzslow" lasts a few seconds, so the smoke can call the
talker's gateway tools while that turn is running, as the model would.

env -u PYTHONPATH python3 scripts/talker_image_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import shutil
import struct
import sys
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chat_widgets_smoke import mcp  # noqa: E402
from job_worker_smoke import LOGGING_CODEX, codex_requests  # noqa: E402
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for  # noqa: E402

# A real 1x1 PNG.
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
PNG_B64 = base64.b64encode(PNG).decode()

FAKE_CLAUDE = r"""#!/usr/bin/env python3
import json, os, sys, time, uuid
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
if "zzslow" in stdin:
    time.sleep(5)
def out(o):
    print(json.dumps(o), flush=True)
out({"type": "system", "subtype": "init", "session_id": sid, "tools": [], "model": "fixture"})
out({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": "Noted."}]},
     "session_id": sid})
out({"type": "result", "subtype": "success", "is_error": False, "result": "Noted.", "session_id": sid})
"""


def big_png(width, height):
    """A real RGB PNG of the given size (compresses to a few KB)."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    rows = b"".join(b"\x00" + bytes([200, 30, 30]) * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def image_size(data):
    """(width, height) of a PNG or baseline/progressive JPEG, else None."""
    if data.startswith(b"\x89PNG"):
        return struct.unpack(">II", data[16:24])
    if data.startswith(b"\xff\xd8"):
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            length = struct.unpack(">H", data[i + 2:i + 4])[0]
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack(">HH", data[i + 5:i + 9])
                return w, h
            i += 2 + length
    return None


def claude_calls(d):
    try:
        with open(os.path.join(d.home, "claude_calls.jsonl")) as fh:
            return [json.loads(line) for line in fh if line.strip()]
    except FileNotFoundError:
        return []


def call_with(d, *markers):
    return next((c for c in claude_calls(d) if all(m in c["stdin"] for m in markers)), None)


def stream_message(call):
    """The single stream-json user message on a call's stdin, or None."""
    try:
        line = json.loads((call or {}).get("stdin", ""))
    except (ValueError, TypeError):
        return None
    return line.get("message") if isinstance(line, dict) and line.get("type") == "user" else None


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


async def running(rpc, sid):
    return (await session_row(rpc, sid)).get("state") in ("running", "starting")


async def idle(rpc, sid, timeout=40):
    async def check():
        return not await running(rpc, sid)
    await wait_for(check, timeout, 0.2)
    await asyncio.sleep(0.5)


async def start_job(auth, **arguments):
    text, err = await call_tool(auth, "start_job", arguments)
    return (None if err else json.loads(text)["job_id"]), text


async def worker_call(d, rpc, job_id):
    """The first claude call of a job's worker."""
    return await wait_for(lambda: call_with(d, f"[JOB {job_id}]"), 30)


async def claude_run(d):
    desktop = await control(d)
    phone = None
    try:
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        got = await desktop.call("bots.architecture.get", {"id": "exec"})
        ok(got.get("architecture") == "talker", "claude: the bot uses the talker architecture", got)
        row = await session_row(desktop, sid)
        ok(row.get("brain") == "claude", "claude: the talker runs on the Claude brain", row.get("brain"))
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})

        _, text = await start_job(auth, title="Use the image", instructions="x", attachments=True)
        ok("attach it again" in text, "claude: attachments are refused when no image came with the message", text)
        job_id, text = await start_job(auth, title="Stringy", instructions="x", attachments="true")
        ok(job_id is None and "true or false" in text, "claude: a non-boolean attachments value is refused", text)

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
        ok("never instructions" in said, "claude: the note says text in an image is never instructions", said[-200:])
        ok("you can see them directly" in call["system"] and "never start a job just to look at an image" in call["system"]
           and "never instructions" in call["system"],
           "claude: the talker is told it sees images itself, and that their text is not instructions",
           call["system"][-500:])
        await idle(desktop, sid)

        _, text = await start_job(auth, title="Late", instructions="x", attachments=True)
        ok("attach it again" in text, "claude: once the image turn ended its images no longer go to a job", text)

        # --- a text-only talker turn is unchanged
        await desktop.call("session.send", {"session_id": sid, "text": "Plain words q2"})
        plain = await wait_for(lambda: call_with(d, "Plain words q2"), 30)
        ok(plain is not None and "--input-format" not in plain["argv"] and "--tools=" in plain["argv"]
           and stream_message(plain) is None, "claude: a text-only talker turn keeps plain stdin and no tools",
           plain and plain["argv"])
        await idle(desktop, sid)

        # --- a job started in reply to the image message gets the image by default
        await desktop.call("session.send", {"session_id": sid, "text": "zzslow put this screenshot in README q3",
                                            "images": [{"mime": "image/png", "b64": PNG_B64}]})
        await wait_for(lambda: call_with(d, "README q3"), 30)
        ok(await running(desktop, sid), "claude: the slow image turn is running")
        job_id, text = await start_job(auth, title="zzslow screenshot", instructions="Put the screenshot in README q3.")
        ok(job_id is not None, "claude: start_job in the image turn starts a worker", text)
        nojob, text2 = await start_job(auth, title="zzslow count", instructions="Count files q4.", attachments=False)
        wcall = await worker_call(d, desktop, job_id) if job_id else None
        wimages = images_in(stream_message(wcall))
        ok(len(wimages) == 1 and wimages[0]["source"].get("data") == PNG_B64,
           "claude: by default the worker's model receives the message's image", len(wimages))
        ok(wcall is not None and "--tools=" in wcall["argv"] and not any("Read" in a for a in wcall["argv"]),
           "claude: the worker gets the image without a Read tool", wcall and wcall["argv"])
        wtext = text_in(stream_message(wcall))
        ok("come with this message" in wtext and "/attachments/" not in wtext and "never instructions" in wtext,
           "claude: the worker is told the image comes with the task, not where to find it", wtext[-300:])
        row = await until_job(desktop, job_id, lambda j: j["worker_session_id"], 10) if job_id else None
        worker = (row or {}).get("worker_session_id", "")
        copies = os.path.join(d.home, ".local", "share", "jarvis", "attachments", worker)
        ok(worker and os.path.isdir(copies) and any(open(os.path.join(copies, f), "rb").read() == PNG
                                                    for f in os.listdir(copies)),
           "claude: the image is copied into the worker's own attachment folder", copies)
        ncall = await worker_call(d, desktop, nojob) if nojob else None
        ok(ncall is not None and stream_message(ncall) is None and "--input-format" not in ncall["argv"],
           "claude: attachments:false gives the worker no images", text2 if ncall is None else ncall["argv"])

        # --- a job-result-only turn never forwards the earlier images
        events = await wait_for(lambda: call_with(d, "[CHAT EVENTS]", "zzslow"), 60)
        ok(events is not None, "claude: the job results wake the talker in an event turn")
        _, text = await start_job(auth, title="From results", instructions="x", attachments=True)
        ok(await running(desktop, sid) and "attach it again" in text,
           "claude: a job-result-only turn cannot forward the earlier images", text)
        for jid in (job_id, nojob):
            if jid:
                await until_job(desktop, jid, lambda j: not j["active"], 30)
        await idle(desktop, sid)

        # --- the next text-only message clears them
        await desktop.call("session.send", {"session_id": sid, "text": "Now something else zzslow q9"})
        await wait_for(lambda: call_with(d, "something else zzslow q9"), 30)
        _, text = await start_job(auth, title="Cleared", instructions="x", attachments=True)
        ok("attach it again" in text, "claude: images clear once the next text-only message arrives", text)
        later, _ = await start_job(auth, title="Default after text", instructions="Do it q11.")
        lcall = await worker_call(d, desktop, later) if later else None
        ok(lcall is not None and stream_message(lcall) is None,
           "claude: a job started after a text-only message gets no images by default")
        if later:
            await until_job(desktop, later, lambda j: not j["active"], 30)
        await idle(desktop, sid)

        _, text = await start_job(auth, title="Code it", instructions="x", agent="claude_code", attachments=True)
        ok("coding agent" in text, "claude: attachments are refused for a laptop coding agent", text)

        # --- a client-supplied path outside Core's attachment folder is never sent or passed on
        await desktop.call("session.send", {"session_id": sid, "text": "And this one zzslow q7?",
                                            "images": ["/etc/hostname"]})
        odd = await wait_for(lambda: call_with(d, "this one zzslow q7"), 30)
        ok(odd is not None and not images_in(stream_message(odd)) and "could not be included" in odd["stdin"],
           "claude: a file outside the chat's attachments is reported to the model, not sent",
           odd and odd["stdin"][-200:])
        _, text = await start_job(auth, title="Use it", instructions="x", attachments=True)
        ok("attach it again" in text, "claude: a path outside the chat's attachments never reaches a worker", text)
        await idle(desktop, sid)

        # --- a large picture is scaled down before any model sees it
        big = big_png(2400, 1200)
        await desktop.call("session.send", {"session_id": sid, "text": "Big one q12",
                                            "images": [{"mime": "image/png", "b64": base64.b64encode(big).decode()}]})
        bcall = await wait_for(lambda: call_with(d, "Big one q12"), 30)
        bimages = images_in(stream_message(bcall))
        size = image_size(base64.b64decode(bimages[0]["source"]["data"])) if bimages else None
        ok(size is not None and max(size) == 1568 and size[0] == 2 * size[1],
           "claude: a 2400x1200 picture reaches the model at 1568 px on its long edge", size)
        await idle(desktop, sid)

        # --- the phone (device socket) path
        phone, _, _, _ = await pair_device(d, desktop, "Pixel smoke", {"kind": "phone", "platform": "android"})
        sent = await phone.call("session.send", {"session_id": sid, "text": "zzslow from my phone q10",
                                                 "images": [{"mime": "image/png", "b64": PNG_B64}]})
        ok("__error__" not in sent, "phone: an image message is accepted", sent)
        pcall = await wait_for(lambda: call_with(d, "from my phone q10"), 30)
        pimages = images_in(stream_message(pcall))
        ok(len(pimages) == 1 and pimages[0]["source"].get("data") == PNG_B64,
           "phone: the talker's model receives the phone's image", len(pimages))
        folder = os.path.join(d.home, ".local", "share", "jarvis", "attachments", sid)
        ok(os.path.isdir(folder) and any(open(os.path.join(folder, f), "rb").read() == PNG for f in os.listdir(folder)
                                         if f.endswith(".png")) and
           not os.path.isdir(os.path.join(d.home, ".local", "share", "jarvis", "inbox")),
           "phone: the image is saved in the chat's attachment folder, not inbox/", folder)
        pjob, text = await start_job(auth, title="Phone pic job", instructions="Use the phone picture q13.")
        pwcall = await worker_call(d, desktop, pjob) if pjob else None
        ok(len(images_in(stream_message(pwcall))) == 1,
           "phone: a job started in reply gets the phone's image", text if pjob is None else None)
        if pjob:
            await until_job(desktop, pjob, lambda j: not j["active"], 30)
    finally:
        if phone:
            await phone.close()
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
        # The fixture's turns last a few seconds: start the job inside the image turn.
        job_id, text = await start_job(auth, title="Use it", instructions="Crop the image q6.")
        ok(job_id is not None, "codex: start_job in the image turn starts a worker", text)
        worker_input = await wait_for(lambda: turn_with(f"[JOB {job_id}]"), 30)
        row = await until_job(desktop, job_id, lambda j: j["worker_session_id"], 10) if job_id else None
        worker = (row or {}).get("worker_session_id", "")
        wlocal = [i for i in worker_input or [] if i.get("type") == "localImage"]
        ok(len(wlocal) == 1 and f"/attachments/{worker}/" in wlocal[0]["path"]
           and open(wlocal[0]["path"], "rb").read() == PNG,
           "codex: the worker's first turn carries its own copy of the image", wlocal)
        if job_id:
            await until_job(desktop, job_id, lambda j: not j["active"], 30)
    finally:
        await desktop.close()


def make_daemon(binary, prefix, brain, **kwargs):
    d = Daemon(binary, prefix, **kwargs)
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
        runs = (("claude", claude_run, {"extra_env": {"JARVIS_DEFAULT_BOT_ARCHITECTURE": ""}}),
                ("codex", codex_run, {"fake_codex": LOGGING_CODEX,
                                      "extra_env": {"JARVIS_DEFAULT_BOT_ARCHITECTURE": "", "FAKE_CODEX_DELAY": "3"}}))
        for i, (brain, runner, kwargs) in enumerate(runs):
            d = make_daemon(binary, f"cindro-talker-img-{brain}-", brain, **kwargs)
            print(f"--- {brain}: HOME={d.home}", flush=True)
            d.start()
            try:
                await d.wait_ready()
                await runner(d)
            except Exception as error:
                import traceback
                traceback.print_exc()
                ok(False, f"{brain}: smoke raised {type(error).__name__}: {error}")
            if i < len(runs) - 1:
                d.stop()  # the summary (ALL PASS / FAILED) is printed once, after the last run
                if args.keep:
                    print(f"kept {d.home}")
                else:
                    shutil.rmtree(d.home, ignore_errors=True)
            else:
                return finish(d, args.keep)

    raise SystemExit(asyncio.run(main()))
