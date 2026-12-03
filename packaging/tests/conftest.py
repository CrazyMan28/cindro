"""Shared fixtures for the packaging script tests (cindro-watchdog, cindro-backup, units).

Run:  env -u PYTHONPATH python3 -m pytest packaging/tests -q
Tests that need a real jarvisd use $CINDRO_TEST_JARVISD or build/daemon/jarvisd or
/root/build-e07/jarvisd and are skipped when none is built.
"""

from __future__ import annotations

import importlib.machinery
import importlib.util
import os
import shutil
import signal
import socket
import subprocess
import sys
import time

import pytest

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(PKG)


def load_script(name: str):
    path = os.path.join(PKG, name)
    loader = importlib.machinery.SourceFileLoader(name.replace("-", "_"), path)
    spec = importlib.util.spec_from_loader(loader.name, loader)
    mod = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    loader.exec_module(mod)
    return mod


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def jarvisd_binary() -> str | None:
    for cand in (os.environ.get("CINDRO_TEST_JARVISD", ""), os.path.join(REPO, "build/daemon/jarvisd"),
                 "/root/build-e07/jarvisd"):
        if cand and os.access(cand, os.X_OK):
            return os.path.abspath(cand)
    return None


@pytest.fixture
def home(tmp_path, monkeypatch):
    """An isolated HOME with the Cindro dirs; every path env the scripts read points inside."""
    h = tmp_path / "home"
    (h / ".config" / "jarvis").mkdir(parents=True)
    (h / ".local" / "share" / "jarvis").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(h))
    for var in ("XDG_DATA_HOME", "XDG_STATE_HOME", "JARVIS_DATA_DIR", "JARVIS_CONFIG_DIR", "CINDRO_BACKUP_DIR",
                "CINDRO_BACKUP_RECIPIENTS", "CINDRO_BACKUP_IDENTITY", "CINDRO_NTFY_URL",
                "DBUS_SESSION_BUS_ADDRESS", "SSH_ORIGINAL_COMMAND", "CINDRO_WATCHDOG_SCOPE"):
        monkeypatch.delenv(var, raising=False)
    for k in list(os.environ):
        if k.startswith("CINDRO_WATCHDOG_"):
            monkeypatch.delenv(k, raising=False)
    return h


class Jarvisd:
    """A real jarvisd in the isolated HOME (no providers, no agent desktop, no updates)."""

    def __init__(self, binary: str, home):
        self.binary, self.home = binary, home
        self.port, self.dport = free_port(), free_port()
        cfg = home / ".config" / "jarvis" / "config.toml"
        cfg.write_text(f'default_brain = "codex"\ncontrol_port = {self.port}\ndevice_port = {self.dport}\n'
                       "let_jarvis_use_computer = false\nauto_update = false\n")
        self.proc = None
        self.log = open(home / "jarvisd.log", "ab")

    def env(self) -> dict:
        return {"HOME": str(self.home), "PATH": "/usr/local/bin:/usr/bin:/bin",
                "QT_QPA_PLATFORM": "offscreen", "LANG": "C.UTF-8",
                "HTTPS_PROXY": "http://127.0.0.1:9", "HTTP_PROXY": "http://127.0.0.1:9"}

    def start_cmd(self) -> str:
        """A shell command that (re)starts this daemon detached -- used as a restart command."""
        envs = " ".join(f"{k}={v!r}" for k, v in self.env().items())
        return (f"sh -c \"env -i {envs} setsid {self.binary} >> {self.home}/jarvisd.log 2>&1 "
                f"& echo $! > {self.home}/jarvisd.pid\"")

    def start(self):
        self.proc = subprocess.Popen([self.binary], env=self.env(), stdout=self.log,
                                     stderr=subprocess.STDOUT, start_new_session=True)
        (self.home / "jarvisd.pid").write_text(str(self.proc.pid))
        self.wait_listening()

    def wait_listening(self, timeout: float = 30.0):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=0.5):
                    return
            except OSError:
                time.sleep(0.2)
        raise RuntimeError("jarvisd did not start listening; see " + str(self.home / "jarvisd.log"))

    def pid(self) -> int | None:
        try:
            return int((self.home / "jarvisd.pid").read_text().strip())
        except (OSError, ValueError):
            return None

    def kill(self, sig=None):
        if os.name == "nt":
            # Popen.kill uses TerminateProcess on our owned handle. Windows
            # has no SIGKILL, and os.kill(pid, 0) is not a liveness probe there.
            if self.proc:
                if sig is None:
                    self.proc.kill()
                else:
                    self.proc.send_signal(sig)
                self.proc.wait(5)
            return
        if sig is None:
            sig = signal.SIGKILL
        p = self.pid()
        if p:
            try:
                os.kill(p, sig)
            except OSError:
                pass
            for _ in range(50):
                try:
                    os.kill(p, 0)
                    with open(f"/proc/{p}/stat") as fh:
                        if fh.read().split()[2] == "Z":
                            break
                except OSError:
                    break
                time.sleep(0.1)
        if self.proc:
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                pass

    def stop(self):
        self.kill(signal.SIGTERM)


@pytest.fixture
def jarvisd(home):
    binary = jarvisd_binary()
    if not binary:
        pytest.skip("no jarvisd binary (set CINDRO_TEST_JARVISD)")
    d = Jarvisd(binary, home)
    yield d
    d.kill()


@pytest.fixture
def age_identity(tmp_path):
    if not shutil.which("age") or not shutil.which("age-keygen"):
        pytest.skip("age / age-keygen not installed")
    ident = tmp_path / "identity.txt"
    out = subprocess.run(["age-keygen", "-o", str(ident)], capture_output=True, text=True, check=True)
    pub = next(ln.split(":", 1)[1].strip() for ln in (out.stdout + out.stderr).splitlines()
               if "public key:" in ln.lower())
    return str(ident), pub
