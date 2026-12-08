"""Tests for the cindro-core installer and its helpers (E03).

    env -u PYTHONPATH python3 -m pytest packaging/tests -q

Everything runs against sandboxes: the installer gets CINDRO_ROOT (a temp
prefix) and fake system commands (packaging/tests/fakes.sh); the host flow
talks HTTP to an in-process fake Proxmox API (FakePve from
proxmox-mcp/tests/test_provision.py); cindro-pair talks to an in-process fake
Contract A WebSocket. Nothing touches this machine, a real Proxmox host or a
real daemon. scripts/installer_idempotency.sh is the readable end-to-end version
of the fail/resume/no-op flow; these tests cover the edges.
"""

from __future__ import annotations

import base64
import hashlib
import importlib.machinery
import importlib.util
import json
import os
import re
import shlex
import shutil
import socket
import sqlite3
import stat
import struct
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
INSTALLER = REPO / "packaging" / "cindro-core-install.sh"
FAKES = REPO / "packaging" / "tests" / "fakes.sh"
CORE = REPO / "packaging" / "cindro-core"
# appended (not prepended): packaging/tests/conftest.py must stay the `conftest` E07's tests import
sys.path.append(str(REPO / "proxmox-mcp"))
sys.path.append(str(REPO / "proxmox-mcp" / "tests"))
from test_provision import FakePve  # noqa: E402


def load(name: str, path: Path):
    # SourceFileLoader: also works for the extensionless scripts (cindro-watchdog, cindro-backup)
    loader = importlib.machinery.SourceFileLoader(name, str(path))
    spec = importlib.util.spec_from_loader(name, loader)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def sh(script: str, **kw) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=120, **kw)


@pytest.fixture()
def box(tmp_path):
    """A sandbox: root/, fakebin/, state/ (the fakes' machine state)."""
    root, fb, st = tmp_path / "root", tmp_path / "fakebin", tmp_path / "state"
    (root / "etc").mkdir(parents=True)
    (root / "proc").mkdir()
    (root / "etc" / "os-release").write_text('ID=fedora\nVERSION_ID=44\nVARIANT_ID=kde\nPRETTY_NAME="Fedora Linux 44 (KDE)"\n')
    (root / "proc" / "cpuinfo").write_text("flags\t\t: fpu sse4_2 popcnt\n")
    r = sh(f'. "{FAKES}"; cindro_make_fakes "{fb}" "{st}"')
    assert r.returncode == 0, r.stderr
    img = tmp_path / "Cindro-0.9.9-x86_64.AppImage"
    img.write_text('#!/usr/bin/env bash\n[ "$1" = --appimage-extract ] || exit 2\n'
                   'mkdir -p squashfs-root/usr/bin; printf "#!/bin/sh\\n" > squashfs-root/usr/bin/jarvisd; '
                   'chmod +x squashfs-root/usr/bin/jarvisd\n')
    img.chmod(0o755)
    # The official Node.js tarball the installer pins, as a local fixture (no network).
    node_src = tmp_path / "node-src" / "node-v24.23.0-linux-x64" / "bin"
    node_src.mkdir(parents=True)
    (node_src / "node").write_text('#!/bin/sh\n[ "$1" = --version ] && echo v24.23.0\n')
    (node_src / "node").chmod(0o755)
    node_tar = tmp_path / "node-v24.23.0-linux-x64.tar.xz"
    subprocess.run(["tar", "-C", str(tmp_path / "node-src"), "-cJf", str(node_tar), "node-v24.23.0-linux-x64"], check=True)
    node_sum = hashlib.sha256(node_tar.read_bytes()).hexdigest()
    return {"tmp": tmp_path, "root": root, "fb": fb, "st": st, "img": img,
            "node_tar": node_tar, "node_sum": node_sum}


def install(box, *args, answer="n", env_extra=None, role="vm"):
    tty = box["tmp"] / "tty"
    tty.write_text(answer + "\n")
    env = {"HOME": str(box["tmp"]), "PATH": f"{box['fb']}:/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8",
           "CINDRO_ROOT": str(box["root"]), "CINDRO_TTY": str(tty),
           "CINDRO_USER": os.environ.get("USER") or subprocess.check_output(["id", "-un"], text=True).strip(),
           "CINDRO_GROUP": subprocess.check_output(["id", "-gn"], text=True).strip(),
           "CINDRO_NODE_TARBALL": str(box["node_tar"]), "CINDRO_NODE_SHA256": box["node_sum"],
           # the guard must run the fake CLI directly, never a Node.js on the test host
           "CINDRO_GUARD_NODE": ""}
    env.update(env_extra or {})
    cmd = ["bash", str(INSTALLER)]
    if role:
        cmd += ["--role", role]
    if role == "vm":
        cmd += ["--appimage", str(box["img"]), "--skip", "pairing"]
    r = subprocess.run(cmd + list(args), capture_output=True, text=True, env=env, timeout=300)
    return r.returncode, r.stdout + r.stderr


def calls(box) -> list[str]:
    return (box["st"] / "calls.log").read_text().splitlines()


def changes(box) -> list[str]:
    return [c for c in calls(box) if c.startswith("CHANGE")]


# =========================================================================== shellcheck

SHELL_SCRIPTS = [INSTALLER, CORE / "claude-guard.sh", CORE / "headless-desktop.sh", FAKES,
                 REPO / "packaging" / "atomic-install.sh", REPO / "packaging" / "install.sh",
                 REPO / "packaging" / "update.sh", REPO / "packaging" / "build-appimage.sh",
                 REPO / "packaging" / "check-glibc-baseline.sh", REPO / "packaging" / "appimage-distro-smoke.sh",
                 REPO / "scripts" / "installer_idempotency.sh", REPO / "scripts" / "server_claude_guard_check.sh"]


@pytest.mark.skipif(not __import__("shutil").which("shellcheck"), reason="shellcheck not installed")
def test_shellcheck_clean():
    r = subprocess.run(["shellcheck", "-x", *map(str, SHELL_SCRIPTS)], capture_output=True, text=True, cwd=REPO)
    assert r.returncode == 0, r.stdout


def test_bash_syntax():
    for f in [*SHELL_SCRIPTS, REPO / "packaging" / "bootstrap-install.sh"]:
        r = subprocess.run(["bash", "-n", str(f)], capture_output=True, text=True)
        assert r.returncode == 0, (f, r.stderr)


# =========================================================================== VM side

def test_full_run_then_noop(box):
    rc, out = install(box)
    assert rc == 0, out
    assert "CINDRO_INSTALL_RESULT role=vm changed=" in out and "failed=none" in out
    first = changes(box)
    assert any("tailscale up --hostname=cindro-core --advertise-tags=tag:cindro-core" in c for c in first)
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box)
    assert rc == 0 and "changed=0 failed=none" in out and changes(box) == []


