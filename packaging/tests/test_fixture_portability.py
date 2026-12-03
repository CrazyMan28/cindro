"""Shared Linux fixtures must not prevent portable package tests from loading."""

import importlib.util
from pathlib import Path
import signal
from types import SimpleNamespace


def load_fixtures():
    path = Path(__file__).with_name("conftest.py")
    spec = importlib.util.spec_from_file_location("package_fixture_portability", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_fixture_import_does_not_require_posix_sigkill(monkeypatch):
    monkeypatch.delattr(signal, "SIGKILL", raising=False)
    assert callable(load_fixtures().Jarvisd)


def test_windows_default_kill_forces_owned_process_without_pid_probe(monkeypatch):
    fixtures = load_fixtures()
    monkeypatch.setattr(fixtures, "os", SimpleNamespace(name="nt"))
    calls = []
    daemon = fixtures.Jarvisd.__new__(fixtures.Jarvisd)
    daemon.proc = SimpleNamespace(kill=lambda: calls.append("force-kill"),
                                 wait=lambda seconds: calls.append(("wait", seconds)))
    daemon.kill()
    assert calls == ["force-kill", ("wait", 5)]
