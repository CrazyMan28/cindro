"""Local-source upgrades must not report success with stale executable support."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

REPO = Path(__file__).resolve().parents[2]


def install_executable(source: Path, destination: Path):
    return subprocess.run(["bash", "-c", '. "$1"; atomic_install_executable "$2" "$3"',
                           "atomic-install", str(REPO / "packaging/atomic-install.sh"), str(source), str(destination)],
                          capture_output=True, text=True, timeout=15)


def test_atomic_install_replaces_a_running_inode_without_stopping_it(tmp_path):
    source = shutil.which("sleep")
    if not source:
        pytest.skip("sleep executable unavailable")
    destination = tmp_path / "installed daemon"
    shutil.copyfile(source, destination)
    destination.chmod(0o755)
    replacement = tmp_path / "new daemon"
    replacement.write_text("#!/bin/sh\nprintf 'new runtime\\n'\n")
    before = destination.stat().st_ino
    with subprocess.Popen([destination, "60"]) as running:
        try:
            result = install_executable(replacement, destination)
            assert result.returncode == 0, result.stderr
            assert running.poll() is None, "Updating the path stopped the running old inode"
            assert destination.stat().st_ino != before
            assert subprocess.check_output([destination], text=True) == "new runtime\n"
        finally:
            running.terminate()
            running.wait(timeout=5)


def test_failed_atomic_install_preserves_previous_runtime_and_cleans_staging(tmp_path):
    destination = tmp_path / "daemon"
    destination.write_text("previous runtime")
    result = install_executable(tmp_path / "missing-new-binary", destination)
    assert result.returncode != 0
    assert destination.read_text() == "previous runtime"
    assert not list(tmp_path.glob("*.install.*"))


def git(directory, *arguments):
    return subprocess.run(["git", "-C", str(directory), *arguments], check=True,
                          text=True, capture_output=True).stdout.strip()


def source_checkout(tmp_path):
    origin, checkout, upstream = (tmp_path / name for name in ("origin.git", "checkout", "upstream"))
    subprocess.run(["git", "init", "--bare", str(origin)], check=True, capture_output=True)
    subprocess.run(["git", "init", "-b", "main", str(checkout)], check=True, capture_output=True)
    git(checkout, "config", "user.name", "Source upgrade fixture")
    git(checkout, "config", "user.email", "fixture@example.invalid")
    (checkout / "packaging").mkdir()
    shutil.copyfile(REPO / "packaging/update.sh", checkout / "packaging/update.sh")
    installer = checkout / "packaging/install.sh"
    installer.write_text('#!/bin/sh\nprintf "install\\n" >> "$FIXTURE_CALLS"\nexit "${FIXTURE_INSTALL_RC:-0}"\n')
    installer.chmod(0o755)
    pip = checkout / "computer-use/.venv/bin/pip"
    pip.parent.mkdir(parents=True)
    pip.write_text('#!/bin/sh\nprintf "engine\\n" >> "$FIXTURE_CALLS"\nexit "${FIXTURE_ENGINE_RC:-0}"\n')
    pip.chmod(0o755)
    git(checkout, "add", ".")
    git(checkout, "commit", "-m", "previous source installation")
    git(checkout, "remote", "add", "origin", str(origin))
    git(checkout, "push", "-u", "origin", "main")
    subprocess.run(["git", "clone", "-b", "main", str(origin), str(upstream)], check=True, capture_output=True)
    git(upstream, "config", "user.name", "Source upgrade fixture")
    git(upstream, "config", "user.email", "fixture@example.invalid")
    (upstream / "new-version").write_text("updated code")
    git(upstream, "add", ".")
    git(upstream, "commit", "-m", "new upstream source")
    git(upstream, "push", "origin", "main")
    fakebin = tmp_path / "fakebin"
    fakebin.mkdir()
    for name, body in {
        "cmake": 'exit "${FIXTURE_BUILD_RC:-0}"',
        "systemctl": 'printf "restart\\n" >> "$FIXTURE_CALLS"; exit "${FIXTURE_RESTART_RC:-0}"',
    }.items():
        script = fakebin / name
        script.write_text("#!/bin/sh\n" + body + "\n")
        script.chmod(0o755)
    calls = tmp_path / "calls"
    env = {**os.environ, "HOME": str(tmp_path), "PATH": f"{fakebin}:/usr/bin:/bin",
           "FIXTURE_CALLS": str(calls)}
    return checkout, env, calls


@pytest.mark.parametrize("failure,expected,called", [
    ({"FIXTURE_BUILD_RC": "1"}, "configuration failed", []),
    ({"FIXTURE_ENGINE_RC": "1"}, "computer-use runtime update failed", ["engine"]),
    ({"FIXTURE_INSTALL_RC": "1"}, "runtime installation failed", ["engine", "install"]),
])
def test_source_update_does_not_claim_success_or_restart_after_failed_runtime_refresh(tmp_path, failure, expected, called):
    checkout, env, calls = source_checkout(tmp_path)
    result = subprocess.run(["bash", str(checkout / "packaging/update.sh"), "apply"],
                            env=env | failure, capture_output=True, text=True, timeout=30)
    assert result.returncode != 0
    response = json.loads(result.stdout.splitlines()[-1])
    assert response["updated"] is False and expected in response["reason"], response
    assert (calls.read_text().splitlines() if calls.exists() else []) == called


@pytest.mark.parametrize("restart_rc,required", [("0", False), ("1", True)])
def test_source_update_reports_installed_runtime_and_restart_requirement(tmp_path, restart_rc, required):
    checkout, env, calls = source_checkout(tmp_path)
    result = subprocess.run(["bash", str(checkout / "packaging/update.sh"), "apply"],
                            env=env | {"FIXTURE_RESTART_RC": restart_rc}, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    response = json.loads(result.stdout.splitlines()[-1])
    assert response["updated"] is True and response["restart_required"] is required, response
    assert calls.read_text().splitlines() == ["engine", "install", "restart"]


def test_failed_runtime_install_can_resume_after_git_head_already_advanced(tmp_path):
    checkout, env, calls = source_checkout(tmp_path)
    command = ["bash", str(checkout / "packaging/update.sh")]
    failed = subprocess.run(command + ["apply"], env=env | {"FIXTURE_INSTALL_RC": "1"},
                            capture_output=True, text=True, timeout=30)
    assert failed.returncode != 0
    assert git(checkout, "rev-parse", "HEAD") == git(checkout, "rev-parse", "origin/main")
    checked = subprocess.run(command + ["check"], env=env, capture_output=True, text=True, timeout=30)
    status = json.loads(checked.stdout)
    assert status["behind"] and status["pending_installation"], status
    assert "incomplete" in status["reason"]
    retried = subprocess.run(command + ["apply"], env=env, capture_output=True, text=True, timeout=30)
    assert retried.returncode == 0 and json.loads(retried.stdout)["updated"], retried.stderr
    assert calls.read_text().splitlines() == ["engine", "install", "engine", "install", "restart"]
    checked = subprocess.run(command + ["check"], env=env, capture_output=True, text=True, timeout=30)
    status = json.loads(checked.stdout)
    assert not status["behind"] and not status["pending_installation"], status


def test_pending_installation_marker_cannot_overwrite_a_symlink_target(tmp_path):
    checkout, env, _ = source_checkout(tmp_path)
    protected = tmp_path / "unrelated-private-state"
    protected.write_text("preserve this private state")
    marker = checkout / ".git/cindro-update-pending"
    marker.symlink_to(protected)
    result = subprocess.run(["bash", str(checkout / "packaging/update.sh"), "apply"],
                            env=env, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    assert protected.read_text() == "preserve this private state"
