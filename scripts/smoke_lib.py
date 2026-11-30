"""Shared plumbing for the live jarvisd smokes (M1 E04/E05/E06/E43).

Each smoke starts its OWN jarvisd with an isolated HOME (never touches the real
~/.config/jarvis), every model provider down, and a scripted `codex` stand-in on
PATH. Import from a script in scripts/:

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from smoke_lib import ...

Deps: env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/<smoke>.py
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time

import websockets
from nacl.signing import SigningKey

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAILS: list[str] = []

# A codex stand-in that answers every `codex exec` turn at once with a scripted
# JSONL stream: thread.started, turn.started, one agent_message, turn.completed.
# The reply text includes a per-HOME counter so every turn is distinguishable.
FAKE_CODEX_ECHO = r"""#!/bin/sh
for a in "$@"; do
  if [ "$a" = "exec" ]; then
    n=$(cat "$HOME/.codex_turns" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$HOME/.codex_turns"
    sleep "${FAKE_CODEX_DELAY:-0.2}"
    echo '{"type":"thread.started","thread_id":"fake-thread-1"}'
    echo '{"type":"turn.started"}'
    echo "{\"type\":\"item.completed\",\"item\":{\"id\":\"m$n\",\"type\":\"agent_message\",\"text\":\"reply $n\"}}"
    echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
    exit 0
  fi
done
exit 0
"""


def ok(cond: bool, what: str, detail: object = "") -> bool:
    tag = "PASS" if cond else "FAIL"
    print(f"{tag}  {what}" + (f"  [{detail}]" if detail not in ("", None) else ""), flush=True)
    if not cond:
        FAILS.append(what)
    return cond


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def find_jarvisd(explicit: str | None) -> str | None:
    if explicit:
        return explicit if os.access(explicit, os.X_OK) else None
    for cand in ("build/daemon/jarvisd", "build/jarvisd", "/root/build-m1b/daemon/jarvisd",
                 "/root/build-m1b/jarvisd"):
        p = cand if os.path.isabs(cand) else os.path.join(REPO, cand)
        if os.access(p, os.X_OK):
            return p
    return None


class Daemon:
    def __init__(self, binary: str, prefix: str, fake_codex: str = FAKE_CODEX_ECHO,
                 extra_config: str = "", extra_env: dict | None = None):
        self.binary = binary
        self.home = tempfile.mkdtemp(prefix=prefix)
        os.makedirs(os.path.join(self.home, "bin"))
        self.cfg = os.path.join(self.home, ".config", "jarvis")
        os.makedirs(self.cfg)
        with open(os.path.join(self.home, "bin", "codex"), "w") as fh:
            fh.write(fake_codex)
        os.chmod(os.path.join(self.home, "bin", "codex"), 0o755)
        self.cport, self.dport = free_port(), free_port()
        with open(os.path.join(self.cfg, "config.toml"), "w") as fh:
            fh.write(f'default_brain = "codex"\ncontrol_port = {self.cport}\n'
                     f'device_port = {self.dport}\nlet_jarvis_use_computer = false\n'
                     'auto_update = false\n' + extra_config)
        self.extra_env = extra_env or {}
        self.proc: subprocess.Popen | None = None
        self.log = open(os.path.join(self.home, "jarvisd.log"), "ab")

    def env(self) -> dict:
        keep = {k: v for k, v in os.environ.items()
                if k in ("LANG", "LC_ALL", "TERM", "USER", "LOGNAME", "SHELL")}
        keep.update({
            "HOME": self.home,
            "PATH": os.path.join(self.home, "bin") + ":/usr/local/bin:/usr/bin:/bin",
            "QT_QPA_PLATFORM": "offscreen",
            "HTTPS_PROXY": "http://127.0.0.1:9", "HTTP_PROXY": "http://127.0.0.1:9",
            "https_proxy": "http://127.0.0.1:9", "http_proxy": "http://127.0.0.1:9",
            "NO_PROXY": "127.0.0.1,localhost",
        })
        keep.update(self.extra_env)
        return keep

    def start(self) -> None:
        self.proc = subprocess.Popen([self.binary], env=self.env(), stdout=self.log,
                                     stderr=subprocess.STDOUT, start_new_session=True)

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.send_signal(signal.SIGTERM)
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(5)

    def admin_token(self) -> str:
        p = os.path.join(self.cfg, "admin", "admin_token")
        return open(p if os.path.exists(p) else os.path.join(self.cfg, "control_token")).read().strip()

    def engine_token(self) -> str:
        return open(os.path.join(self.cfg, "control_token")).read().strip()

    async def wait_ready(self, timeout: float = 30.0) -> None:
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if self.proc and self.proc.poll() is not None:
                raise RuntimeError(f"jarvisd exited rc={self.proc.returncode}; see {self.home}/jarvisd.log")
            try:
                tok = self.admin_token()
                async with websockets.connect(self.control_url(tok)) as ws:
                    await ws.send(json.dumps({"v": 1, "id": 1, "method": "ping", "params": {}}))
                    await asyncio.wait_for(ws.recv(), 3)
                    return
            except Exception:
                await asyncio.sleep(0.3)
        raise RuntimeError("jarvisd did not come up")

    def control_url(self, token: str) -> str:
        return f"ws://127.0.0.1:{self.cport}/control/ws?token={token}"

    def device_url(self) -> str:
        return f"ws://127.0.0.1:{self.dport}/device/ws"


class Rpc:
    """Request client over one websocket that KEEPS events (in .events) instead of dropping them."""

    def __init__(self, ws):
        self.ws, self.mid = ws, 0
        self.events: list[dict] = []
        self._pending: dict[int, asyncio.Future] = {}
        self._reader = asyncio.create_task(self._read())

    async def _read(self):
        try:
            async for raw in self.ws:
                msg = json.loads(raw)
                if "event" in msg:
                    self.events.append(msg)
                elif "id" in msg and msg["id"] in self._pending:
                    self._pending.pop(msg["id"]).set_result(msg)
        except Exception:
            pass

    async def call(self, method: str, params: dict | None = None, timeout: float = 30.0) -> dict:
        self.mid += 1
        mid = self.mid
        fut = asyncio.get_running_loop().create_future()
        self._pending[mid] = fut
        await self.ws.send(json.dumps({"v": 1, "id": mid, "method": method, "params": params or {}}))
        msg = await asyncio.wait_for(fut, timeout)
        if msg.get("ok"):
            return msg.get("result", {})
        return {"__error__": msg.get("error", {})}

    def session_events(self, sid: str) -> list[dict]:
        return [e["data"] for e in self.events
                if e.get("event") == "session.event" and e.get("data", {}).get("session_id") == sid]

    async def close(self):
        self._reader.cancel()
        await self.ws.close()


async def wait_for(pred, timeout: float, step: float = 0.1):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        v = pred()
        if asyncio.iscoroutine(v):
            v = await v
        if v:
            return v
        await asyncio.sleep(step)
    return None


async def control(d: Daemon, token: str | None = None) -> Rpc:
    ws = await websockets.connect(d.control_url(token or d.admin_token()), max_size=None)
    return Rpc(ws)


async def pair_device(d: Daemon, ctl: Rpc, name: str, hello_extra: dict | None = None,
                      sk: SigningKey | None = None):
    """Pair (if sk is new) + authenticate an ed25519 device. Returns (Rpc, device_id, ack, sk)."""
    fresh = sk is None
    sk = sk or SigningKey.generate()
    pub = base64.b64encode(bytes(sk.verify_key)).decode()
    device_id = None
    if fresh:
        pair = await ctl.call("devices.pair_start")
        async with websockets.connect(d.device_url(), max_size=None) as dev:
            hello = {"hello": True, "device_pubkey": pub, "name": name, "pair_code": pair["code"]}
            hello.update(hello_extra or {})
            await dev.send(json.dumps(hello))
            ack = json.loads(await asyncio.wait_for(dev.recv(), 10))
        if not ack.get("paired"):
            raise RuntimeError(f"pairing failed: {ack}")
        device_id = ack.get("device_id")
    dev = await websockets.connect(d.device_url(), max_size=None)
    hello = {"hello": True, "device_pubkey": pub, "name": name}
    hello.update(hello_extra or {})
    await dev.send(json.dumps(hello))
    ch = json.loads(await asyncio.wait_for(dev.recv(), 10))
    sig = sk.sign(base64.b64decode(ch["challenge"])).signature
    await dev.send(json.dumps({"sig": base64.b64encode(sig).decode()}))
    authed = json.loads(await asyncio.wait_for(dev.recv(), 10))
    if not authed.get("authed"):
        raise RuntimeError(f"device not authed: {authed}")
    return Rpc(dev), device_id or authed.get("device_id"), authed, sk


def finish(d: Daemon | None, keep: bool) -> int:
    if d:
        d.stop()
        if not keep:
            import shutil
            shutil.rmtree(d.home, ignore_errors=True)
        else:
            print(f"kept {d.home}")
    print()
    if FAILS:
        print(f"FAILED ({len(FAILS)}):")
        for f in FAILS:
            print("  -", f)
        return 1
    print("ALL PASS")
    return 0


def run_main(coro_fn, prefix: str, description: str = "") -> None:
    import argparse
    ap = argparse.ArgumentParser(description=description)
    ap.add_argument("--jarvisd")
    ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        print("no jarvisd binary found; pass --jarvisd PATH", file=sys.stderr)
        sys.exit(2)

    async def main():
        d = Daemon(binary, prefix)
        print(f"isolated HOME={d.home}  jarvisd={binary}  control=:{d.cport} device=:{d.dport}\n")
        d.start()
        try:
            await d.wait_ready()
            await coro_fn(d)
        except Exception as exc:  # setup / protocol problem: still a failure
            import traceback
            traceback.print_exc()
            ok(False, f"smoke raised {type(exc).__name__}: {exc}")
        return finish(d, args.keep)

    sys.exit(asyncio.run(main()))
