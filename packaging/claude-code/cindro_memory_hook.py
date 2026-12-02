#!/usr/bin/env python3
"""Cindro memory for Claude Code / Codex sessions (E16.18 / E16.19).

Stdlib only (no venv): talks to jarvisd's control WebSocket (Contract A).

  session-start   Claude Code SessionStart hook: reads the hook JSON on stdin,
                  finds the project (git top-level folder name, or $CINDRO_PROJECT)
                  and prints the project's memory as additionalContext — project
                  notes and engineering findings only, never private memories.
  instructions    Write/refresh the generated section in CLAUDE.md / AGENTS.md:
                    cindro_memory_hook.py instructions --file CLAUDE.md [--project X]
                  Only the block between <!-- cindro:memory:begin --> and
                  <!-- cindro:memory:end --> is replaced; the rest is untouched.
  capture         Hand Cindro something learned:
                    cindro_memory_hook.py capture "root cause: ..." [--verified] [--project X]

Connection (first match wins):
  $CINDRO_CONTROL_WS                 full ws:// or wss:// URL (token appended)
  $JARVIS_CONTROL_HOST / port from ~/.config/jarvis/config.toml [ports] control
  token: $JARVIS_CONTROL_TOKEN, else ~/.config/jarvis/control_token
         (the restricted engine token: it can read project memory and capture,
          nothing that changes authority)

Install (Claude Code ~/.claude/settings.json or .claude/settings.json):

  {"hooks": {"SessionStart": [{"hooks": [{"type": "command",
     "command": "python3 /path/to/cindro_memory_hook.py session-start"}]}]}}

A hook never blocks the session: on any error it prints nothing and exits 0.
"""

from __future__ import annotations

import base64
import json
import os
import re
import socket
import ssl
import struct
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

BEGIN = "<!-- cindro:memory:begin"
END = "<!-- cindro:memory:end -->"


def _config_dir() -> Path:
    return Path(os.environ.get("JARVIS_CONFIG_DIR") or Path.home() / ".config" / "jarvis")


def _token() -> str:
    t = os.environ.get("JARVIS_CONTROL_TOKEN", "").strip()
    if t:
        return t
    for p in (_config_dir() / "control_token",):
        try:
            return p.read_text().strip()
        except OSError:
            pass
    return ""


def _port() -> int:
    try:
        section = ""
        for raw in (_config_dir() / "config.toml").read_text().splitlines():
            line = raw.strip()
            if line.startswith("[") and line.endswith("]"):
                section = line[1:-1].strip()
            elif line.startswith("control_port") or (section == "ports" and line.startswith("control")):
                return int(line.partition("=")[2].strip())
    except (OSError, ValueError):
        pass
    return 8795


def control_url() -> str:
    base = os.environ.get("CINDRO_CONTROL_WS") or \
        f"ws://{os.environ.get('JARVIS_CONTROL_HOST', '127.0.0.1')}:{_port()}/control/ws"
    tok = _token()
    if tok and "token=" not in base:
        base += ("&" if "?" in base else "?") + "token=" + tok
    return base


class WS:
    """A minimal RFC 6455 client: text frames, client masking, no extensions."""

    def __init__(self, url: str, timeout: float = 8.0):
        u = urlparse(url)
        port = u.port or (443 if u.scheme == "wss" else 80)
        sock = socket.create_connection((u.hostname, port), timeout=timeout)
        if u.scheme == "wss":
            sock = ssl.create_default_context().wrap_socket(sock, server_hostname=u.hostname)
        self.sock = sock
        key = base64.b64encode(os.urandom(16)).decode()
        path = (u.path or "/") + (("?" + u.query) if u.query else "")
        self.sock.sendall((f"GET {path} HTTP/1.1\r\nHost: {u.hostname}:{port}\r\nUpgrade: websocket\r\n"
                           f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("closed during handshake")
            head += chunk
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise ConnectionError(head.split(b"\r\n", 1)[0].decode(errors="replace"))
        self.buf = head.split(b"\r\n\r\n", 1)[1]

    def _read(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, text: str) -> None:
        data = text.encode()
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            hdr += bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        self.sock.sendall(bytes(hdr) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv(self) -> str:
        msg = b""
        while True:
            b1, b2 = self._read(2)
            op, n = b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            mask = self._read(4) if b2 & 0x80 else b""
            payload = self._read(n)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if op == 0x8:
                raise ConnectionError("closed by server")
            if op == 0x9:  # ping -> pong
                continue
            if op in (0x1, 0x0, 0x2):
                msg += payload
                if b1 & 0x80:
                    return msg.decode(errors="replace")

    def call(self, method: str, params: dict, rid: int = 1) -> dict:
        self.send(json.dumps({"v": 1, "id": rid, "method": method, "params": params}))
        while True:
            m = json.loads(self.recv())
            if m.get("id") == rid and "ok" in m:
                if not m["ok"]:
                    raise RuntimeError((m.get("error") or {}).get("message", "error"))
                return m.get("result") or {}


def project_for(cwd: str) -> str:
    if os.environ.get("CINDRO_PROJECT"):
        return os.environ["CINDRO_PROJECT"]
    try:
        top = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"], capture_output=True,
                             text=True, timeout=3).stdout.strip()
        if top:
            return os.path.basename(top)
    except (OSError, subprocess.SubprocessError):
        pass
    return os.path.basename(os.path.abspath(cwd))


def replace_block(text: str, block: str) -> str:
    """Swap the generated block in place (or append it); idempotent."""
    pat = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END) + r"\n?", re.S)
    if pat.search(text):
        return pat.sub(lambda _: block if block.endswith("\n") else block + "\n", text, count=1)
    sep = "" if not text or text.endswith("\n\n") else ("\n" if text.endswith("\n") else "\n\n")
    return text + sep + block


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    cmd, rest = argv[0], argv[1:]

    def opt(name: str, default: str = "") -> str:
        return rest[rest.index(name) + 1] if name in rest and rest.index(name) + 1 < len(rest) else default

    if cmd == "session-start":
        try:
            hook = json.loads(sys.stdin.read() or "{}")
        except ValueError:
            hook = {}
        try:
            project = project_for(hook.get("cwd") or os.getcwd())
            res = WS(control_url()).call("memory.session_context", {"project": project})
            md = res.get("markdown", "")
            if res.get("items", 0) > 0 and md:
                print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": md}}))
        except Exception:  # noqa: BLE001 — a hook never blocks the session
            pass
        return 0
    if cmd == "instructions":
        path = Path(opt("--file", "CLAUDE.md"))
        project = opt("--project") or project_for(str(path.resolve().parent))
        res = WS(control_url()).call("memory.project_instructions", {"project": project})
        old = path.read_text() if path.exists() else ""
        new = replace_block(old, res.get("markdown", ""))
        if new != old:
            path.write_text(new)
        print(f"{path}: {res.get('items', 0)} item(s) from project '{project}'")
        return 0
    if cmd == "capture":
        text = " ".join(a for a in rest if not a.startswith("--") and a not in (opt("--project"), opt("--source")))
        project = opt("--project") or project_for(os.getcwd())
        res = WS(control_url()).call("memory.capture", {
            "text": text, "project": project, "verified": "--verified" in rest,
            "source": opt("--source", "claude_code")})
        print(json.dumps(res))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
