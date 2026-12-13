#!/usr/bin/env python3
"""JARVIS_API_BASE_URL points ApiBrain sessions at a local mock model, over the real protocol.

The new app's live tests (app/docs/PLAN.md F07) drive real turns through a scripted
OpenAI-compatible model server on a random loopback port. This smoke checks, against a
real jarvisd:

  * with the hook on a loopback URL, an `api` session's turn reaches the mock at
    /v1/chat/completions and the mock's streamed reply is the session's final answer;
  * a URL that carries credentials is refused: the mock never sees a request, so the hook
    can't be used to send a provider key anywhere unexpected.

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/api_base_url_hook_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio
import json
import shutil
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from smoke_lib import Daemon, control, find_jarvisd, finish, free_port, ok, until

REPLY = "pong from the mock model"


class Mock:
    def __init__(self) -> None:
        self.requests: list[dict] = []
        mock = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                mock.requests.append({"path": self.path, "body": json.loads(body or b"{}")})
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                for part in (REPLY[:9], REPLY[9:]):
                    chunk = {"choices": [{"index": 0, "delta": {"content": part}, "finish_reason": None}]}
                    self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                done = {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
                self.wfile.write(f"data: {json.dumps(done)}\n\ndata: [DONE]\n\n".encode())

        self.port = free_port()
        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()


async def one_turn(daemon: Daemon) -> list[dict]:
    rpc = await control(daemon)
    try:
        created = await rpc.call("session.create", {"brain": "api", "model": "mock-model"})
        sid = created.get("session_id") or created.get("id")
        ok(bool(sid), "an api session was created", created)
        sent = await rpc.call("session.send", {"session_id": sid, "text": "ping"})
        ok("__error__" not in sent, "session.send was accepted", sent)
        hist = await until(lambda: rpc.call("session.history", {"session_id": sid}),
                           lambda h: any(e["ev"]["kind"] in ("final", "error") for e in h["events"]), 40)
        return hist["events"]
    finally:
        await rpc.close()


async def run(binary: str, keep: bool) -> int:
    mock = Mock()
    good = Daemon(binary, "cindro-apihook-", extra_env={"JARVIS_API_BASE_URL": f"http://127.0.0.1:{mock.port}/v1/"})
    good.start()
    try:
        await good.wait_ready()
        events = await one_turn(good)
        paths = [r["path"] for r in mock.requests]
        ok("/v1/chat/completions" in paths, "the turn reached the mock model", paths)
        finals = [e["ev"].get("text", "") for e in events if e["ev"]["kind"] in ("final", "message")]
        ok(any(REPLY in t for t in finals), "the mock's streamed reply is the answer",
           [(e["ev"]["kind"], e["ev"].get("text", "")[:80]) for e in events])
    finally:
        good.stop()
        if not keep:
            shutil.rmtree(good.home, ignore_errors=True)

    seen = len(mock.requests)
    bad = Daemon(binary, "cindro-apihook-bad-",
                 extra_env={"JARVIS_API_BASE_URL": f"http://user:pw@127.0.0.1:{mock.port}/v1"})
    bad.start()
    try:
        await bad.wait_ready()
        await one_turn(bad)
        ok(len(mock.requests) == seen, "a URL with credentials is refused (the mock saw nothing)",
           mock.requests[seen:])
    finally:
        mock.close()
    return finish(bad, keep)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")
    raise SystemExit(asyncio.run(run(binary, args.keep)))
