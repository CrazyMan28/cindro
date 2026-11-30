"""systemd units for E07.02-E07.04: jarvisd Type=notify + WatchdogSec + StartLimit + OnFailure,
the watchdog/backup services and timers. Parsed directly, then (when it can run here)
`systemd-analyze verify --user` with the ExecStart binaries stubbed."""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile

import pytest

from conftest import PKG

UNITS = ["jarvisd.service", "cindro-watchdog.service", "cindro-watchdog.timer",
         "cindro-watchdog-alert.service", "cindro-backup.service", "cindro-backup.timer"]


def parse(name: str) -> dict:
    sections: dict = {}
    cur = None
    for raw in open(os.path.join(PKG, name), encoding="utf-8"):
        line = raw.strip()
        if not line or line.startswith(("#", ";")):
            continue
        if line.startswith("[") and line.endswith("]"):
            cur = sections.setdefault(line[1:-1], {})
            continue
        k, v = line.split("=", 1)
        cur.setdefault(k.strip(), []).append(v.strip())
    return sections


def one(sec: dict, key: str) -> str:
    assert key in sec, f"{key} missing"
    return sec[key][-1]


def test_jarvisd_unit_is_notify_with_watchdog_and_start_limit():
    u = parse("jarvisd.service")
    svc, unit = u["Service"], u["Unit"]
    assert one(svc, "Type") == "notify"
    assert one(svc, "NotifyAccess") == "main"
    assert int(one(svc, "WatchdogSec")) >= 30
    assert one(svc, "Restart") == "on-failure"
    # StartLimit* belong in [Unit] (systemd ignores them in [Service] since v230)
    assert "StartLimitIntervalSec" not in svc and "StartLimitBurst" not in svc
    assert int(one(unit, "StartLimitIntervalSec")) > 0 and int(one(unit, "StartLimitBurst")) >= 3
    # restarts inside the window must be able to hit the burst limit
    assert int(one(svc, "RestartSec")) * int(one(unit, "StartLimitBurst")) < int(one(unit, "StartLimitIntervalSec"))
    assert one(unit, "OnFailure") == "cindro-watchdog-alert.service"
    assert one(svc, "ExecStart") == "%h/.local/bin/jarvisd"


def test_watchdog_and_backup_units():
    w = parse("cindro-watchdog.service")["Service"]
    assert one(w, "Type") == "oneshot" and one(w, "ExecStart").endswith("cindro-watchdog check")
    assert "PYTHONPATH=" in w["Environment"]
    t = parse("cindro-watchdog.timer")["Timer"]
    assert one(t, "OnUnitActiveSec") == "2min"
    a = parse("cindro-watchdog-alert.service")["Service"]
    assert " alert " in one(a, "ExecStart") and "--priority critical" in one(a, "ExecStart")
    b = parse("cindro-backup.service")["Service"]
    assert one(b, "ExecStart").endswith("cindro-backup run")
    bt = parse("cindro-backup.timer")["Timer"]
    assert one(bt, "Persistent") == "true" and one(bt, "OnCalendar").startswith("*-*-*")


def test_install_sh_installs_them():
    text = open(os.path.join(PKG, "install.sh"), encoding="utf-8").read()
    for f in UNITS + ["cindro-watchdog", "cindro-backup"]:
        assert f in text, f"install.sh does not install {f}"


def test_systemd_analyze_verify(tmp_path):
    if not shutil.which("systemd-analyze"):
        pytest.skip("systemd-analyze not available")
    home = tmp_path / "h"
    bindir = home / ".local" / "bin"
    bindir.mkdir(parents=True)
    for b in ("jarvisd", "cindro-watchdog", "cindro-backup"):
        (bindir / b).write_text("#!/bin/sh\n")
        (bindir / b).chmod(0o755)
    units = home / "units"
    units.mkdir()
    for u in UNITS:
        shutil.copy(os.path.join(PKG, u), units / u)
    rt = tempfile.mkdtemp(prefix="rt", dir="/tmp")
    os.chmod(rt, 0o700)
    try:
        p = subprocess.run(["systemd-analyze", "verify", "--user", *[str(units / u) for u in UNITS]],
                           capture_output=True, text=True, timeout=60,
                           env={**os.environ, "HOME": str(home), "XDG_RUNTIME_DIR": rt})
    finally:
        shutil.rmtree(rt, ignore_errors=True)
    out = p.stdout + p.stderr
    if "Failed to initialize manager" in out:
        pytest.skip("systemd-analyze cannot run a user manager here")
    ours = [ln for ln in out.splitlines() if any(ln.startswith(u.split(".")[0]) or u in ln for u in UNITS)]
    assert not ours, "\n".join(ours)