def test_installer_supports_restrictive_umask(box):
    previous = os.umask(0o077)
    try:
        rc, out = install(box)
    finally:
        os.umask(previous)
    assert rc == 0, out
    marker = box["root"] / "opt/cindro/app/.cindro-version"
    assert stat.S_IMODE(marker.stat().st_mode) == 0o644
    rc, out = install(box)
    assert rc == 0 and "changed=0 failed=none" in out


def runtime_image(box, *, damaged=False, version="0.12.169"):
    """An extractable package fixture with REAL versioned Core support files."""
    runtime = load("core_runtime_inventory", REPO / "packaging/core-runtime.py")
    source = box["tmp"] / "release-source"
    for relative in runtime.FILES:
        target = source / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(REPO / relative, target)
    # This valid release intentionally differs from the installer's checkout:
    # updates must use the package's support files rather than that checkout.
    guard = source / "packaging/cindro-core/claude-guard.sh"
    guard.write_text(guard.read_text() + "\n# versioned-release-guard\n")
    unit = source / "packaging/cindro-core/units/cindro-jarvisd.service"
    unit.write_text(unit.read_text() + "\n# versioned-release-unit\n")
    payload = box["tmp"] / "release-payload"
    (payload / "usr/bin").mkdir(parents=True)
    daemon = payload / "usr/bin/jarvisd"
    daemon.write_text("#!/bin/sh\n# packaged-new-daemon\n")
    daemon.chmod(0o755)
    bundle = payload / "usr/share/cindro/runtime"
    runtime.stage(source, bundle, version)
    if damaged:
        (bundle / "packaging/cindro-core/desktop-sandbox.py").unlink()
    image = box["tmp"] / f"Cindro-{version}-x86_64.AppImage"
    image.write_text("#!/usr/bin/env bash\n[ \"$1\" = --appimage-extract ] || exit 2\n"
                     "mkdir -p squashfs-root\ncp -a " + shlex.quote(str(payload)) + "/. squashfs-root/\n")
    image.chmod(0o755)
    return image


def test_update_refreshes_release_helpers_units_and_preserves_security_state(box):
    rc, out = install(box)
    assert rc == 0, out
    app = box["root"] / "opt/cindro/app"
    previous_app = app.resolve()
    (previous_app / "obsolete-helper").write_text("old payload only")
    config = box["root"] / "srv/cindro/state/config"
    protected = {
        "admin/admin_token": "independent-admin-token",
        "secrets.json": '{"security_reviewer":"encrypted-fixture"}',
        "policy_v2.json": '{"mode":"Ask","explicit_deny":"backups"}',
        "judge.json": '{"profile":{"provider":"openai","model":"reviewer-fixture"}}',
        "trust_policies.json": '{"explicit_restriction":"retain"}',
        "constitution.json": '{"never_allow":"disclose credentials"}',
        "device_identity": "paired-device-fixture",
    }
    for relative, content in protected.items():
        path = config / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        path.chmod(0o600)
    state = box["root"] / "srv/cindro/state/data"
    state.mkdir(exist_ok=True)
    database = state / "conversations.db"
    database.write_bytes(b"existing conversations, permissions and audit fixture")
    image = runtime_image(box)
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, "--update", "--appimage", str(image))
    assert rc == 0 and "failed=none" in out, out
    assert previous_app != app.resolve() and previous_app.exists()
    assert not (app / "obsolete-helper").exists()
    assert "packaged-new-daemon" in (app / "usr/bin/jarvisd").read_text()
    assert "versioned-release-guard" in (box["root"] / "opt/cindro/bin/claude-guard").read_text()
    assert "versioned-release-unit" in (box["root"] / "etc/systemd/system/cindro-jarvisd.service").read_text()
    assert [c for c in changes(box) if " restart " in c] == [
        "CHANGE systemctl restart cindro-jarvisd.service cindro-outpost.service"]
    for relative, content in protected.items():
        path = config / relative
        assert path.read_text() == content
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert database.read_bytes() == b"existing conversations, permissions and audit fixture"
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, "--appimage", str(image))
    assert rc == 0 and "changed=0 failed=none" in out and changes(box) == [], out


def test_incomplete_release_is_refused_before_replacing_the_active_tree(box):
    assert install(box)[0] == 0
    app = box["root"] / "opt/cindro/app"
    previous = app.resolve()
    image = runtime_image(box, damaged=True)
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, "--update", "--appimage", str(image))
    assert rc == 1 and "failed=app" in out, out
    assert "Core runtime file missing or changed" in out
    assert app.resolve() == previous
    assert not any(" restart " in c for c in changes(box))


def test_failed_runtime_restart_is_retried_on_resume(box):
    assert install(box)[0] == 0
    image = runtime_image(box)
    rc, out = install(box, "--update", "--appimage", str(image), env_extra={"FAKE_RESTART_FAIL": "1"})
    assert rc == 1 and "failed=services" in out, out
    app = (box["root"] / "opt/cindro/app").resolve()
    state = box["root"] / "var/lib/cindro/install.state"
    assert "runtime.restart=pending" in state.read_text()
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, "--appimage", str(image))
    assert rc == 0 and "failed=none" in out, out
    assert (box["root"] / "opt/cindro/app").resolve() == app
    assert "runtime.restart=done" in state.read_text()
    assert "CHANGE systemctl restart cindro-jarvisd.service cindro-outpost.service" in changes(box)


def test_upgrade_restarts_a_still_running_outpost_when_core_was_stopped(box):
    assert install(box)[0] == 0
    image = runtime_image(box)
    (box["st"] / "active-cindro-jarvisd.service").unlink()
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, "--update", "--appimage", str(image),
                      "--only", "app", "--only", "support-files", "--only", "units", "--only", "services")
    assert rc == 0, out
    assert [row for row in changes(box) if " restart " in row] == [
        "CHANGE systemctl restart cindro-outpost.service"]
    assert "runtime.restart=done" in (box["root"] / "var/lib/cindro/install.state").read_text()


def test_source_upgrade_stages_support_from_the_compiled_checkout(box):
    assert install(box)[0] == 0
    runtime_image(box)
    source = box["tmp"] / "release-source"
    binary = source / "build/daemon/jarvisd"
    binary.parent.mkdir(parents=True)
    binary.write_text("#!/bin/sh\n# source-build-fixture\n")
    binary.chmod(0o755)
    cmake = box["fb"] / "cmake"
    cmake.write_text("#!/bin/sh\nexit 0\n")
    cmake.chmod(0o755)
    rc, out = install(box, "--update", "--source", str(source))
    assert rc == 0, out
    assert "versioned-release-guard" in (box["root"] / "opt/cindro/bin/claude-guard").read_text()
    app = box["root"] / "opt/cindro/app"
    assert (app / "usr/share/cindro/runtime/runtime-manifest.json").is_file()


