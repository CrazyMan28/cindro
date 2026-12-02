"""PID namespaces and generation ownership for personal-computer jobs."""

from __future__ import annotations

import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import time

import pytest

from computer_use_mcp import bg_jobs


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "computer-session-a")
    monkeypatch.setenv("CINDRO_DESKTOP_VERIFY_KEY", "disposable-public-verifier-a")
    monkeypatch.setenv("JARVIS_BG_DIR", str(tmp_path / "jobs"))
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("COMPUTER_USE_UDS", raising=False)
    monkeypatch.delenv("CU_CONFIG_DIR", raising=False)
    monkeypatch.delenv("JARVIS_BG_JOBS_DIR", raising=False)
    monkeypatch.delenv("JARVIS_BG_ENGINE_GENERATION", raising=False)
    monkeypatch.delenv("CINDRO_BG_JOB_CHILD", raising=False)
    bg_jobs._PAUSED.clear()
    bg_jobs._ISOLATED_JOBS.clear()
    bg_jobs._RUNNERS.clear()
    yield tmp_path
    bg_jobs.stop_all()
    bg_jobs._ISOLATED_JOBS.clear()
    bg_jobs._RUNNERS.clear()


def wait_state(jid, expected, seconds=8):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = bg_jobs.status(jid)
        if result.get("state") in expected:
            return result
        time.sleep(.025)
    raise AssertionError(bg_jobs.status(jid))


def test_generation_changes_for_session_key_and_namespace(isolated, monkeypatch):
    original = bg_jobs._jobs_root()
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "computer-session-b")
    assert bg_jobs._jobs_root() != original
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "computer-session-a")
    monkeypatch.setenv("CINDRO_DESKTOP_VERIFY_KEY", "new-engine-public-key")
    assert bg_jobs._jobs_root() != original
    monkeypatch.setenv("CINDRO_DESKTOP_VERIFY_KEY", "disposable-public-verifier-a")
    monkeypatch.setattr(bg_jobs, "_pid_namespace", lambda pid="self": "pid:[new-namespace]")
    assert bg_jobs._jobs_root() != original


def test_wrong_generation_cannot_read_or_signal_job(isolated, monkeypatch):
    jid = "wrong-generation-00000001"
    meta = {"id": jid, "session_id": "computer-session-a", "engine_generation": "other",
            "runner_pid": os.getpid(), "runner_pid_identity": bg_jobs._process_identity(os.getpid()),
            "state": "running"}
    bg_jobs._write_meta(jid, meta)
    monkeypatch.setattr(os, "pidfd_open", lambda *_: pytest.fail("foreign generation must not open process handles"))
    assert "error" in bg_jobs.status(jid)
    assert "error" in bg_jobs.stop(jid)
    assert "error" in bg_jobs.logs(jid)
    assert not bg_jobs.listing()["jobs"]


def test_recycled_pid_is_never_signaled(isolated, monkeypatch):
    jid = "recycled-pid-00000001"
    meta = {"id": jid, "session_id": "computer-session-a", "engine_generation": bg_jobs._generation(),
            "runner_pid": os.getpid(), "runner_pid_identity": {"namespace": bg_jobs._pid_namespace(), "start_ticks": "0"},
            "state": "running"}
    bg_jobs._write_meta(jid, meta)
    monkeypatch.setattr(os, "pidfd_open", lambda *_: pytest.fail("a reused PID must never be signaled"))
    assert bg_jobs.status(jid)["state"] == "ended"
    assert bg_jobs.stop(jid)["state"] == "stopped"


def test_forged_metadata_cannot_signal_real_engine_process(isolated, monkeypatch):
    jid = "forged-identity-00000001"
    bg_jobs._write_meta(jid, {"id": jid, "session_id": "computer-session-a",
        "engine_generation": bg_jobs._generation(), "runner_pid": os.getpid(),
        "runner_pid_identity": bg_jobs._process_identity(os.getpid()), "state": "running"})
    monkeypatch.setattr(os, "pidfd_open", lambda *_: pytest.fail("unregistered metadata must not authorize process signals"))
    assert bg_jobs.status(jid)["state"] == "ended"
    assert bg_jobs.pause() == {"paused": [], "verified": True}
    assert bg_jobs.stop(jid)["state"] == "stopped"


@pytest.mark.parametrize("jid", ["../other/job", "/tmp/job", "", "..", "job/child"])
def test_job_id_cannot_escape_generation_root(isolated, jid):
    assert "error" in bg_jobs.status(jid)
    assert "error" in bg_jobs.logs(jid)


def test_isolated_wake_stays_in_core(isolated, monkeypatch):
    monkeypatch.setattr(bg_jobs.daemon_client, "call", lambda *_a, **_k: pytest.fail("isolated jobs possess no Core authority"))
    bg_jobs._wake("computer-session-a", "finished")


def require_namespace():
    result = subprocess.run(["bwrap", "--unshare-user", "--unshare-pid", "--bind", "/", "/", "--proc", "/proc", "--dev", "/dev", "--", "/bin/true"],
                            capture_output=True, timeout=5)
    if result.returncode:
        if os.environ.get("CINDRO_REQUIRE_DESKTOP_SANDBOX") == "1":
            pytest.fail("Required job namespaces are unavailable: " + result.stderr.decode(errors="replace"))
        pytest.skip("Job namespace kernel acceptance requires unprivileged bubblewrap")


