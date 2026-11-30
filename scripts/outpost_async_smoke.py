#!/usr/bin/env python3
"""E43.04 live smoke: a slow Outpost call no longer stalls other clients.

A fake outpost-mcp (slow /api/exec: 4 s) sits behind a REAL jarvisd. While one client
waits for outpost.exec:
  * ping and outpost.list from OTHER clients answer at once (< 0.5 s)
  * two slow execs run CONCURRENTLY (~4 s total, not ~8 s: no nested-wait stacking)
  * each answer lands on the right socket with the right request id
  * an unreachable outpost-mcp gives outpost_unreachable, not a hang

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/outpost_async_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, free_port, ok  # noqa: E402

SLOW = 4.0


class FakeOutpost(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, obj):
        data = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/api/machines":
            self._send({"machines": [{"id": "m1", "name": "victus", "status": "online"}]})
        else:
            self._send({})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path == "/api/exec":
            time.sleep(SLOW)
            self._send({"ok": True, "exit_code": 0, "output": "done:" + body.get("cmd", ""), "error": ""})
        else:
            self._send({"ok": True})


async def smoke(d: Daemon, port: int):
    a = await control(d)
    b = await control(d)
    t0 = time.monotonic()
    slow1 = asyncio.create_task(a.call("outpost.exec", {"machine": "victus", "cmd": "one"}, timeout=30))
    slow2 = asyncio.create_task(b.call("outpost.exec", {"machine": "victus", "cmd": "two"}, timeout=30))
    await asyncio.sleep(0.3)
    c = await control(d)
    tp = time.monotonic()
    pong = await c.call("ping", timeout=5)
    dt_ping = time.monotonic() - tp
    tl = time.monotonic()
    lst = await c.call("outpost.list", timeout=5)
    dt_list = time.monotonic() - tl
    ok(pong.get("pong") is True and dt_ping < 0.5, "other clients answered at once during a slow exec",
       f"ping {dt_ping*1000:.0f} ms")
    ok(lst.get("machines", [{}])[0].get("name") == "victus" and dt_list < 0.5,
       "outpost.list answered during a slow exec", f"{dt_list*1000:.0f} ms")
    r1, r2 = await slow1, await slow2
    total = time.monotonic() - t0
    ok(r1.get("output") == "done:one" and r2.get("output") == "done:two",
       "each slow answer reached the right client", (r1.get("output"), r2.get("output")))
    ok(total < SLOW * 1.6, "two slow execs ran concurrently (no stacked nested waits)", f"{total:.1f}s")
    ov = await c.call("devices.overview")
    ok(ov.get("machines", [{}])[0].get("id") == "m1", "outpost.list refreshed the overview's machine cache")


def main():
    binary = find_jarvisd(None)
    port = free_port()
    srv = ThreadingHTTPServer(("127.0.0.1", port), FakeOutpost)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    async def run():
        d = Daemon(binary, "outpost-async-", extra_env={"OUTPOST_MCP_PORT": str(port)})
        d.start()
        try:
            await d.wait_ready()
            await smoke(d, port)
            # outpost-mcp down: a clean error, not a hang
            srv.shutdown()
            srv.server_close()
            c = await control(d)
            t = time.monotonic()
            r = await c.call("outpost.list", timeout=40)
            ok(r.get("__error__", {}).get("code") == "outpost_unreachable",
               "outpost-mcp down -> outpost_unreachable", f"{time.monotonic() - t:.1f}s")
        except Exception as exc:
            import traceback; traceback.print_exc()
            ok(False, f"raised {exc!r}")
        return finish(d, False)
    sys.exit(asyncio.run(run()))


if __name__ == "__main__":
    main()