@pytest.mark.parametrize("release", ["v0.12.169", "latest"])
def test_manifest_version_survives_renamed_downloads_and_release_tag_prefix(box, release):
    assert install(box)[0] == 0
    image = runtime_image(box)
    renamed = image.with_name("downloaded-app.AppImage")
    image.rename(renamed)
    options = ("--appimage", str(renamed), "--release", release,
               "--only", "app", "--only", "support-files", "--only", "units", "--only", "services")
    rc, out = install(box, "--update", *options)
    assert rc == 0, out
    assert (box["root"] / "opt/cindro/app/.cindro-version").read_text().strip() == "0.12.169"
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, *options)
    assert rc == 0 and "changed=0 failed=none" in out and changes(box) == [], out


def test_every_step_is_printed_before_it_runs(box):
    rc, out = install(box, "--dry-run")
    steps = re.findall(r"^\[(\d+)/(\d+)\] ([a-z-]+) — ", out, re.M)
    listed = install(box, "--list-steps")[1].split()
    assert [s[2] for s in steps] == listed and len(listed) == 18
    assert all(int(n) == i + 1 and t == "18" for i, (n, t, _) in enumerate(steps))


def test_refuses_non_fedora(box):
    (box["root"] / "etc" / "os-release").write_text("ID=ubuntu\nVERSION_ID=24.04\nPRETTY_NAME=Ubuntu\n")
    rc, out = install(box)
    assert rc == 1 and "targets Fedora KDE" in out and "failed=vm-preflight" in out
    assert changes(box) == []          # the preflight stops before anything changes


def test_refuses_kvm64_cpu(box):
    (box["root"] / "proc" / "cpuinfo").write_text("flags\t\t: fpu sse sse2\n")   # what kvm64 shows
    rc, out = install(box)
    assert rc == 1 and "set the Proxmox VM CPU type to 'host'" in out and changes(box) == []


def test_old_fedora_refused(box):
    (box["root"] / "etc" / "os-release").write_text("ID=fedora\nVERSION_ID=41\nPRETTY_NAME=Fedora 41\n")
    rc, out = install(box)
    assert rc == 1 and "older than 43" in out


def test_cindro_user_created_as_system_nologin(box):
    rc, out = install(box, "--only", "cindro-user", env_extra={"CINDRO_USER": "cindro-e03-test"})
    assert rc == 0, out
    ua = [c for c in changes(box) if c.startswith("CHANGE useradd")]
    assert ua == ["CHANGE useradd --system --user-group --home-dir /srv/cindro/state/home --no-create-home "
                  "--shell /usr/sbin/nologin --comment cindro-core services cindro-e03-test"]


def test_status_and_reset(box):
    install(box, env_extra={"FAKE_TS_FAIL": "1"})
    rc, out = install(box, "--status")
    assert rc == 0 and re.search(r"tailscale\s+failed ", out) and re.search(r"units\s+done ", out)
    rc, out = install(box, "--reset")
    assert rc == 0 and not (box["root"] / "var/lib/cindro/install.state").exists()
    assert (box["root"] / "opt/cindro/bin/claude-guard").exists()   # reset forgets progress, keeps files


def test_config_keeps_user_settings(box):
    cfg = box["root"] / "srv/cindro/state/config"
    cfg.mkdir(parents=True)
    (cfg / "config.toml").write_text('default_brain = "api"\nrole = "client"\n')
    rc, out = install(box, "--only", "config")
    text = (cfg / "config.toml").read_text()
    assert rc == 0, out
    assert 'default_brain = "api"' in text                    # yours stays
    assert text.count("role =") == 1 and 'role = "server"' in text
    assert stat.S_IMODE((cfg / "config.toml").stat().st_mode) == 0o600


def test_claude_login_question_only_once_and_opt_in_later(box):
    rc, out = install(box)
    assert "Sign in the server's Claude subscription now" in out
    rc, out = install(box)
    assert "Sign in the server's Claude subscription now" not in out   # 'later' is remembered
    rc, out = install(box, "--only", "claude-login", answer="n")
    assert "Sign in the server's Claude subscription now" in out       # asked again when you ask for it


def test_no_claude_flag_installs_no_claude(box):
    rc, out = install(box, "--no-claude")
    assert rc == 0, out
    assert not (box["root"] / "opt/cindro/claude-code-2.1.112").exists()
    assert not any("claude-code" in c for c in changes(box))


def _unit(path: Path) -> dict:
    sec, cur = {}, None
    for raw in path.read_text().splitlines():
        ln = raw.strip()
        if not ln or ln.startswith(("#", ";")):
            continue
        if ln.startswith("[") and ln.endswith("]"):
            cur = sec.setdefault(ln[1:-1], {})
            continue
        k, v = ln.split("=", 1)
        cur.setdefault(k.strip(), []).append(v.strip())
    return sec


def test_units_are_system_units_for_the_cindro_user():
    for u in (CORE / "units").glob("*.service"):
        text = "\n".join(ln for ln in u.read_text().splitlines() if not ln.lstrip().startswith("#"))
        assert "User=cindro" in text and "User=root" not in text, u.name
        assert "%h" not in text and "--user" not in text, u.name   # system units, not user units
    for u in ("cindro-jarvisd.service", "cindro-outpost.service", "cindro-desktop@.service"):
        assert "WantedBy=multi-user.target" in (CORE / "units" / u).read_text(), u   # up at boot, nobody logged in
    j = (CORE / "units" / "cindro-jarvisd.service").read_text()
    for need in ("JARVIS_CONFIG_DIR=/srv/cindro/state/config", "JARVIS_DATA_DIR=/srv/cindro/state/data",
                 "JARVIS_ROLE=server", "RuntimeDirectory=cindro", "XDG_RUNTIME_DIR=/run/cindro",
                 "PATH=/opt/cindro/bin:"):
        assert need in j, need


def test_cindro_jarvisd_carries_e07_settings_like_the_user_unit():
    """Same E07.02 contract as packaging/jarvisd.service (test_units.py): notify, watchdog,
    StartLimit in [Unit], OnFailure alert -- for the SYSTEM unit."""
    u = _unit(CORE / "units" / "cindro-jarvisd.service")
    svc, unit = u["Service"], u["Unit"]
    assert svc["Type"] == ["notify"] and svc["NotifyAccess"] == ["main"]
    assert int(svc["WatchdogSec"][-1]) >= 30 and svc["Restart"] == ["on-failure"]
    assert "StartLimitBurst" not in svc and "StartLimitIntervalSec" not in svc
    assert int(unit["StartLimitBurst"][-1]) >= 3
    assert int(svc["RestartSec"][-1]) * int(unit["StartLimitBurst"][-1]) < int(unit["StartLimitIntervalSec"][-1])
    assert unit["OnFailure"] == ["cindro-watchdog-alert.service"]
    assert (CORE / "units" / "cindro-watchdog-alert.service").exists()
    # the notifying process must be the main PID: env execs jarvisd in place
    assert svc["ExecStart"][-1].startswith("/usr/bin/env ") and svc["ExecStart"][-1].endswith("/usr/bin/jarvisd")


