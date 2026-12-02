#!/usr/bin/env python3
"""E04.02/E04.04/E04.06 live smoke: the REAL outpost-mcp relay + the REAL Go outpost-agent.

  * pairing needs the 6-digit code (a wrong code is refused; the install URL alone is not enough)
  * pairing alone lends neither shell exec nor a real-screen capture
  * local config changes re-negotiate access without restarting the agent
  * local permission changes interrupt an in-flight shell and its subprocesses
  * the agent heartbeats (ping) and the relay records last_heartbeat + version

Needs: go (builds outpost-agent), uv (runs outpost-mcp).

    env -u PYTHONPATH python3 scripts/outpost_lend_toggle.py
"""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shlex
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAILS: list[str] = []


def ok(cond, what, detail=""):
    print(("PASS  " if cond else "FAIL  ") + what + (f"  [{detail}]" if detail != "" else ""), flush=True)
    if not cond:
        FAILS.append(what)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def http(method, url, body=None, token=None):
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def wait(pred, timeout=15, step=0.2):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        v = pred()
        if v:
            return v
        time.sleep(step)
    return None


def main() -> int:
    home = tempfile.mkdtemp(prefix="outpost-lend-")
    port = free_port()
    agent_bin = os.path.join(home, "outpost-agent")
    b = subprocess.run(["go", "build", "-o", agent_bin, "."], cwd=os.path.join(REPO, "outpost-agent"),
                       capture_output=True, text=True)
    if b.returncode != 0:
        print("go build failed:", b.stderr, file=sys.stderr)
        return 2
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    env.update({"HOME": home, "OUTPOST_CONFIG_DIR": os.path.join(home, "cfg"), "OUTPOST_MCP_PORT": str(port),
                "OUTPOST_MCP_HOST": "127.0.0.1", "OUTPOST_ADVERTISE_HOST": "127.0.0.1",
                "OUTPOST_MCP_TOKEN": "smoke-bearer"})
    with open(os.path.join(home, "relay.log"), "w") as log:
        srv = subprocess.Popen(["uv", "run", "-q", "outpost-mcp"], cwd=os.path.join(REPO, "outpost-mcp"), env=env,
                               stdout=log, stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}"
    agent = None
    try:
        if not wait(lambda: _up(base), 60):
            print("relay did not start; see", os.path.join(home, "relay.log"), file=sys.stderr)
            return 2
        tok = (Path(env["OUTPOST_CONFIG_DIR"]) / "admin" / "outpost_operator_token").read_text().strip()
        _, st = http("POST", f"{base}/api/pair/start", {"name": "victus"}, tok)
        bid, code = st["bootstrap_id"], st["pairing_code"]
        bad, _ = http("POST", f"{base}/pair/{bid}/complete", {"name": "victus", "os": "linux", "pairing_code": "x"})
        ok(bad == 403, "E04.06 a wrong pairing code is refused", bad)
        status, done = http("POST", f"{base}/pair/{bid}/complete",
                            {"name": "victus", "os": "linux", "pairing_code": code})
        ok(status == 200 and done.get("token"), "E04.06 pairing with the code shown in Cindro", status)
        cfg_dir = os.path.join(home, ".config", "outpost-agent")
        os.makedirs(cfg_dir)
        cfg = dict(done)  # machine_id, token, ws_url — exactly what the installer writes

        def configure(**options):
            path = Path(cfg_dir) / "agent.json"
            next_config = path.with_suffix(".new")
            next_config.write_text(json.dumps(dict(cfg, **options)))
            next_config.chmod(0o600)
            next_config.replace(path)

        def machine():
            _, m = http("GET", f"{base}/api/machines", token=tok)
            return next((x for x in m.get("machines", []) if x["id"] == cfg["machine_id"]), {})

        def current(caps):
            x = machine()
            return x if x.get("status") == "online" and set(x.get("caps") or []) == set(caps) else None

        configure()
        with open(os.path.join(home, "agent.log"), "a") as log:
            agent = subprocess.Popen([agent_bin], env=dict(env, HOME=home), stdout=log, stderr=subprocess.STDOUT)
        m = wait(lambda: current([]))
        ok(bool(m) and m.get("version"),
           "E04.02 hello advertises caps + version; E04.04 pairing does not lend tools", m and (m.get("caps"), m.get("version")))
        ok(bool(m) and (m.get("last_heartbeat") or 0) > 0, "E04.02 heartbeat recorded")
        _, r = http("POST", f"{base}/api/exec", {"machine": "victus", "cmd": "echo hi"}, tok)
        ok(r.get("ok") is False and str(r.get("error", "")).startswith("exec_not_lent"),
           "E04.04 pairing alone grants nothing: exec refused", r.get("error"))
        _, r = http("POST", f"{base}/api/screenshot", {"machine": "victus"}, tok)
        ok(r.get("ok") is False and r.get("error") == "screenshot_not_lent",
           "pairing alone grants nothing: real-screen capture refused")

        generation = m and m.get("connection_generation")
        configure(allow_exec=True)
        m = wait(lambda: current(["exec"]))
        ok(bool(m), "the user turns exec on locally -> the agent lends it", m and m.get("caps"))
        ok(agent.poll() is None and bool(m) and m.get("connection_generation") != generation,
           "a running agent renegotiates without a process restart")
        _, r = http("POST", f"{base}/api/exec", {"machine": "victus", "cmd": "echo lent"}, tok)
        ok(r.get("ok") is True and "lent" in r.get("output", ""), "exec runs once lent", r)

        expected_size = os.environ.get("OUTPOST_LEND_SMOKE_X11_SIZE")
        if expected_size:
            configure(allow_exec=True, allow_screenshot=True)
            ok(bool(wait(lambda: current(["screenshot", "exec"]))),
               "locally opted-in X11 capture is advertised")
            _, r = http("POST", f"{base}/api/screenshot", {"machine": "victus"}, tok)
            png = base64.b64decode(r.get("image_base64", ""))
            dims = tuple(map(int, expected_size.split("x")))
            ok(r.get("ok") and png.startswith(b"\x89PNG\r\n\x1a\n")
               and struct.unpack(">II", png[16:24]) == dims
               and (r["width"], r["height"]) == dims,
               "actual X11 pixels traverse the relay", expected_size)
            configure(allow_exec=True)
            ok(bool(wait(lambda: current(["exec"]))), "revoking local capture removes the screen capability")

        mid = cfg["machine_id"]
        enrollment = {"purpose": "disposable lending smoke", "domain": "lab", "groups": ["lab"]}
        pre_enrollment = machine()["connection_generation"]
        status, _ = http("PUT", f"{base}/api/fleet/{mid}", enrollment, tok)
        ok(status == 200, "the operator enrolled the exact paired identity")

        def new_connection():
            x = current(["exec"])
            return x if x and x["connection_generation"] != pre_enrollment else None

        elected = wait(new_connection)
        ok(bool(elected), "a fleet authority change replaces the prior live connection")
        scope = {"domain": "lab", "groups": ["lab"],
                 "connection_generation": elected["connection_generation"] if elected else ""}
        call = {"machine": mid, "cmd": "echo bound", "fleet_scope": scope}
        _, r = http("POST", f"{base}/api/exec", call, tok)
        ok(r.get("ok") and "bound" in r.get("output", ""), "the current fleet connection runs a scoped call")
        status, r = http("POST", f"{base}/api/exec", {
            **call, "fleet_scope": {**scope, "connection_generation": pre_enrollment},
        }, tok)
        ok(status == 409 and r.get("error") == "fleet_target_changed",
           "a cached fleet connection cannot authorize execution")

        client_started = Path(home) / "client-started"
        client_finished = Path(home) / "client-finished"
        cmd = f"touch {shlex.quote(str(client_started))}; (sleep 4; touch {shlex.quote(str(client_finished))}) & wait"
        client = HTTPConnection("127.0.0.1", port, timeout=3)
        client.request("POST", "/api/exec", json.dumps({"machine": "victus", "cmd": cmd, "timeout": 15}),
                       {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
        client_t0 = time.monotonic()
        ok(wait(client_started.exists, 3, 0.02), "the HTTP client's real subprocess started")
        client.close()
        time.sleep(max(0, 4.5 - (time.monotonic() - client_t0)))
        ok(not client_finished.exists(), "disconnecting an HTTP client canceled its process group")

        started = Path(home) / "started"
        finished = Path(home) / "finished"
        cmd = f"touch {shlex.quote(str(started))}; (sleep 4; touch {shlex.quote(str(finished))}) & wait"
        with ThreadPoolExecutor() as pool:
            pending = pool.submit(http, "POST", f"{base}/api/exec", {
                "machine": "victus", "cmd": cmd, "timeout": 15,
            }, tok)
            t0 = time.monotonic()
            ok(wait(started.exists, 3, 0.02), "the real subprocess started")
            configure(allow_exec=False)
            _, interrupted = pending.result(timeout=4)
            ok(interrupted.get("ok") is False and interrupted.get("error") == "machine_offline",
               "local revocation interrupts the in-flight relay request",
               f"{time.monotonic() - t0:.2f} s, {interrupted.get('error')}")
        m = wait(lambda: current([]))
        _, r = http("POST", f"{base}/api/exec", {"machine": "victus", "cmd": "echo hi"}, tok)
        ok(bool(m) and r.get("ok") is False, "turned off again -> refused again", r.get("error"))
        time.sleep(max(0, 4.5 - (time.monotonic() - t0)))
        ok(not finished.exists(), "the interrupted Linux process group did not finish")
    finally:
        if agent and agent.poll() is None:
            agent.terminate()
            try:
                agent.wait(10)
            except subprocess.TimeoutExpired:
                agent.kill()
                agent.wait()
        srv.terminate()
        try:
            srv.wait(10)
        except subprocess.TimeoutExpired:
            srv.kill()
            srv.wait()
        shutil.rmtree(home, ignore_errors=True)
    print()
    print("ALL PASS" if not FAILS else f"FAILED ({len(FAILS)})")
    return 1 if FAILS else 0


def _up(base):
    try:
        with urllib.request.urlopen(base + "/health", timeout=2) as r:
            return r.status == 200
    except Exception:
        return False


if __name__ == "__main__":
    sys.exit(main())
