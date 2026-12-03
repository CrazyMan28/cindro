#!/usr/bin/env python3
"""cindro-pair: the installer's last step (E03.08).

Asks the local cindro-core jarvisd (Contract A control socket, with the ADMIN token
<config>/admin/admin_token: pairing is admin-only since E44) for

  * a laptop Outpost pairing one-liner  (outpost.pair_start -> install_cmd_linux / _windows)
  * a phone pairing code + QR           (devices.pair_start -> code, payload)

and prints them. The QR is drawn in the terminal with `qrencode -t ANSIUTF8`
when it is installed (the installer installs it); otherwise the payload is
printed so any QR tool can render it. Codes are single-use and expire after a
few minutes; nothing is stored, so running this again just mints fresh ones.

Stdlib only (the server has no websockets package outside the app bundle), so
this file carries a minimal RFC 6455 client: text frames, masking, ping/pong.

    cindro-pair [--config-dir DIR] [--url ws://127.0.0.1:8795/control/ws] [--json] [--wait SECONDS]
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import time
import urllib.parse
from typing import Optional


class WsError(RuntimeError):
    pass


class MiniWs:
    """Just enough of a WebSocket client for Contract A request/response."""

    def __init__(self, url: str, timeout: float = 15.0):
        u = urllib.parse.urlsplit(url)
        if u.scheme != "ws":
            raise WsError(f"only ws:// is supported here (got {u.scheme}://)")
        self.sock = socket.create_connection((u.hostname, u.port or 80), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        path = (u.path or "/") + (f"?{u.query}" if u.query else "")
        req = (f"GET {path} HTTP/1.1\r\nHost: {u.hostname}:{u.port or 80}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(req.encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise WsError("connection closed during the handshake")
            head += chunk
        status = head.split(b"\r\n", 1)[0].decode(errors="replace")
        if " 101 " not in status:
            raise WsError(f"handshake refused: {status}")
        self.buf = head.split(b"\r\n\r\n", 1)[1]

    def _recv_exact(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise WsError("connection closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send_text(self, text: str, opcode: int = 0x1) -> None:
        data = text.encode() if isinstance(text, str) else text
        mask = os.urandom(4)
        n = len(data)
        if n < 126:
            hdr = struct.pack("!BB", 0x80 | opcode, 0x80 | n)
        elif n < 65536:
            hdr = struct.pack("!BBH", 0x80 | opcode, 0x80 | 126, n)
        else:
            hdr = struct.pack("!BBQ", 0x80 | opcode, 0x80 | 127, n)
        self.sock.sendall(hdr + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv_text(self) -> str:
        parts = []
        while True:
            b1, b2 = self._recv_exact(2)
            fin, op, n = b1 & 0x80, b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack("!H", self._recv_exact(2))[0]
            elif n == 127:
                n = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if b2 & 0x80 else None
            payload = self._recv_exact(n)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if op == 0x8:
                raise WsError("server closed the socket")
            if op == 0x9:      # ping -> pong
                self.send_text(payload, opcode=0xA)
                continue
            if op == 0xA:
                continue
            parts.append(payload)
            if fin:
                return b"".join(parts).decode()

    def close(self) -> None:
        try:
            self.send_text(b"", opcode=0x8)
        except OSError:
            pass
        self.sock.close()


class Control:
    def __init__(self, url: str, token: str, timeout: float = 15.0):
        sep = "&" if "?" in url else "?"
        self.ws = MiniWs(f"{url}{sep}token={urllib.parse.quote(token)}", timeout)
        self.next_id = 0

    def call(self, method: str, params: Optional[dict] = None) -> dict:
        self.next_id += 1
        mid = self.next_id
        self.ws.send_text(json.dumps({"v": 1, "id": mid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv_text())
            if msg.get("id") != mid:
                continue          # an unsolicited event; not ours
            if not msg.get("ok"):
                err = msg.get("error") or {}
                raise WsError(f"{method}: {err.get('code')}: {err.get('message')}")
            return msg.get("result") or {}


def read_config(config_dir: str) -> tuple[str, str]:
    port = 8795
    cfg = os.path.join(config_dir, "config.toml")
    if os.path.exists(cfg):
        for line in open(cfg, encoding="utf-8"):
            k, _, v = line.partition("=")
            if k.strip() in ("control_port", "ports.control"):
                try:
                    port = int(v.split("#")[0].strip().strip('"'))
                except ValueError:
                    pass
    # E44: pairing (devices.pair_start, outpost.*) is ADMIN-only. The ADMIN token lives in
    # <config>/admin/admin_token; <config>/control_token is the restricted ENGINE token and
    # would only get "forbidden", so it is never used here.
    path = os.path.join(config_dir, "admin", "admin_token")
    with open(path, encoding="utf-8") as fh:
        token = fh.read().strip()
    if not token:
        raise OSError(f"{path} is empty")
    return f"ws://127.0.0.1:{port}/control/ws", token


def qr_text(payload: str) -> Optional[str]:
    exe = shutil.which("qrencode")
    if not exe:
        return None
    out = subprocess.run([exe, "-t", "ANSIUTF8", "-m", "2", payload], capture_output=True, text=True, timeout=10)
    return out.stdout if out.returncode == 0 else None


def pair(ctl: Control, laptop_name: str = "laptop") -> dict:
    phone = ctl.call("devices.pair_start")
    try:
        outpost = ctl.call("outpost.pair_start", {"name": laptop_name, "os_hint": "linux"})
        outpost_err = ""
    except WsError as exc:
        outpost, outpost_err = {}, str(exc)
    return {"phone": {"code": phone.get("code"), "payload": phone.get("payload"),
                      "expires_at": phone.get("expires_at")},
            "laptop": {"install_cmd_linux": outpost.get("install_cmd_linux"),
                       "install_cmd_windows": outpost.get("install_cmd_windows"),
                       "pairing_code": outpost.get("pairing_code"), "error": outpost_err}}


def render(res: dict, out=sys.stdout) -> None:
    lap, ph = res["laptop"], res["phone"]
    print("\n=== Pair your laptop (Outpost) ===", file=out)
    if lap.get("install_cmd_linux"):
        print("On the laptop's Fedora boot, run:\n", file=out)
        print(f"    {lap['install_cmd_linux']}\n", file=out)
        if lap.get("install_cmd_windows"):
            print("On its Windows boot (PowerShell):\n", file=out)
            print(f"    {lap['install_cmd_windows']}\n", file=out)
        print(f"Pairing code: {lap.get('pairing_code')}", file=out)
    else:
        print(f"Outpost is not answering yet ({lap.get('error')}). Run `cindro-pair` again in a minute.", file=out)
    print("\n=== Pair your phone ===", file=out)
    print("Open Cindro on the phone > Pair > scan this code (phone and server on the same tailnet):\n", file=out)
    qr = qr_text(ph["payload"] or "")
    print(qr if qr else f"(install qrencode to draw the QR) payload: {ph['payload']}", file=out)
    print(f"Or type the code: {ph['code']}", file=out)
    print("This code is for a phone. For the Windows or Linux desktop app, run cindro-pair --desktop.", file=out)
    exp = ph.get("expires_at")
    if exp:
        print(f"Codes expire at {time.strftime('%H:%M', time.localtime(int(exp) / 1000))}; "
              f"run `cindro-pair` for fresh ones.", file=out)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--config-dir", default=os.environ.get("JARVIS_CONFIG_DIR", "/srv/cindro/state/config"))
    ap.add_argument("--url", help="control socket URL (default from the config dir)")
    ap.add_argument("--token-file")
    ap.add_argument("--name", default="laptop", help="name for the paired laptop")
    ap.add_argument("--desktop", action="store_true", help="pair the Windows/Linux desktop app (client role), not a phone or Outpost")
    ap.add_argument("--json", action="store_true", help="print machine-readable JSON")
    ap.add_argument("--wait", type=float, default=0, help="seconds to wait for jarvisd to come up")
    a = ap.parse_args(argv)
    deadline = time.monotonic() + a.wait
    while True:
        try:
            url, token = read_config(a.config_dir)
            if a.url:
                url = a.url
            if a.token_file:
                token = open(a.token_file, encoding="utf-8").read().strip()
            ctl = Control(url, token)
            break
        except (OSError, WsError) as exc:
            if time.monotonic() >= deadline:
                print(f"cindro-pair: cannot reach jarvisd: {exc}", file=sys.stderr)
                return 1
            time.sleep(2)
    try:
        if a.desktop:
            desktop = ctl.call("devices.pair_start", {"role": "client"})
            if desktop.get("role") != "client" or not desktop.get("code"):
                raise WsError("Core did not mint a desktop client code. Update Core before pairing the desktop app.")
            res = {"desktop": desktop}
        else:
            res = pair(ctl, a.name)
    except WsError as exc:
        print(f"cindro-pair: {exc}", file=sys.stderr)
        return 1
    finally:
        ctl.ws.close()
    if a.json:
        print(json.dumps(res))
    elif a.desktop:
        print("\n=== Pair your Windows or Linux desktop app ===")
        print("Open Settings > Server, enter the Core address, and use this desktop client code:")
        print(res["desktop"]["code"])
        print("An existing phone-role pairing must be paired again with this code; it is never upgraded automatically.")
    else:
        render(res)
    return 0 if res.get("desktop", res.get("phone", {})).get("code") else 1


if __name__ == "__main__":
    sys.exit(main())