def test_watchdog_and_backup_system_units():
    w = _unit(CORE / "units" / "cindro-watchdog.service")["Service"]
    assert w["ExecStart"] == ["/opt/cindro/bin/cindro-watchdog check"]
    env = w["Environment"]
    for need in ("CINDRO_WATCHDOG_SCOPE=system", "CINDRO_WATCHDOG_UNIT=cindro-jarvisd.service",
                 "JARVIS_CONFIG_DIR=/srv/cindro/state/config", "JARVIS_DATA_DIR=/srv/cindro/state/data"):
        assert need in env, need
    b = _unit(CORE / "units" / "cindro-backup.service")["Service"]
    assert b["ExecStart"] == ["/opt/cindro/bin/cindro-backup run"]
    assert "CINDRO_BACKUP_DIR=/srv/cindro/backups" in b["Environment"]
    assert "JARVIS_CONFIG_DIR=/srv/cindro/state/config" in b["Environment"]
    rules = (CORE / "50-cindro-watchdog.rules").read_text()
    assert 'subject.user == "cindro"' in rules and '"cindro-jarvisd.service"' in rules
    assert "stop" not in rules.replace("restart", "")       # start/restart/reset-failed only


def test_installer_installs_the_e07_units_and_timers():
    text = INSTALLER.read_text()
    for need in ("packaging/cindro-watchdog.timer", "packaging/cindro-backup.timer",
                 "units/cindro-watchdog.service", "units/cindro-backup.service",
                 "units/cindro-watchdog-alert.service", "50-cindro-watchdog.rules",
                 "packaging/cindro-watchdog $OPT/bin/cindro-watchdog", "packaging/cindro-backup $OPT/bin/cindro-backup",
                 "cindro-watchdog.timer cindro-backup.timer", '"$CONFIG_DIR/admin 0700 USER"', "age polkit"):
        assert need in text, need


def test_watchdog_and_backup_honor_jarvis_config_dir(tmp_path, monkeypatch):
    for name in ("cindro-watchdog", "cindro-backup"):
        mod = load(name.replace("-", "_") + "_cfg", REPO / "packaging" / name)
        monkeypatch.setenv("HOME", str(tmp_path / "h"))
        monkeypatch.delenv("JARVIS_CONFIG_DIR", raising=False)
        assert mod.config_dir() == str(tmp_path / "h" / ".config" / "jarvis")
        monkeypatch.setenv("JARVIS_CONFIG_DIR", "/srv/cindro/state/config")
        assert mod.config_dir() == "/srv/cindro/state/config"
    wd = load("cindro_watchdog_scope", REPO / "packaging" / "cindro-watchdog")
    monkeypatch.delenv("CINDRO_WATCHDOG_SCOPE", raising=False)
    assert wd.systemctl() == ["systemctl", "--user"]
    monkeypatch.setenv("CINDRO_WATCHDOG_SCOPE", "system")
    assert wd.systemctl() == ["systemctl"]


def test_tailnet_acl_template_parses_and_scopes_ports():
    text = (REPO / "packaging" / "tailnet-acl.hujson").read_text()
    stripped = "\n".join(re.sub(r"(^|\s)//.*$", "", ln) for ln in text.splitlines())
    doc = json.loads(stripped)
    assert doc["tagOwners"]["tag:cindro-core"]
    dsts = [d for a in doc["acls"] for d in a["dst"]]
    assert dsts == ["tag:cindro-core:8796,8798,22"]
    assert not any(a["src"] in (["*"], ["autogroup:member"]) for a in doc["acls"])


# =========================================================================== headless desktop

def test_headless_desktop_selftest_with_fake_sway(box):
    env = dict(os.environ, PATH=f"{box['fb']}:/usr/bin:/bin", CINDRO_SWAY_CONF=str(CORE / "sway-headless.conf"))
    r = subprocess.run(["bash", str(CORE / "headless-desktop.sh"), "selftest"], capture_output=True, text=True,
                       env=env, timeout=60)
    assert r.returncode == 0, r.stdout + r.stderr
    rep = json.loads(r.stdout.strip().splitlines()[-1])
    assert rep["ok"] and rep["output"] == "HEADLESS-1" and rep["screenshot_bytes"] > 0


def test_headless_desktop_fails_when_sway_never_comes_up(box, tmp_path):
    (box["fb"] / "sway").write_text("#!/usr/bin/env bash\nexit 1\n")
    env = dict(os.environ, PATH=f"{box['fb']}:/usr/bin:/bin", CINDRO_SWAY_CONF=str(CORE / "sway-headless.conf"))
    r = subprocess.run(["bash", str(CORE / "headless-desktop.sh"), "selftest"], capture_output=True, text=True,
                       env=env, timeout=60)
    assert r.returncode == 1 and '"ok":false' in r.stdout


# =========================================================================== host side, fake PVE API

class _PveHttp:
    def __init__(self, fake):
        self.fake = fake

        outer = self

        class H(BaseHTTPRequestHandler):
            def _go(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(n) if n else None
                status, raw = outer.fake(self.command, f"http://x{self.path}", dict(self.headers), body)
                self.send_response(status)
                self.end_headers()
                self.wfile.write(raw)
            do_GET = do_POST = do_PUT = _go

            def log_message(self, *a):
                pass
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_port}/api2/json"