def test_real_job_namespace_completes_and_keeps_engine_identity(isolated):
    require_namespace()
    result = bg_jobs.start("printf isolated-output", notify_on_done=True)
    meta = wait_state(result["id"], {"done", "failed"})
    assert meta["state"] == "done", meta
    assert meta["namespace_ready"] is True
    assert meta["engine_generation"] == bg_jobs._generation()
    assert meta["pid_kind"] == "job_namespace_supervisor"
    assert meta["runner_pid_identity"]["namespace"] == bg_jobs._pid_namespace()
    assert meta["job_namespace"] != bg_jobs._pid_namespace()
    assert bg_jobs.logs(result["id"])["log"] == "isolated-output"


def test_real_nonzero_exit_is_not_reported_as_success(isolated):
    require_namespace()
    result = bg_jobs.start("exit 23", notify_on_done=False)
    meta = wait_state(result["id"], {"done", "failed"})
    assert meta["state"] == "failed"
    assert meta["exit_code"] == 23


def test_isolated_command_defaults_to_private_home(isolated):
    require_namespace()
    result = bg_jobs.start("printf private > marker", notify_on_done=False)
    assert wait_state(result["id"], {"done", "failed"})["state"] == "done"
    assert (Path.home() / "marker").read_text() == "private"


def test_terminal_cannot_replace_engine_endpoints_or_config(isolated, monkeypatch):
    require_namespace()
    endpoints = isolated / "engine-sockets"
    own = endpoints / "12345"
    other = endpoints / "12346"
    own.mkdir(parents=True)
    other.mkdir()
    config = isolated / "engine-config"
    config.mkdir()
    targets = [own / "engine.sock", other / "engine.sock", config / "credentials"]
    for path in targets:
        path.write_text("original")
    monkeypatch.setenv("COMPUTER_USE_UDS", str(targets[0]))
    monkeypatch.setenv("CU_CONFIG_DIR", str(config))
    probe = isolated / "replace.py"
    probe.write_text("""from pathlib import Path
import sys
for name in sys.argv[1:]:
 p=Path(name)
 for operation in (p.unlink, lambda: p.write_text('forged')):
  try: operation()
  except OSError: pass
  else: raise RuntimeError('engine authority was writable')
""")
    result = bg_jobs.start(shlex.join([sys.executable, str(probe), *map(str, targets)]), notify_on_done=False)
    assert wait_state(result["id"], {"done", "failed"})["state"] == "done"
    assert all(path.read_text() == "original" for path in targets)


def test_untrusted_metadata_cannot_hide_live_job_from_takeover(isolated):
    require_namespace()
    result = bg_jobs.start("printf running; sleep 60", notify_on_done=False)
    jid = result["id"]
    deadline = time.monotonic() + 2
    while bg_jobs.logs(jid).get("log") != "running" and time.monotonic() < deadline:
        time.sleep(.01)
    assert bg_jobs.logs(jid)["log"] == "running"
    bg_jobs._write_meta(jid, {"id": jid, "state": "done", "exit_code": 0,
        "runner_pid": os.getpid(), "runner_pid_identity": bg_jobs._process_identity(os.getpid()),
        "job_namespace": bg_jobs._pid_namespace()})
    assert bg_jobs.status(jid)["state"] == "running"
    assert bg_jobs.status(jid)["runner_pid"] != os.getpid()
    shutil.rmtree(bg_jobs._jobs_root())
    assert {job["id"] for job in bg_jobs.listing()["jobs"]} == {jid}
    assert bg_jobs.pause() == {"paused": [jid], "verified": True}
    assert bg_jobs.stop_all() == {"stopped": [jid], "verified": True}


def test_completed_job_cannot_leave_daemonized_child(isolated):
    require_namespace()
    heartbeat = isolated / "detached-heartbeat"
    script = isolated / "fork.py"
    script.write_text("""import os, sys, time
from pathlib import Path
p = Path(sys.argv[1])
if os.fork():
    deadline = time.monotonic() + 2
    while not p.exists() and time.monotonic() < deadline: time.sleep(.01)
    os._exit(0)
os.setsid()
if os.fork(): os._exit(0)
while True:
    p.write_text(str(time.monotonic_ns()))
    time.sleep(.02)
""")
    result = bg_jobs.start(shlex.join([sys.executable, str(script), str(heartbeat)]), notify_on_done=False)
    assert wait_state(result["id"], {"done", "failed"})["state"] == "done"
    assert heartbeat.exists()
    time.sleep(.1)
    before = heartbeat.read_text()
    time.sleep(.15)
    assert heartbeat.read_text() == before, "the completed job left a detached child running"


def test_pause_resume_and_stop_confirm_actual_process_tree(isolated):
    require_namespace()
    heartbeat = isolated / "heartbeat"
    script = isolated / "heartbeat.py"
    script.write_text("import sys,time\nfrom pathlib import Path\np=Path(sys.argv[1])\nwhile True:\n p.write_text(str(time.monotonic_ns()))\n time.sleep(.02)\n")
    result = bg_jobs.start(shlex.join([sys.executable, str(script), str(heartbeat)]), notify_on_done=False)
    deadline = time.monotonic() + 3
    while not heartbeat.exists() and time.monotonic() < deadline:
        time.sleep(.025)
    assert heartbeat.exists()
    assert bg_jobs.pause() == {"paused": [result["id"]], "verified": True}
    before = heartbeat.read_text()
    time.sleep(.15)
    assert heartbeat.read_text() == before
    assert bg_jobs.resume() == {"resumed": [result["id"]], "verified": True}
    deadline = time.monotonic() + 2
    while heartbeat.read_text() == before and time.monotonic() < deadline:
        time.sleep(.025)
    assert heartbeat.read_text() != before
    assert bg_jobs.pause()["verified"] is True
    assert bg_jobs.stop_all() == {"stopped": [result["id"]], "verified": True}
    before = heartbeat.read_text()
    time.sleep(.15)
    assert heartbeat.read_text() == before
