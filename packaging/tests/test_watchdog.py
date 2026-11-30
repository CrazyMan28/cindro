"""cindro-watchdog (E07.03): liveness via a cheap RPC, bounded restarts with backoff,
crash-loop stop + alert to the phone, log/flag fallback, and the no-model emergency stop.

The phone alert goes through the phone server's `notify_user` MCP tool (the path jarvisd's
own phoneNotifyUser() uses); here a fake phone server records what it receives.
"""

from __future__ import annotations

import http.server
import json
import os
import subprocess
import threading
import time

import pytest

from conftest import PKG, free_port, load_script

WATCHDOG = os.path.join(PKG, "cindro-watchdog")
wd = load_script("cindro-watchdog")


class Capture(http.server.BaseHTTPRequestHandler):
    hits: list = []

    def do_POST(self):  # noqa: N802
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        Capture.hits.append({"path": self.path, "headers": dict(self.headers), "body": body})
        out = json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text",
                                                                             "text": "{\"ok\":true}"}]}})
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(out.encode())

    def log_message(self, *a):
        pass


@pytest.fixture
def fake_server():
    Capture.hits = []
    port = free_port()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Capture)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield port, Capture.hits
    srv.shutdown()


def run(home, *args, env_extra=None):
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    env.update({"HOME": str(home), "CINDRO_WATCHDOG_SYSTEMD": "0", "CINDRO_WATCHDOG_SETTLE": "0"})
    env.update(env_extra or {})
    return subprocess.run(["python3", "-I", WATCHDOG, *args], capture_output=True, text=True, env=env)


def state(home):
    return json.loads((home / ".local" / "state" / "cindro" / "watchdog.json").read_text())


@pytest.fixture
def dead_daemon(home, tmp_path):
    """A daemon that never answers: control URL on a closed port; restarts only counted."""
    restarts = tmp_path / "restarts.log"
    env = {"CINDRO_WATCHDOG_URL": f"ws://127.0.0.1:{free_port()}/control/ws",
           "CINDRO_WATCHDOG_RESTART_CMD": f"sh -c 'echo restart >> {restarts}'",
           "CINDRO_WATCHDOG_FAILS_BEFORE_RESTART": "1", "CINDRO_WATCHDOG_BACKOFF": "0",
           "CINDRO_WATCHDOG_MAX_RESTARTS": "3", "CINDRO_WATCHDOG_TIMEOUT": "1"}
    return env, restarts


def count(path) -> int:
    return len(path.read_text().splitlines()) if path.exists() else 0


def test_crash_loop_stops_after_n_tries_and_alerts_the_phone(home, dead_daemon, fake_server):
    env, restarts = dead_daemon
    port, hits = fake_server
    (home / ".config" / "jarvis" / "phone.env").write_text(f"SERVER_PORT={port}\nAGENT_TOKEN=agent-tok-123\n")
    for i in range(3):
        r = run(home, "check", env_extra=env)
        assert r.returncode == 0, r.stderr
        assert count(restarts) == i + 1, f"restart #{i + 1} expected"
    assert not hits, "no alert while restarts are still allowed"
    r = run(home, "check", env_extra=env)          # 4th failure: crash loop
    assert "CRASH LOOP" in r.stderr
    st = state(home)
    assert st["tripped"] is True and count(restarts) == 3
    flag = home / ".local" / "state" / "cindro" / "watchdog.tripped"
    assert flag.exists() and "3 restarts" in json.loads(flag.read_text())["reason"]
    # the phone got exactly one alert, through notify_user, with the agent bearer
    assert len(hits) == 1
    h = hits[0]
    assert h["path"] == "/mcp" and h["headers"]["Authorization"] == "Bearer agent-tok-123"
    rpc = json.loads(h["body"])
    assert rpc["method"] == "tools/call" and rpc["params"]["name"] == "notify_user"
    assert rpc["params"]["arguments"]["priority"] == "critical"
    assert "crash loop" in rpc["params"]["arguments"]["title"].lower()
    # tripped: further checks neither restart nor re-alert
    for _ in range(3):
        run(home, "check", env_extra=env)
    assert count(restarts) == 3 and len(hits) == 1
    log = (home / ".local" / "state" / "cindro" / "watchdog-alerts.log").read_text().splitlines()
    assert json.loads(log[-1])["delivered"] == ["phone"]
    # reset re-arms it
    assert run(home, "reset", env_extra=env).returncode == 0
    assert not flag.exists() and state(home)["tripped"] is False
    run(home, "check", env_extra=env)
    assert count(restarts) == 4


def test_without_push_it_degrades_to_log_and_flag(home, dead_daemon):
    env, restarts = dead_daemon
    for _ in range(4):
        run(home, "check", env_extra=env)
    assert state(home)["tripped"] is True
    sd = home / ".local" / "state" / "cindro"
    assert (sd / "watchdog.tripped").exists()
    rec = json.loads((sd / "watchdog-alerts.log").read_text().splitlines()[-1])
    assert rec["delivered"] == [] and rec["priority"] == "critical"


