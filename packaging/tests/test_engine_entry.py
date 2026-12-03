"""Frozen engines dispatch only the workers that re-exec their interpreter."""

import importlib.util
from pathlib import Path
import sys
import types

import pytest


SPEC = importlib.util.spec_from_file_location(
    "engine_entry", Path(__file__).parents[1] / "engine-entry.py")
ENTRY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ENTRY)


@pytest.mark.parametrize("module,args", [
    ("computer_use_mcp.bg_jobs", ["--run", "--job", "job1"]),
    ("computer_use_mcp.live_widgets", ["--supervise"]),
])
def test_workers_keep_arguments_without_starting_server(monkeypatch, module, args):
    dispatched = []
    monkeypatch.setattr(sys, "argv", ["jarvis-engine", "-m", module, *args])
    monkeypatch.setattr(ENTRY.runpy, "run_module", lambda name, **kwargs:
                        dispatched.append((name, kwargs, list(sys.argv))))
    ENTRY.main()
    assert dispatched == [(module, {"run_name": "__main__"}, [module, *args])]


@pytest.mark.parametrize("args", [["-m"], ["-m", "http.server"]])
def test_engine_is_not_an_arbitrary_python_interpreter(monkeypatch, args):
    monkeypatch.setattr(sys, "argv", ["jarvis-engine", *args])
    with pytest.raises(SystemExit, match="Unsupported frozen engine worker"):
        ENTRY.main()


def test_normal_engine_launch_calls_server(monkeypatch):
    calls = []
    monkeypatch.setattr(sys, "argv", ["jarvis-engine"])
    monkeypatch.setitem(sys.modules, "computer_use_mcp.server",
                        types.SimpleNamespace(main=lambda: calls.append("serve")))
    ENTRY.main()
    assert calls == ["serve"]
