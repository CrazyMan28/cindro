#!/usr/bin/env python3
"""Live smoke: a refused control socket is really closed.

ControlServer::onNewConnection refuses a wrong key (or a wrong path) with close
1008 "unauthorized". Before this fix it then only called deleteLater(): the TCP
connection stayed up until jarvisd exited, so a browser-style client (Node's
undici, Chromium) sat in CLOSING forever and never learnt it was refused.

Checks, against a disposable jarvisd with an isolated HOME:
  1. a wrong key still gets the 1008 "unauthorized" close frame first;
  2. the TCP connection then ends within 2 s when the client answers the close
     (what a browser does);
  3. ... and also when the client never answers it;
  4. a wrong path is treated the same;
  5. the admin key still connects and answers ping.

Stdlib only (a raw WebSocket client), so it needs no venv:
  python3 scripts/control_refused_socket_drop.py --spawn build/daemon/jarvisd
Exit 0 = all checks passed.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

DEADLINE_S = 2.0
RESULTS: list[bool] = []


def check(ok: bool, what: str, evidence: object = "") -> None:
    RESULTS.append(bool(ok))
    print(f"{'PASS' if ok else 'FAIL'}  {what}" + (f"\n      {evidence}" if evidence != "" else ""))


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def spawn(jarvisd: str) -> tuple[subprocess.Popen, int, Path]:
    home = Path(tempfile.mkdtemp(prefix="refused-drop-"))
    cfg = home / ".config" / "jarvis"
    cfg.mkdir(parents=True)
    (home / "run").mkdir(mode=0o700)
    port, dport = free_port(), free_port()
    (cfg / "config.toml").write_text(
        f"let_jarvis_use_computer = false\n[ports]\ncontrol = {port}\ndevice = {dport}\n")
    env = {k: v for k, v in os.environ.items()
           if not k.startswith("JARVIS_") and k not in ("XDG_CONFIG_HOME", "XDG_DATA_HOME", "PYTHONPATH")}
    env.update(HOME=str(home), QT_QPA_PLATFORM="offscreen", XDG_RUNTIME_DIR=str(home / "run"))
    log = open(home / "jarvisd.log", "w")
    proc = subprocess.Popen([jarvisd], env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)
    token = cfg / "admin" / "admin_token"
    for _ in range(900):
        if token.exists():
            try:
                socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
                break
            except OSError:
                pass
        time.sleep(0.05)
    return proc, port, home


def upgrade(port: int, path: str) -> socket.socket:
    """Opens a raw WebSocket; returns the socket after the 101 response."""
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    key = base64.b64encode(os.urandom(16)).decode()
    s.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
    head = b""
    while b"\r\n\r\n" not in head:
        chunk = s.recv(1)
        if not chunk:
            raise ConnectionError("closed during the upgrade")
        head += chunk
    if b" 101 " not in head.split(b"\r\n", 1)[0]:
        raise ConnectionError(head.decode(errors="replace"))
    return s


def read_frame(s: socket.socket) -> tuple[int, bytes]:
    def exact(n: int) -> bytes:
        buf = b""
        while len(buf) < n:
            chunk = s.recv(n - len(buf))
            if not chunk:
                raise ConnectionError("closed mid-frame")
            buf += chunk
        return buf
    b0, b1 = exact(2)
    n = b1 & 0x7F
    if n == 126:
        n = struct.unpack(">H", exact(2))[0]
    elif n == 127:
        n = struct.unpack(">Q", exact(8))[0]
    mask = exact(4) if b1 & 0x80 else b""
    data = exact(n)
    if mask:
        data = bytes(c ^ mask[i % 4] for i, c in enumerate(data))
    return b0 & 0x0F, data


def send_frame(s: socket.socket, opcode: int, payload: bytes) -> None:
    mask = os.urandom(4)
    masked = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([0x80 | n])
    else:
        head += bytes([0x80 | 126]) + struct.pack(">H", n)
    s.sendall(head + mask + masked)


def tcp_ends_within(s: socket.socket, secs: float) -> tuple[bool, float]:
    """Reads until EOF; True when the peer ended the connection in time."""
    start = time.monotonic()
    s.settimeout(0.1)
    while time.monotonic() - start < secs:
        try:
            if not s.recv(4096):
                return True, time.monotonic() - start
        except socket.timeout:
            continue
        except OSError:
            return True, time.monotonic() - start
    return False, time.monotonic() - start


def refused(port: int, path: str, answer_close: bool, label: str) -> None:
    s = upgrade(port, path)
    try:
        op, data = read_frame(s)
        code = struct.unpack(">H", data[:2])[0] if len(data) >= 2 else None
        check(op == 8 and code == 1008 and data[2:] == b"unauthorized",
              f"{label}: close 1008 \"unauthorized\" arrives first", f"opcode={op} code={code} reason={data[2:]!r}")
        if answer_close:
            send_frame(s, 8, data[:2])
        ended, took = tcp_ends_within(s, DEADLINE_S)
        how = "after the client answers the close" if answer_close else "though the client never answers"
        check(ended, f"{label}: the TCP connection ends within {DEADLINE_S:.0f} s {how}", f"{took:.2f} s")
    finally:
        s.close()


def admin_ping(port: int, token: str) -> None:
    s = upgrade(port, f"/control/ws?token={token}")
    try:
        send_frame(s, 1, json.dumps({"v": 1, "id": 1, "method": "ping", "params": {}}).encode())
        s.settimeout(10)
        while True:
            op, data = read_frame(s)
            if op != 1:
                continue
            msg = json.loads(data)
            if msg.get("id") == 1:
                check(msg.get("ok") is True, "the admin key still connects and answers ping", msg)
                return
    finally:
        s.close()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--spawn", metavar="JARVISD", required=True, help="a built jarvisd to start in a throwaway HOME")
    args = ap.parse_args()
    proc, port, home = spawn(args.spawn)
    try:
        token = (home / ".config/jarvis/admin/admin_token").read_text().strip()
        refused(port, "/control/ws?token=wrong", True, "wrong key")
        refused(port, "/control/ws?token=wrong", False, "wrong key")
        refused(port, f"/elsewhere?token={token}", True, "wrong path")
        admin_ping(port, token)
    finally:
        os.killpg(proc.pid, signal.SIGTERM)
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
        shutil.rmtree(home, ignore_errors=True)
    failed = RESULTS.count(False)
    print(f"\n{len(RESULTS) - failed}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
