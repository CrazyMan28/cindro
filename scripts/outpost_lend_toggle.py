#!/usr/bin/env python3
"""E04.02/E04.04/E04.06 live smoke: the REAL outpost-mcp relay + the REAL Go outpost-agent.

  * pairing needs the 6-digit code (a wrong code is refused; the install URL alone is not enough)
  * a freshly paired client laptop lends NO shell exec: hello advertises caps=[screenshot],
    /api/exec is refused before anything reaches the agent, and the agent itself refuses too
  * the user flips allow_exec on THAT machine (agent.json) -> the agent advertises exec, and
    exec runs; flip it off again -> refused again
  * the agent heartbeats (ping) and the relay records last_heartbeat + version

Needs: go (builds outpost-agent), uv (runs outpost-mcp).

    env -u PYTHONPATH python3 scripts/outpost_lend_toggle.py
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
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
    srv = subprocess.Popen(["uv", "run", "-q", "outpost-mcp"], cwd=os.path.join(REPO, "outpost-mcp"), env=env,
                           stdout=open(os.path.join(home, "relay.log"), "w"), stderr=subprocess.STDOUT)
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

        def start_agent(allow_exec):
            with open(os.path.join(cfg_dir, "agent.json"), "w") as fh:
                json.dump(dict(cfg, allow_exec=allow_exec), fh)
            return subprocess.Popen([agent_bin], env=dict(env, HOME=home),
                                    stdout=open(os.path.join(home, "agent.log"), "a"), stderr=subprocess.STDOUT)

        def machine():
            _, m = http("GET", f"{base}/api/machines", token=tok)
            return next((x for x in m.get("machines", []) if x["id"] == cfg["machine_id"]), {})

        agent = start_agent(False)
        m = wait(lambda: (lambda x: x if x.get("status") == "online" and x.get("caps") is not None else None)(machine()))
        ok(bool(m) and m.get("caps") == ["screenshot"] and m.get("version"),
           "E04.02 hello advertises caps + version; E04.04 no exec by default", m and (m.get("caps"), m.get("version")))
        ok(bool(m) and (m.get("last_heartbeat") or 0) > 0, "E04.02 heartbeat recorded")
        _, r = http("POST", f"{base}/api/exec", {"machine": "victus", "cmd": "echo hi"}, tok)
        ok(r.get("ok") is False and str(r.get("error", "")).startswith("exec_not_lent"),
           "E04.04 pairing alone grants nothing: exec refused", r.get("error"))

        agent.terminate(); agent.wait(10)
        agent = start_agent(True)
        m = wait(lambda: (lambda x: x if "exec" in (x.get("caps") or []) else None)(machine()))
        ok(bool(m), "the user turns exec on locally -> the agent lends it", m and m.get("caps"))
        _, r = http("POST", f"{base}/api/exec", {"machine": "victus", "cmd": "echo lent"}, tok)
        ok(r.get("ok") is True and "lent" in r.get("output", ""), "exec runs once lent", r)

        agent.terminate(); agent.wait(10)
        agent = start_agent(False)
        m = wait(lambda: (lambda x: x if x.get("caps") == ["screenshot"] and x.get("status") == "online" else None)(machine()))
        _, r = http("POST", f"{base}/api/exec", {"machine": "victus", "cmd": "echo hi"}, tok)
        ok(bool(m) and r.get("ok") is False, "turned off again -> refused again", r.get("error"))
    finally:
        if agent and agent.poll() is None:
            agent.terminate()
        srv.terminate()
        try:
            srv.wait(10)
        except subprocess.TimeoutExpired:
            srv.kill()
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
