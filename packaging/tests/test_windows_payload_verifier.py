"""Exercise the actual PowerShell payload verifier, including stale helper rejection.

This portable logic test does not claim Windows installation; Windows CI also
compares the staged payload with the real freshly installed/upgraded application.
"""
import os
from pathlib import Path
import shutil
import subprocess

import pytest

REPO = Path(__file__).resolve().parents[2]
PWSH = os.environ.get("CINDRO_TEST_PWSH") or shutil.which("pwsh")
pytestmark = pytest.mark.skipif(not PWSH, reason="PowerShell is not installed")


@pytest.fixture
def payload(tmp_path):
    source = tmp_path / "staged payload"
    installed = tmp_path / "installed payload"
    names = ["jarvisd.exe", "cindro-sidebar.exe", "engine/jarvis-engine.exe", "jarvis-launch.vbs",
             "isolation/sandbox/bootstrap.ps1", "paired-chrome/manifest.json", "paired-chrome/managed.js",
             "outpost/outpost-mcp/outpost-mcp.exe", "engine/_internal/computer_use_mcp/policy.py"]
    names += [f"outpost/agent-bin/outpost-agent-{target}" for target in (
        "linux-amd64", "linux-arm64", "darwin-amd64", "darwin-arm64", "windows-amd64.exe", "windows-386.exe")]
    for name in names:
        file = source / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("current packaged runtime " + name)
    shutil.copytree(source, installed)
    return source, installed


def verify(source, installed):
    return subprocess.run([PWSH, "-NoProfile", "-NonInteractive", "-File",
        str(REPO / "windows/scripts/verify-dist-install.ps1"), "-Payload", str(source), "-Installed", str(installed)],
        capture_output=True, text=True, timeout=30)


def test_complete_install_matches_all_staged_support_files(payload):
    result = verify(*payload)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Verified 15 installed release files" in result.stdout


def test_existing_but_stale_security_helper_is_rejected(payload):
    source, installed = payload
    (installed / "engine/_internal/computer_use_mcp/policy.py").write_text("previous security helper")
    result = verify(source, installed)
    assert result.returncode != 0
    assert "does not match the staged release" in result.stderr


def test_an_incomplete_staged_release_is_not_accepted_as_a_valid_install(payload):
    source, installed = payload
    (source / "outpost/agent-bin/outpost-agent-windows-amd64.exe").unlink()
    result = verify(source, installed)
    assert result.returncode != 0
    assert "missing an Outpost peer agent" in result.stderr