def test_ntfy_channel(home, dead_daemon, fake_server):
    env, _ = dead_daemon
    port, hits = fake_server
    env = {**env, "CINDRO_NTFY_URL": f"http://127.0.0.1:{port}/cindro-alerts", "CINDRO_WATCHDOG_MAX_RESTARTS": "0"}
    run(home, "check", env_extra=env)
    assert len(hits) == 1 and hits[0]["path"] == "/cindro-alerts"
    assert hits[0]["headers"]["Title"].startswith("Cindro is down") and hits[0]["headers"]["Priority"] == "5"


def test_backoff_and_second_failure_rule(home, dead_daemon):
    env, restarts = dead_daemon
    env = {**env, "CINDRO_WATCHDOG_FAILS_BEFORE_RESTART": "2", "CINDRO_WATCHDOG_BACKOFF": "3600"}
    run(home, "check", env_extra=env)
    assert count(restarts) == 0, "one failed probe is not enough"
    run(home, "check", env_extra=env)
    assert count(restarts) == 1
    r = run(home, "check", env_extra=env)
    assert count(restarts) == 1 and "backoff" in r.stderr, "second restart waits for the backoff"


def test_alert_command_for_onfailure(home, fake_server):
    port, hits = fake_server
    (home / ".config" / "jarvis" / "phone.env").write_text(f"SERVER_PORT={port}\nAGENT_TOKEN=t\n")
    r = run(home, "alert", "--priority", "critical", "--title", "Cindro is down", "--reason", "limit hit")
    assert r.returncode == 0 and len(hits) == 1
    assert json.loads(hits[0]["body"])["params"]["arguments"]["message"] == "limit hit"


def test_periodic_checks_disk_and_backup_age(home, monkeypatch):
    monkeypatch.setenv("CINDRO_WATCHDOG_DISK_PCT", "0")
    monkeypatch.setenv("CINDRO_WATCHDOG_SYSTEMD", "0")
    (home / ".local" / "share" / "jarvis" / "backups").mkdir()
    st: dict = {}
    res = wd.periodic_checks(st)
    assert res["disk_pct"] >= 0 and res["backup_age_h"] is None
    assert set(st["alerts"]) == {"disk", "backup"}
    # dedupe: the same alerts are not re-sent within 12 h
    before = (home / ".local" / "state" / "cindro" / "watchdog-alerts.log").read_text().count("\n")
    wd.periodic_checks(st)
    after = (home / ".local" / "state" / "cindro" / "watchdog-alerts.log").read_text().count("\n")
    assert before == after


def test_ws_client_against_real_jarvisd_and_restart(jarvisd, tmp_path):
    """Liveness probe on a real jarvisd; kill -9 it; the watchdog brings it back (no model)."""
    jarvisd.start()
    home = jarvisd.home
    env = {"CINDRO_WATCHDOG_RESTART_CMD": jarvisd.start_cmd(), "CINDRO_WATCHDOG_FAILS_BEFORE_RESTART": "1",
           "CINDRO_WATCHDOG_SETTLE": "20"}
    r = run(home, "check", env_extra=env)
    assert '"healthy": true' in r.stderr, r.stderr
    first = jarvisd.pid()
    jarvisd.kill()
    r = run(home, "check", env_extra=env)
    assert '"action": "restarted"' in r.stderr and '"back": true' in r.stderr, r.stderr
    assert jarvisd.pid() != first
    assert '"healthy": true' in run(home, "check", env_extra=env).stderr
    assert run(home, "status", env_extra=env).returncode == 0


def test_emergency_stop_fallback_when_daemon_is_down(jarvisd):
    """jarvisd down -> cindro-watchdog emergency-stop writes the latch and restarts it; the
    daemon comes back with the emergency stop engaged (no RPC, no model needed)."""
    home = jarvisd.home
    env = {"CINDRO_WATCHDOG_RESTART_CMD": jarvisd.start_cmd()}
    r = run(home, "emergency-stop", "--reason", "wedged daemon", env_extra=env)
    assert r.returncode == 0 and '"via": "latch file + restart"' in r.stdout, r.stdout + r.stderr
    jarvisd.wait_listening()
    token = (home / ".config" / "jarvis" / "control_token").read_text().strip()  # engine: read-only ok
    url = f"ws://127.0.0.1:{jarvisd.port}/control/ws?token={token}"
    deadline = time.time() + 20
    while True:
        try:
            st = wd.ws_rpc(url, "emergency.status", timeout=5)["result"]
            break
        except wd.WsError:
            if time.time() > deadline:
                raise
            time.sleep(0.5)
    assert st["engaged"] is True and st["origin"] == "watchdog" and st["schedules_paused"] is True
    # the ENGINE token may not stop everything (E44 role gate) ...
    r = wd.ws_rpc(url, "emergency.stop", {"reason": "engine"}, timeout=5)
    assert r.get("ok") is False and r["error"]["code"] == "forbidden"
    # ... the watchdog uses the ADMIN token for it, over RPC while jarvisd is up
    r = run(home, "emergency-stop", "--reason", "again", env_extra=env)
    assert r.returncode == 0 and json.loads(r.stdout)["engaged"] is True
    assert json.loads(r.stdout)["reason"] == "again"