def _host_box(box):
    (box["root"] / "etc" / "pve").mkdir(parents=True)
    st, fb = box["st"], box["fb"]
    stubs = {
        "pveversion": 'echo "pve-manager/9.1.1/x (running kernel: 6.17)"',
        "nproc": 'echo 8',
        "pveum": f'''ST={st}
case "$*" in
  "user token list cindro@pve --output-format json") [ -e $ST/pve-token ] && echo '[{{"tokenid":"provision"}}]' || echo '[]' ;;
  "role list --output-format json") [ -e $ST/pve-role ] && echo '[{{"roleid":"CindroProvision"}}]' || echo '[]' ;;
  "user list --output-format json") [ -e $ST/pve-user ] && echo '[{{"userid":"cindro@pve"}}]' || echo '[]' ;;
  "role add"*) echo "CHANGE pveum $*" >> $ST/calls.log; touch $ST/pve-role ;;
  "user add"*) echo "CHANGE pveum $*" >> $ST/calls.log; touch $ST/pve-user ;;
  "user token add"*) echo "CHANGE pveum $*" >> $ST/calls.log; touch $ST/pve-token
                    echo '{{"full-tokenid":"cindro@pve!provision","value":"0b9e5c7e-1111-2222-3333-444455556666"}}' ;;
  "user token remove"*) rm -f $ST/pve-token ;;
  *) echo "CHANGE pveum $*" >> $ST/calls.log ;;
esac''',
        "pvesh": 'echo \'{"content":"iso,vztmpl,backup"}\'',
        "pvesm": f'echo "CHANGE pvesm $*" >> {st}/calls.log',
        "curl": f'''out=""; while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done
echo "CHANGE curl -> $out" >> {st}/calls.log; printf 'fedora-kde-image' > "$out"''',
        "ssh-keygen": f'''f=""; while [ $# -gt 0 ]; do [ "$1" = -f ] && f="$2"; shift; done
echo "CHANGE ssh-keygen" >> {st}/calls.log; echo key > "$f"; echo "ssh-ed25519 AAAAfake cindro" > "$f.pub"''',
        "scp": f'echo "scp $*" >> {st}/calls.log',
        "ssh": f'''case "$*" in *" true") exit 0 ;; esac
echo "ssh $*" >> {st}/calls.log
if [ -e {st}/vm-installed ]; then echo "CINDRO_INSTALL_RESULT role=vm changed=0 failed=none";
else touch {st}/vm-installed; echo "CINDRO_INSTALL_RESULT role=vm changed=17 failed=none"; fi''',
    }
    for name, body in stubs.items():
        p = fb / name
        p.write_text("#!/usr/bin/env bash\n" + body + "\n")
        p.chmod(0o755)


def test_host_flow_through_the_api_token_then_noop(box):
    _host_box(box)
    image_sha = hashlib.sha256(b"fedora-kde-image").hexdigest()
    fake = FakePve(image=False, agent_ifaces=[
        {"name": "eth0", "ip-addresses": [{"ip-address-type": "ipv4", "ip-address": "192.168.1.60"}]}])
    # the volume appears once the installer has downloaded it into <root>/var/lib/vz/import
    imp = box["root"] / "var/lib/vz/import"
    orig_route = fake.route

    def route(method, path, p):
        if path == "/nodes/pve/storage/local/content":
            return 200, [{"volid": f"local:import/{f.name}"} for f in imp.glob("*.qcow2")] if imp.exists() else []
        return orig_route(method, path, p)
    fake.route = route
    api = _PveHttp(fake)
    env = {"CINDRO_PVE_API": api.url}
    args = ["--image-url", "https://example.test/fedora-kde.qcow2", "--image-sha256", image_sha]

    rc, out = install(box, *args, answer="y", role=None, env_extra=env)
    assert rc == 0, out
    assert "role: host" in out and "Make these changes to the Proxmox host? [y/N]" in out
    vm = [v for v in fake.vms.values() if v["name"] == "cindro-core"]
    assert len(vm) == 1 and vm[0]["status"] == "running"
    cfg = fake.configs[vm[0]["vmid"]]
    assert cfg["cpu"] == "host" and cfg["cores"] == "4" and cfg["memory"] == "12288"
    # token auth only, after the one root bootstrap step
    assert all(h.get("Authorization", "").startswith("PVEAPIToken=cindro@pve!provision=") for *_, h in fake.requests)
    tok = box["root"] / "root/.config/cindro/pve-token.json"
    assert stat.S_IMODE(tok.stat().st_mode) == 0o600
    assert "0b9e5c7e" not in (box["root"] / "var/log/cindro-core-install.log").read_text()   # secret never logged
    assert "inside the VM: changed=17" in out
    privs = [c for c in changes(box) if c.startswith("CHANGE pveum role add")][0]
    assert "VM.GuestAgent.Audit" in privs and "Sys.Modify" not in privs and "Permissions.Modify" not in privs

    # second run: asks nothing, changes nothing on the host or in the VM
    writes_before = list(fake.writes)
    (box["st"] / "calls.log").write_text("")
    rc, out = install(box, *args, answer="", role=None, env_extra=env)
    assert rc == 0, out
    assert "[y/N]" not in out
    assert "CINDRO_INSTALL_RESULT role=host changed=0 failed=none" in out
    assert changes(box) == [] and fake.writes == writes_before


def test_host_never_modifies_an_existing_vm_with_wrong_cpu(box):
    _host_box(box)
    (box["st"] / "pve-token").touch()
    tok = box["root"] / "root/.config/cindro"
    tok.mkdir(parents=True)
    (tok / "pve-token.json").write_text(json.dumps({"token_id": "cindro@pve!provision", "secret": "s3cret"}))
    (tok / "pve-token.json").chmod(0o600)
    fake = FakePve(vms=[{"vmid": 130, "name": "cindro-core", "cpu": "kvm64", "status": "running"}])
    api = _PveHttp(fake)
    rc, out = install(box, "--template-vmid", "9000", answer="y", role=None, env_extra={"CINDRO_PVE_API": api.url})
    assert rc == 1 and "CPU type" in out and "failed=host-confirm" in out
    assert fake.writes == []            # it reported the problem; it did not "fix" someone's VM


# =========================================================================== cindro-pair

