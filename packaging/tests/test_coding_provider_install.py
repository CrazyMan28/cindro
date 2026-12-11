"""cindro-coding-provider packaging: its systemd --user unit and install.sh's step 6.7
(packaging/coding-provider-install.sh), run for real against a throwaway HOME with a fake
systemctl. The venv install needs pip to reach PyPI (hatchling); skipped when it cannot."""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from conftest import PKG, REPO
from test_units import one, parse

UNIT = "cindro-coding-provider.service"


def test_unit_runs_serve_from_the_venv_link_without_pythonpath():
    u = parse(UNIT)
    svc = u["Service"]
    assert one(svc, "ExecStart") == "/usr/bin/env -u PYTHONPATH %h/.local/bin/cindro-coding-provider serve"
    assert "PYTHONPATH=" in svc["Environment"]
    assert one(svc, "Restart") == "on-failure"
    # `serve` exits 2 when not paired: that must not restart in a loop.
    assert one(svc, "RestartPreventExitStatus") == "2"
    assert "StartLimitBurst" not in svc and int(one(u["Unit"], "StartLimitBurst")) >= 3
    assert one(u["Install"], "WantedBy") == "default.target"


def test_install_sh_runs_the_coding_provider_step():
    text = open(os.path.join(PKG, "install.sh"), encoding="utf-8").read()
    assert '. "${PKG_DIR}/coding-provider-install.sh"' in text
    assert 'install_coding_provider "${REPO_ROOT}" "${BIN_DIR}" "${SYSTEMD_USER_DIR}"' in text
    code = [line for line in open(os.path.join(PKG, "coding-provider-install.sh"), encoding="utf-8")
            if not line.lstrip().startswith("#")]
    assert not any("sudo" in line for line in code)


def run_step(home: Path, calls: Path):
    fakebin = home.parent / "fakebin"
    fakebin.mkdir(exist_ok=True)
    systemctl = fakebin / "systemctl"
    systemctl.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$FIXTURE_CALLS"\n')
    systemctl.chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "XDG_CONFIG_HOME", "XDG_STATE_HOME",
                                                             "CINDRO_CODING_CONFIG", "CINDRO_CODING_STATE")}
    env |= {"HOME": str(home), "FIXTURE_CALLS": str(calls),
            "PATH": f"{fakebin}:{os.path.dirname(sys.executable)}:/usr/bin:/bin"}
    script = '. "$1/packaging/coding-provider-install.sh"; install_coding_provider "$1" "$HOME/.local/bin" ' \
             '"$HOME/.config/systemd/user"'
    return subprocess.run(["bash", "-c", script, "step", str(REPO)], env=env, capture_output=True, text=True,
                          timeout=600)


@pytest.fixture(scope="module")
def installed(tmp_path_factory):
    home = tmp_path_factory.mktemp("coding") / "home"
    home.mkdir()
    calls = home.parent / "calls"
    first = run_step(home, calls)
    if "install failed" in first.stdout:
        pytest.skip("pip could not install coding-workers here (offline?): " + first.stdout[-300:])
    return home, calls, first


def test_unpaired_install_links_the_cli_and_installs_but_never_starts_the_unit(installed):
    home, calls, first = installed
    assert first.returncode == 0, first.stdout + first.stderr
    link = home / ".local/bin/cindro-coding-provider"
    assert link.is_symlink() and os.readlink(link).endswith("/.local/share/jarvis/coding-venv/bin/cindro-coding-provider")
    assert (home / ".config/systemd/user" / UNIT).read_text() == Path(PKG, UNIT).read_text()
    lines = calls.read_text().splitlines() if calls.exists() else []
    assert lines == ["--user daemon-reload"], lines
    assert "not paired yet" in first.stdout
    status = subprocess.run([str(link), "status", "--json"], capture_output=True, text=True, timeout=60,
                            env={"HOME": str(home), "PATH": "/usr/bin:/bin"})
    assert status.returncode == 0, status.stderr
    assert json.loads(status.stdout)["paired"] is False
    # The SDK was staged into the venv: the provider does not depend on this checkout.
    venv_python = home / ".local/share/jarvis/coding-venv/bin/python3"
    sdk = subprocess.run([str(venv_python), "-I", "-c", "import computer_use_mcp.device_provider as m; print(m.__file__)"],
                         capture_output=True, text=True, timeout=60)
    assert sdk.returncode == 0 and str(home) in sdk.stdout, sdk.stderr


def test_paired_reinstall_enables_and_restarts_the_unit(installed):
    home, calls, _ = installed
    config = home / ".config/cindro-coding"
    config.mkdir(parents=True, exist_ok=True)
    (config / "config.json").write_text(json.dumps({"device_id": "dev_1", "url": "ws://core:8796/device/ws"}))
    (config / "provider-key.pem").write_text("key")
    calls.unlink(missing_ok=True)
    again = run_step(home, calls)
    assert again.returncode == 0, again.stdout + again.stderr
    assert calls.read_text().splitlines() == ["--user daemon-reload", f"--user enable {UNIT}", f"--user restart {UNIT}"]
    assert (home / ".local/bin/cindro-coding-provider").is_symlink()


def test_shellcheck_clean():
    if not shutil.which("shellcheck"):
        pytest.skip("shellcheck not installed")
    p = subprocess.run(["shellcheck", "-x", "packaging/coding-provider-install.sh"], cwd=REPO,
                       capture_output=True, text=True)
    assert p.returncode == 0, p.stdout
