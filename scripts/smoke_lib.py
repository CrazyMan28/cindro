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
import shlex
import socket
import subprocess
import sys
import tempfile
import time

import websockets
from nacl.signing import SigningKey

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAILS: list[str] = []

# Keep the legacy exec fixture for parser-specific and released-version smokes.
# The normal fixture below also speaks the current conversation-only app-server
# protocol; both use the per-HOME counter so distinct turns remain observable.
FAKE_CODEX_LEGACY_ECHO = r"""#!/bin/sh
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


FAKE_CODEX_APP_SERVER = r'''import fcntl
import json
import os
from pathlib import Path
import sys
import threading

output_lock = threading.Lock()
state_lock = threading.Lock()
active = None
thread_id = "fake-thread-1"

def emit(**message):
    with output_lock:
        print(json.dumps(dict(jsonrpc="2.0", **message)), flush=True)

def next_turn():
    # Multiple sandboxed provider processes can share the disposable HOME.
    with (Path(os.environ["HOME"]) / ".codex_turns").open("a+") as counter:
        fcntl.flock(counter, fcntl.LOCK_EX)
        counter.seek(0)
        number = int(counter.read().strip() or "0") + 1
        counter.seek(0)
        counter.truncate()
        counter.write(str(number) + "\n")
        counter.flush()
        return number

def complete(turn, number, stopped):
    global active
    if stopped.wait(float(os.environ.get("FAKE_CODEX_DELAY", "0.2"))):
        return
    with state_lock:
        if active != (turn, stopped) or stopped.is_set():
            return
        text = f"reply {number}"
        identity = {"threadId": thread_id, "turnId": turn}
        emit(method="item/agentMessage/delta", params={**identity, "delta": text[:3]})
        emit(method="item/agentMessage/delta", params={**identity, "delta": text[3:]})
        emit(method="item/completed", params={**identity, "item": {
            "id": f"m{number}", "type": "agentMessage", "text": text}})
        usage = {"inputTokens": 1, "outputTokens": 1, "cachedInputTokens": 0,
                 "reasoningOutputTokens": 0, "totalTokens": 2}
        emit(method="thread/tokenUsage/updated", params={**identity,
            "tokenUsage": {"last": usage, "total": usage}})
        emit(method="turn/completed", params={"threadId": thread_id,
            "turn": {"id": turn, "status": "completed"}})
        active = None

for line in sys.stdin:
    request = json.loads(line)
    method = request.get("method")
    rid = request.get("id")
    params = request.get("params") or {}
    if rid is None:
        continue
    if method == "initialize":
        emit(id=rid, result={"userAgent": "cindro-smoke-fixture"})
    elif method == "account/read":
        emit(id=rid, result={"account": {"type": "apiKey"}})
    elif method == "model/list":
        emit(id=rid, result={"data": [{"model": model, "displayName": model,
            "supportedReasoningEfforts": [{"reasoningEffort": effort}
                for effort in ("low", "medium", "high", "xhigh")]}
            for model in ("gpt-5.5", "gpt-5.4")]})
    elif method in ("thread/start", "thread/resume"):
        thread_id = params.get("threadId") or "fake-thread-1"
        emit(id=rid, result={"thread": {"id": thread_id}})
    elif method == "turn/start":
        with state_lock:
            if active:
                emit(id=rid, error={"code": -32000, "message": "A fixture turn is already active"})
                continue
            number = next_turn()
            turn = f"turn-{number}"
            stopped = threading.Event()
            active = (turn, stopped)
            emit(id=rid, result={"turn": {"id": turn, "status": "inProgress"}})
            emit(method="turn/started", params={"threadId": thread_id, "turn": {"id": turn}})
        threading.Thread(target=complete, args=(turn, number, stopped), daemon=True).start()
    elif method == "turn/interrupt":
        with state_lock:
            emit(id=rid, result={})
            if active and params.get("turnId") == active[0]:
                turn, stopped = active
                active = None
                stopped.set()
                emit(method="turn/completed", params={"threadId": thread_id,
                    "turn": {"id": turn, "status": "interrupted"}})
    else:
        # Includes config/mcpServer/reload and account metadata queries.
        emit(id=rid, result={})
'''

# Preserve the exec branch's literal replacement hooks used by CLI spies. The
# explicit LEGACY constant lets older-version fixtures supply their own server
# without accidentally taking this app-server branch first.
FAKE_CODEX_ECHO = FAKE_CODEX_LEGACY_ECHO.rsplit("exit 0", 1)[0] + (
    'case " $* " in *" app-server "*) exec python3 -u -c '
    + shlex.quote(FAKE_CODEX_APP_SERVER) + ';; esac\nexit 0\n'
)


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
                 extra_config: str = "", extra_env: dict | None = None,
                 home_parent: str | os.PathLike | None = None):
        self.binary = binary
        self.home = tempfile.mkdtemp(prefix=prefix, dir=home_parent)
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
            # Bots default to the talker architecture; most smokes test the
            # classic single-agent path. Talker smokes override this.
            "JARVIS_DEFAULT_BOT_ARCHITECTURE": "classic",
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


class LiveDaemon:
    """E16.25: the same interface as Daemon, pointed at an ALREADY RUNNING jarvisd
    (e.g. the real cindro-core over the tailnet). It writes test data there and
    runs real (tiny) model turns. A restart only happens with --restart-cmd
    (e.g. "ssh core systemctl --user restart jarvisd"); without one,
    can_restart is False and restart checks report SKIP."""

    def __init__(self, control_ws: str, device_ws: str, admin: str, engine: str, restart_cmd: str = ""):
        self.control_base, self.device_base = control_ws.rstrip("/"), device_ws.rstrip("/")
        self._admin, self._engine, self.restart_cmd = admin, engine, restart_cmd
        self.can_restart = bool(restart_cmd)
        self.home = tempfile.mkdtemp(prefix="live-smoke-")
        self.proc = None

    def start(self) -> None:
        if self.restart_cmd:
            subprocess.run(self.restart_cmd, shell=True, check=False, timeout=120)

    def stop(self) -> None:
        pass  # start() does the whole restart

    def admin_token(self) -> str:
        return self._admin

    def engine_token(self) -> str:
        return self._engine

    async def wait_ready(self, timeout: float = 60.0) -> None:
        end = time.monotonic() + timeout
        await asyncio.sleep(1.0 if self.restart_cmd else 0)
        while time.monotonic() < end:
            try:
                async with websockets.connect(self.control_url(self._admin)) as ws:
                    await ws.send(json.dumps({"v": 1, "id": 1, "method": "ping", "params": {}}))
                    await asyncio.wait_for(ws.recv(), 5)
                    return
            except Exception:
                await asyncio.sleep(0.5)
        raise RuntimeError("live jarvisd not reachable")

    def control_url(self, token: str) -> str:
        return f"{self.control_base}/control/ws?token={token}"

    def device_url(self) -> str:
        return f"{self.device_base}/device/ws"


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


async def until(call, predicate, timeout: float = 30.0, step: float = 0.2):
    """Poll an async call until predicate(result) holds; return the last result."""
    deadline = time.monotonic() + timeout
    result = None
    while time.monotonic() < deadline:
        result = await call()
        if predicate(result):
            return result
        await asyncio.sleep(step)
    return result


# face_state values (session.list) while a session's turn, tool or worker runs.
BUSY_FACES = frozenset({"thinking", "talking", "working", "using_tool"})


async def idle(rpc: "Rpc", sid: str, timeout: float = 40.0) -> str | None:
    """Wait until a session's turn is over: its session.list row's face_state
    is no longer busy. Fails the smoke when session.list errors, the session is
    not listed, or it never goes idle (there is no session.get RPC)."""
    async def face():
        listed = await rpc.call("session.list")
        if "__error__" in listed:
            return ("error", listed["__error__"])
        return next((r.get("face_state") for r in listed.get("sessions", []) if r.get("id") == sid), None)

    final = await until(face, lambda f: isinstance(f, str) and f not in BUSY_FACES, timeout)
    ok(isinstance(final, str) and final not in BUSY_FACES, f"session {sid[:14]} goes idle", final)
    return final if isinstance(final, str) else None


async def control(d: Daemon, token: str | None = None) -> Rpc:
    ws = await websockets.connect(d.control_url(token or d.admin_token()), max_size=None)
    return Rpc(ws)


async def pair_device(d: Daemon, ctl: Rpc, name: str, hello_extra: dict | None = None,
                      sk: SigningKey | None = None, role: str = "phone"):
    """Pair (if sk is new) + authenticate an ed25519 device. Returns (Rpc, device_id, ack, sk)."""
    fresh = sk is None
    sk = sk or SigningKey.generate()
    pub = base64.b64encode(bytes(sk.verify_key)).decode()
    device_id = None
    if fresh:
        pair = await ctl.call("devices.pair_start", {"role": role})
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
    ap.add_argument("--live", help="control base of a RUNNING jarvisd, e.g. ws://cindro-core:8795 (writes test data there)")
    ap.add_argument("--live-device", help="device base, e.g. ws://cindro-core:8796")
    ap.add_argument("--admin-token", default=os.environ.get("CINDRO_ADMIN_TOKEN", ""))
    ap.add_argument("--engine-token", default=os.environ.get("CINDRO_ENGINE_TOKEN", ""))
    ap.add_argument("--restart-cmd", default="", help="command that restarts the live jarvisd")
    args = ap.parse_args()
    if args.live:
        async def live_main():
            d = LiveDaemon(args.live, args.live_device or args.live.rsplit(":", 1)[0] + ":8796",
                           args.admin_token, args.engine_token, args.restart_cmd)
            print(f"LIVE {args.live}  restart={'yes' if d.can_restart else 'no (restart checks SKIP)'}\n")
            try:
                await d.wait_ready()
                await coro_fn(d)
            except Exception as exc:
                import traceback
                traceback.print_exc()
                ok(False, f"smoke raised {type(exc).__name__}: {exc}")
            return finish(None, True)
        sys.exit(asyncio.run(live_main()))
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


# --- E10: approvals are proofs ----------------------------------------------------------
# Live smokes approve the way the phone does: an EC P-256 key pair per slot (the
# Android Keystore "bio" + "cred" keys) signing "cindro-approval-v1\n"+JCS{...}.
# Needs `cryptography` (uv run --with cryptography). The JCS canonicalizer is the
# engine's own (computer-use/computer_use_mcp/action_canon.py).

RECOVERY_PIN = "482913"


def _jcs(obj) -> bytes:
    import importlib.util
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "computer-use",
                     "computer_use_mcp", "action_canon.py")
    spec = importlib.util.spec_from_file_location("_action_canon", p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.canonicalize(obj).encode() if isinstance(mod.canonicalize(obj), str) else mod.canonicalize(obj)


def approval_message(ch: dict, scope: str, method: str, device_id: str) -> bytes:
    body = {"approval_id": ch["approval_id"], "nonce": ch["nonce"], "action_hash": ch["action_hash"],
            "policy_rev": ch["policy_rev"], "expires_at": ch["expires_at"], "scope": scope,
            "method": method, "device_id": device_id, "daemon_fp": ch["daemon_fp"]}
    return b"cindro-approval-v1\n" + _jcs(body)


class ApprovalPhone:
    """A paired phone with enrolled P-256 approval keys (bio + cred)."""

    def __init__(self, rpc, device_id, sk):
        from cryptography.hazmat.primitives.asymmetric import ec
        self.rpc, self.device_id, self.sk = rpc, device_id, sk
        self.keys = {"bio": ec.generate_private_key(ec.SECP256R1()),
                     "cred": ec.generate_private_key(ec.SECP256R1())}

    @staticmethod
    def spki(key) -> str:
        from cryptography.hazmat.primitives import serialization
        return base64.b64encode(key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()

    def sign(self, slot: str, msg: bytes) -> str:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec
        return base64.b64encode(self.keys[slot].sign(msg, ec.ECDSA(hashes.SHA256()))).decode()

    async def enrol(self, extra: dict | None = None) -> dict:
        ch = await self.rpc.call("device.approval_key.challenge", {})
        msg = lambda slot: f"cindro-approval-key-v1\n{ch['nonce']}\n{self.device_id}\n{slot}".encode()  # noqa: E731
        params = {s: {"spki": self.spki(self.keys[s]), "sig": self.sign(s, msg(s))} for s in ("bio", "cred")}
        params.update(extra or {})
        return await self.rpc.call("device.approval_key.register", params)

    async def challenge(self, approval_id: str) -> dict | None:
        pend = await self.rpc.call("approval.pending", {})
        for a in pend.get("approvals", []):
            if a.get("approval_id") == approval_id:
                return a.get("challenge")
        return None

    def proof(self, ch: dict, scope: str = "once", slot: str = "bio", device_id: str | None = None) -> dict:
        method = {"bio": "biometric", "cred": "device_pin"}[slot]
        sig = self.sign(slot, approval_message(ch, scope, method, device_id or self.device_id))
        return {"key": slot, "scope": scope, "sig": sig}

    async def approve(self, approval_id: str, scope: str = "once", slot: str = "bio",
                      session_id: str = "", decision: str = "allow") -> dict:
        ch = await self.challenge(approval_id)
        if not ch:
            return {"__error__": {"code": "no_challenge", "message": approval_id}}
        return await self.rpc.call("approval.respond", {
            "session_id": session_id, "approval_id": approval_id, "decision": decision,
            "proof": self.proof(ch, scope, slot)})


async def approval_phone(d: "Daemon", ctl: "Rpc", name: str = "smoke-phone") -> ApprovalPhone:
    rpc, device_id, _, sk = await pair_device(d, ctl, name, {"kind": "phone", "platform": "android"})
    phone = ApprovalPhone(rpc, device_id, sk)
    r = await phone.enrol()
    if not r.get("ok"):
        raise RuntimeError(f"approval-key enrolment failed: {r}")
    return phone


async def admin_allow(ctl: "Rpc", params: dict) -> dict:
    """Allow from the admin app with the recovery PIN (no phone has approval keys).
    Sets the PIN on first use."""
    st = await ctl.call("recovery_pin.status", {})
    if not st.get("set"):
        await ctl.call("recovery_pin.set", {"pin": RECOVERY_PIN})
    p = dict(params)
    p.setdefault("decision", "allow")
    p["recovery_pin"] = RECOVERY_PIN
    return await ctl.call("approval.respond", p)