def _ws_server(handler):
    """Tiny RFC 6455 server: one client, text frames, calls handler(method, params)."""
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    seen = {}

    def serve():
        c, _ = srv.accept()
        req = b""
        while b"\r\n\r\n" not in req:
            req += c.recv(4096)
        seen["path"] = req.split(b" ", 2)[1].decode()
        key = re.search(rb"Sec-WebSocket-Key: (\S+)", req).group(1)
        acc = base64.b64encode(hashlib.sha1(key + b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest())
        c.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  b"Sec-WebSocket-Accept: " + acc + b"\r\n\r\n")
        c.sendall(_frame(json.dumps({"v": 1, "event": "hello", "data": {}})))   # an unsolicited event first
        while True:
            hdr = c.recv(2)
            if len(hdr) < 2 or hdr[0] & 0x0F == 0x8:
                break
            n = hdr[1] & 0x7F
            if n == 126:
                n = struct.unpack("!H", c.recv(2))[0]
            mask = c.recv(4)
            data = b""
            while len(data) < n:
                data += c.recv(n - len(data))
            msg = json.loads(bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
            ok, res = handler(msg["method"], msg.get("params", {}))
            reply = {"v": 1, "id": msg["id"], "ok": ok}
            reply["result" if ok else "error"] = res
            c.sendall(_frame(json.dumps(reply)))
        c.close()
    threading.Thread(target=serve, daemon=True).start()
    return srv.getsockname()[1], seen


def _frame(text: str) -> bytes:
    data = text.encode()
    hdr = struct.pack("!BB", 0x81, len(data)) if len(data) < 126 else struct.pack("!BBH", 0x81, 126, len(data))
    return hdr + data


def test_cindro_pair_prints_laptop_one_liner_and_phone_code(tmp_path):
    pair = load("cindro_pair", CORE / "cindro-pair.py")

    def handler(method, params):
        if method == "devices.pair_start":
            return True, {"code": "482913", "payload": "cindro://pair?h=cindro-core:8796&c=482913&fp=ab12",
                          "expires_at": 4102444800000}
        if method == "outpost.pair_start":
            assert params == {"name": "laptop", "os_hint": "linux"}
            return True, {"pairing_code": "771204", "install_cmd_linux": "curl -fsSL http://100.64.0.7:8798/pair/x/sh | bash",
                          "install_cmd_windows": "irm http://100.64.0.7:8798/pair/x/ps1 -OutFile x.ps1; & x.ps1"}
        return False, {"code": "bad_method", "message": method}
    port, seen = _ws_server(handler)
    cfg = tmp_path / "cfg"
    (cfg / "admin").mkdir(parents=True)
    (cfg / "control_token").write_text("engine-tok\n")          # E44 engine token: never used for pairing
    (cfg / "admin" / "admin_token").write_text("tok-123\n")
    (cfg / "config.toml").write_text(f"control_port = {port}\n")
    out = subprocess.run([sys.executable, str(CORE / "cindro-pair.py"), "--config-dir", str(cfg)],
                         capture_output=True, text=True, timeout=30, env=dict(os.environ, PATH="/usr/bin:/bin"))
    assert out.returncode == 0, out.stderr
    assert seen["path"] == "/control/ws?token=tok-123"
    assert "curl -fsSL http://100.64.0.7:8798/pair/x/sh | bash" in out.stdout
    assert "Or type the code: 482913" in out.stdout
    assert pair.MiniWs  # module imports cleanly as a library too


def test_cindro_pair_reports_outpost_down_but_still_pairs_the_phone(tmp_path):
    def handler(method, params):
        if method == "devices.pair_start":
            return True, {"code": "000111", "payload": "p", "expires_at": 0}
        return False, {"code": "outpost_unreachable", "message": "outpost-mcp (:8798) unreachable"}
    port, _ = _ws_server(handler)
    cfg = tmp_path / "cfg"
    (cfg / "admin").mkdir(parents=True)
    (cfg / "admin" / "admin_token").write_text("t\n")
    (cfg / "config.toml").write_text(f"control_port = {port}\n")
    out = subprocess.run([sys.executable, str(CORE / "cindro-pair.py"), "--config-dir", str(cfg), "--json"],
                         capture_output=True, text=True, timeout=30)
    res = json.loads(out.stdout)
    assert out.returncode == 0 and res["phone"]["code"] == "000111"
    assert "outpost_unreachable" in res["laptop"]["error"]


def test_cindro_pair_mints_provider_code_without_legacy_enrollment(tmp_path):
    fingerprint = "a" * 64

    def handler(method, params):
        assert method == "devices.pair_start" and params == {"role": "provider"}
        return True, {"code": "042913", "payload": "jarvis://pair?host=core:8796", "provider_fingerprint": fingerprint}

    port, _ = _ws_server(handler)
    cfg = tmp_path / "cfg"
    (cfg / "admin").mkdir(parents=True)
    (cfg / "admin" / "admin_token").write_text("test-admin\n")
    (cfg / "config.toml").write_text(f"control_port = {port}\n")
    out = subprocess.run([sys.executable, str(CORE / "cindro-pair.py"), "--config-dir", str(cfg), "--provider"],
                         capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr
    assert "042913" in out.stdout and "ws://core:8796/device/ws" in out.stdout and fingerprint in out.stdout


def test_cindro_pair_lends_only_requested_provider_environments():
    pair = load("cindro_pair_provider", CORE / "cindro-pair.py")
    manifest = "a" * 64
    inventory = {"devices": [{"device_id": "provider", "protocol_version": 1, "online": True,
        "manifest_hash": manifest, "environments": [{"id": "windows_real", "type": "real"}],
        "grant_group": "device.provider", "lend": {"provider_environments": {"windows_inventory": "ask"}}}],
        "bots": [{"id": "scout"}]}
    calls = []

    class Admin:
        def call(self, method, args=None):
            calls.append((method, args))
            return inventory if method == "mcp.studio.devices" else {}

    pair.lend_provider(Admin(), "provider", manifest, "scout", ["windows_real"])
    assert calls == [
        ("mcp.studio.devices", None),
        ("mcp.provider.approve", {"device_id": "provider", "manifest_hash": manifest}),
        ("devices.lend.set", {"device_id": "provider", "patch": {
            "provider_environments": {"windows_inventory": "ask", "windows_real": "ask"}, "real": "ask"}}),
        ("grants.set_agent", {"agent": "scout", "group": "device.provider", "mode": "a"}),
    ]


@pytest.mark.parametrize("role", ["client", "phone", None])
def test_cindro_pair_desktop_uses_explicit_admin_role(tmp_path, role):
    calls = []

    def handler(method, params):
        calls.append((method, params))
        result = {"code": "812345", "payload": "desktop fixture", "expires_at": 4102444800000}
        if role is not None:
            result["role"] = role
        return True, result

    port, seen = _ws_server(handler)
    cfg = tmp_path / "config"
    (cfg / "admin").mkdir(parents=True)
    (cfg / "admin/admin_token").write_text("desktop-admin-fixture")
    (cfg / "control_token").write_text("engine-must-not-be-used")
    (cfg / "config.toml").write_text(f"control_port = {port}\n")
    out = subprocess.run([sys.executable, str(CORE / "cindro-pair.py"), "--config-dir", str(cfg),
                          "--desktop", "--json"], capture_output=True, text=True, timeout=30)
    assert calls == [("devices.pair_start", {"role": "client"})]
    assert seen["path"] == "/control/ws?token=desktop-admin-fixture"
    if role == "client":
        assert out.returncode == 0, out.stderr
        assert json.loads(out.stdout)["desktop"]["role"] == "client"
    else:
        assert out.returncode == 1
        assert "Update Core" in out.stderr
        assert "812345" not in out.stdout


@pytest.mark.parametrize("mode", [["--provider"], ["--provider-status"], ["--lend-provider", "device"]])
def test_cindro_pair_desktop_cannot_mix_provider_modes(mode):
    out = subprocess.run([sys.executable, str(CORE / "cindro-pair.py"), "--desktop", *mode],
                         capture_output=True, text=True, timeout=30)
    assert out.returncode == 2
    assert "not allowed with argument --desktop" in out.stderr


# =========================================================================== migration (E03.12)

def _laptop(tmp_path):
    cfg, data = tmp_path / "laptop-cfg", tmp_path / "laptop-data"
    (data / "skills" / "standup").mkdir(parents=True)
    (data / "agents" / "reviewer").mkdir(parents=True)
    (data / "agent" / "sess-1").mkdir(parents=True)          # per-session runtime: must NOT move
    cfg.mkdir()
    (data / "skills" / "standup" / "SKILL.md").write_text("# standup\nsay what you did\n")
    (data / "agents" / "reviewer" / "AGENT.md").write_text("review carefully\n")
    (data / "agent" / "sess-1" / "junk").write_text("runtime\n")
    (cfg / "config.toml").write_text('default_brain = "codex"\n')
    (cfg / "control_token").write_text("laptop-control-token\n")
    (cfg / "secrets.json").write_text(json.dumps({"mistral": "mk-123", "github": "ghp-xyz"}))
    con = sqlite3.connect(data / "jarvis.db")
    con.executescript("""
        CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, brain TEXT);
        CREATE TABLE events (id INTEGER PRIMARY KEY, session_id TEXT, payload BLOB);
        CREATE TABLE memories (id INTEGER PRIMARY KEY, text TEXT, scope TEXT);
        CREATE TABLE schedules (id TEXT PRIMARY KEY, cron TEXT, prompt TEXT);
        INSERT INTO sessions VALUES ('s1','Plan the week','codex'), ('s2','Fix the tray bug','claude');
        INSERT INTO events (session_id, payload) VALUES ('s1', x'00ff'), ('s1', 'hello'), ('s2', 'bye');
        INSERT INTO memories (text, scope) VALUES ('User is Issac','global'), ('Prefers tabs','project');
        INSERT INTO schedules VALUES ('brief','58 6 * * *','morning briefing');
    """)
    con.commit()
    con.close()
    return cfg, data


def test_migration_roundtrip_diff_and_disable(tmp_path):
    mig = load("cindro_migrate", CORE / "migrate-laptop-state.py")
    cfg, data = _laptop(tmp_path)
    pw = tmp_path / "pw"
    pw.write_text("correct horse battery staple\n")
    os.environ["CINDRO_MIGRATE_PASSPHRASE_FILE"] = str(pw)
    try:
        bundle = tmp_path / "state.tar"
        assert mig.main(["export", "--out", str(bundle), "--config-dir", str(cfg), "--data-dir", str(data)]) == 0
        names = __import__("tarfile").open(bundle).getnames()
        assert "data/skills/standup/SKILL.md" in names and "data/agents/reviewer/AGENT.md" in names
        assert not any(n.startswith("data/agent/") for n in names)           # runtime stays behind
        assert not any("control_token" in n or n.endswith("secrets.json") for n in names)
        raw = b"".join(__import__("tarfile").open(bundle).extractfile(n).read() for n in names)
        assert b"mk-123" not in raw and b"ghp-xyz" not in raw              # secrets only travel re-wrapped
        assert stat.S_IMODE(bundle.stat().st_mode) == 0o600

        scfg, sdata = tmp_path / "srv-cfg", tmp_path / "srv-data"
        scfg.mkdir()
        (scfg / "config.toml").write_text('role = "server"\n')
        assert mig.main(["import", "--bundle", str(bundle), "--config-dir", str(scfg), "--data-dir", str(sdata),
                         "--owner", ""]) == 0
        assert (scfg / "config.toml").read_text() == 'role = "server"\n'    # server config kept
        assert json.loads((scfg / "secrets.json").read_text()) == {"mistral": "mk-123", "github": "ghp-xyz"}
        assert stat.S_IMODE((scfg / "secrets.json").stat().st_mode) == 0o600

        # a newer server jarvisd adds a column and rows of its own: still no loss
        con = sqlite3.connect(sdata / "jarvis.db")
        con.execute("ALTER TABLE sessions ADD COLUMN face_state TEXT")
        con.execute("INSERT INTO memories (text, scope) VALUES ('server-side note','global')")
        con.commit()
        con.close()
        diff_json = tmp_path / "diff.json"
        import contextlib
        import io
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = mig.main(["diff", "--bundle", str(bundle), "--config-dir", str(scfg), "--data-dir", str(sdata), "--json"])
        rep = json.loads(buf.getvalue())
        diff_json.write_text(buf.getvalue())
        assert rc == 0 and rep["no_loss"] is True
        assert rep["tables"]["events"] == {"laptop": 3, "server": 3, "missing": 0, "changed": 0}
        assert rep["secrets"] == {"github": "ok", "mistral": "ok"}

        # losing one memory row on the server is caught, and blocks disabling the laptop
        con = sqlite3.connect(sdata / "jarvis.db")
        con.execute("DELETE FROM memories WHERE text = 'Prefers tabs'")
        con.commit()
        con.close()
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = mig.main(["diff", "--bundle", str(bundle), "--config-dir", str(scfg), "--data-dir", str(sdata), "--json"])
        bad = json.loads(buf.getvalue())
        assert rc == 1 and bad["no_loss"] is False and bad["tables"]["memories"]["missing"] == 1
        (tmp_path / "bad.json").write_text(buf.getvalue())
        with pytest.raises(SystemExit):
            mig.main(["disable-laptop", "--diff", str(tmp_path / "bad.json"), "--yes", "--dry-run",
                      "--config-dir", str(cfg)])
        # with the good diff it disables (dry-run: prints the systemctl call, writes no marker)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            assert mig.main(["disable-laptop", "--diff", str(diff_json), "--bundle", str(bundle), "--yes",
                             "--dry-run", "--config-dir", str(cfg)]) == 0
        assert "systemctl --user disable --now jarvisd.service" in buf.getvalue()
    finally:
        os.environ.pop("CINDRO_MIGRATE_PASSPHRASE_FILE", None)


def test_wrong_passphrase_is_detected():
    mig = load("cindro_migrate2", CORE / "migrate-laptop-state.py")
    blob = mig.wrap_secrets({"k": "v"}, "the right passphrase")
    assert mig.unwrap_secrets(blob, "the right passphrase") == {"k": "v"}
    with pytest.raises(ValueError, match="HMAC"):
        mig.unwrap_secrets(blob, "a wrong passphrase!")
    tampered = blob[:-1] + bytes([blob[-1] ^ 1])
    with pytest.raises(ValueError):
        mig.unwrap_secrets(tampered, "the right passphrase")


def test_import_refuses_to_overwrite_an_authority(tmp_path):
    mig = load("cindro_migrate3", CORE / "migrate-laptop-state.py")
    cfg, data = _laptop(tmp_path)
    (tmp_path / "pw").write_text("correct horse battery staple\n")
    os.environ["CINDRO_MIGRATE_PASSPHRASE_FILE"] = str(tmp_path / "pw")
    try:
        bundle = tmp_path / "b.tar"
        mig.main(["export", "--out", str(bundle), "--config-dir", str(cfg), "--data-dir", str(data)])
        # the "server" already has sessions of its own
        with pytest.raises(SystemExit):
            mig.main(["import", "--bundle", str(bundle), "--config-dir", str(cfg), "--data-dir", str(data), "--owner", ""])
    finally:
        os.environ.pop("CINDRO_MIGRATE_PASSPHRASE_FILE", None)


def test_cindro_pair_refuses_to_use_the_engine_token(tmp_path):
    """Only the legacy control_token (E44 ENGINE scope) present: cindro-pair must not fall back to it."""
    cfg = tmp_path / "cfg"
    cfg.mkdir()
    (cfg / "control_token").write_text("engine-only\n")
    (cfg / "config.toml").write_text("control_port = 9\n")
    out = subprocess.run([sys.executable, str(CORE / "cindro-pair.py"), "--config-dir", str(cfg)],
                         capture_output=True, text=True, timeout=30)
    assert out.returncode == 1 and "admin/admin_token" in out.stderr


def test_host_reports_api_verification_failure_without_redownloading(box):
    _host_box(box)
    (box['st'] / 'pve-token').touch()
    tok = box['root'] / 'root/.config/cindro'
    tok.mkdir(parents=True)
    (tok / 'pve-token.json').write_text(json.dumps({'token_id': 'cindro@pve!provision', 'secret': 'secret'}))
    (tok / 'pve-token.json').chmod(0o600)
    (box['fb'] / 'nproc').write_text('#!/bin/sh\necho 8\n')
    (box['fb'] / 'nproc').chmod(0o755)
    fake = FakePve()
    fake.route = lambda method, path, params: (403, 'permission denied')
    api = _PveHttp(fake)
    sha = hashlib.sha256(b'fedora-kde-image').hexdigest()
    rc, out = install(box, '--image-url', 'https://example.test/fedora-kde.qcow2', '--image-sha256', sha,
                      answer='y', role=None, env_extra={'CINDRO_PVE_API': api.url})
    assert rc != 0 and 'HTTP 403: permission denied' in out
    assert not any('CHANGE curl' in c for c in changes(box))
    assert fake.writes == []


def test_failed_install_reuses_downloaded_image_on_retry(box):
    _host_box(box)
    fake = FakePve(image=False, agent_ifaces=[
        {'name': 'eth0', 'ip-addresses': [{'ip-address-type': 'ipv4', 'ip-address': '192.168.1.60'}]}])
    imp = box['root'] / 'var/lib/vz/import'
    route = fake.route
    fail = [True]
    def retry_route(method, path, params):
        if path == '/nodes/pve/storage/local/content':
            return 200, [{'volid': f'local:import/{f.name}'} for f in imp.glob('*.qcow2')]
        if method == 'POST' and path == '/nodes/pve/qemu' and fail[0]:
            return 500, 'injected creation failure'
        return route(method, path, params)
    fake.route = retry_route
    api = _PveHttp(fake)
    args = ['--image-url', 'https://example.test/fedora-kde.qcow2', '--image-sha256',
            hashlib.sha256(b'fedora-kde-image').hexdigest()]
    env = {'CINDRO_PVE_API': api.url}
    rc, out = install(box, *args, answer='y', role=None, env_extra=env)
    assert rc == 1 and 'injected creation failure' in out
    assert len([c for c in changes(box) if 'CHANGE curl' in c]) == 1
    fail[0] = False
    rc, out = install(box, *args, answer='y', role=None, env_extra=env)
    assert rc == 0, out
    assert len([c for c in changes(box) if 'CHANGE curl' in c]) == 1
    assert any(v['name'] == 'cindro-core' and v['status'] == 'running' for v in fake.vms.values())


def test_host_template_clone_requires_confirmation_and_skips_image(box):
    _host_box(box)
    fake = FakePve(vms=[{'vmid': 9000, 'name': 'fedora-template'}], agent_ifaces=[
        {'name': 'eth0', 'ip-addresses': [{'ip-address-type': 'ipv4', 'ip-address': '192.168.1.60'}]}])
    api = _PveHttp(fake)
    env = {'CINDRO_PVE_API': api.url}
    rc, out = install(box, '--template-vmid', '9000', answer='n', role=None, env_extra=env)
    assert rc != 0 and fake.writes == [] and changes(box) == []
    rc, out = install(box, '--template-vmid', '9000', answer='y', role=None, env_extra=env)
    assert rc == 0, out
    assert any(path == '/nodes/pve/qemu/9000/clone' for _, path, _ in fake.writes)
    assert fake.configs[9001]['cpu'] == 'host' and fake.configs[9001]['cores'] == '4'
    assert not any('CHANGE curl' in c for c in changes(box))


def test_release_tree_is_relabelled_for_selinux():
    # cp -a from the /tmp extraction keeps user_tmp_t; systemd then refuses to
    # exec cindro-outpost (status=203/EXEC) on an enforcing Fedora Core.
    text = INSTALLER.read_text()
    body = text[text.index("apply_app() {"):text.index("\n}\n", text.index("apply_app() {"))]
    move = body.index('run mv "$stage" "$(p "$OPT/$installed")"')
    relabel = body.index('run restorecon -R "$OPT/$installed"')
    link = body.index('run mv -Tf "$next_link" "$(p "$OPT/app")"')
    assert move < relabel < link, "relabel the tree after moving it and before it goes live"
    assert "selinuxenabled" in body[:relabel]


def test_standalone_script_fetches_a_public_repo_without_a_token():
    text = INSTALLER.read_text()
    body = text[text.index("ensure_source() {"):text.index("\n}\n", text.index("ensure_source() {"))]
    anonymous = body.index('curl -fsSL -o /dev/null "https://api.github.com/repos/$repo/tarball/$ref"')
    prompt = body.index("GitHub token with read access")
    assert anonymous < prompt, "try the public tarball before asking for a token"
    assert "Authorization: Bearer" in body and "if [ -n \"$tok\" ]" in body


def test_claude_runs_on_the_checksum_pinned_official_node(box):
    # Fedora's nodejs22/nodejs24 segfault in Intl.Segmenter without AVX; the pinned
    # Claude Code gets the official Node.js build, verified before it is installed.
    rc, out = install(box)
    assert rc == 0, out
    node = box["root"] / "opt/cindro/node"
    assert (node / "bin/node").exists() and (node / ".cindro-node-version").read_text().strip() == "v24.23.0"
    guard = (CORE / "claude-guard.sh").read_text()
    assert guard.index("/opt/cindro/node/bin/node") < guard.index("/usr/bin/node-24")


def test_a_node_tarball_with_the_wrong_checksum_is_refused(box):
    rc, out = install(box, env_extra={"CINDRO_NODE_SHA256": "0" * 64})
    assert rc != 0 and "does not match its pinned checksum" in out
    assert not (box["root"] / "opt/cindro/node").exists()
