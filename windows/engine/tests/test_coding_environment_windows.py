"""The ``coding`` environment (Claude Code, Codex, Cursor) inside the Windows provider.

Drives the shared coding-workers package through WindowsProvider with the fake
CLIs from coding-workers/fakes (``.cmd`` + ``.py`` shims on Windows, executable
scripts on Linux). On Linux the Win32-only desktop backend is replaced by a
stub; everything coding-related runs for real (git worktrees, child processes).

    cd windows/engine && env -u PYTHONPATH python -m pytest tests/test_coding_environment_windows.py -q
"""
from __future__ import annotations

import asyncio
import base64
from contextlib import nullcontext
from pathlib import Path
import shutil
import subprocess
import sys
import time
import types

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

if sys.platform == "win32":
    import server_windows  # noqa: F401

import device_provider_windows as provider

FAKES = Path(__file__).resolve().parents[3] / "coding-workers" / "fakes"
sys.path.insert(0, str(FAKES))
import install_fakes  # noqa: E402

pytestmark = [
    pytest.mark.skipif(provider._CODING is None, reason="coding-workers (cindro_coding) is not importable"),
    pytest.mark.skipif(shutil.which("git") is None, reason="git is needed for coding worktrees"),
]


class _StubReal:
    """Stands in for WindowsRealDesktop off Windows (it needs user32)."""

    def __init__(self, policy, **_kw):
        self.policy = policy

    async def report(self):
        return {"id": "windows_real", "type": "real", "permission_revision": self.policy()[1], "tools": []}

    async def invoke(self, *_a):
        raise PermissionError("stub")

    async def cancel(self, *_a):
        return False

    async def disconnected(self):
        return None

    async def revoked(self, *_a):
        return None


class _StubChrome(_StubReal):
    """Stands in for WindowsChrome off Windows (its desktop authority needs user32)."""

    def __init__(self, _root, _assets, policy, *_a, **_kw):
        super().__init__(policy)
        self.channel = types.SimpleNamespace(profile_pinned=lambda: False)
        self.authority = types.SimpleNamespace(desktop=types.SimpleNamespace(available=lambda: False))

    async def report(self, start_bridge=True):
        return {"id": "windows_chrome", "type": "real", "permission_revision": self.policy()[1], "tools": []}

    def state(self):
        return "waiting"

    def access(self):
        return "sites"

    async def close(self):
        return None


@pytest.fixture()
def fakes(tmp_path, monkeypatch):
    bin_dir = install_fakes.install(tmp_path / "bin")
    home = tmp_path / "home"
    (home / ".codex").mkdir(parents=True)
    (home / ".codex" / "auth.json").write_text("{}")
    (home / ".claude").mkdir()
    (home / ".claude" / ".credentials.json").write_text("{}")
    monkeypatch.setenv("CINDRO_CODING_PATH", str(bin_dir))
    monkeypatch.setenv("CINDRO_CODING_HOME", str(home))
    monkeypatch.setenv("CURSOR_API_KEY", "fake-for-tests")
    monkeypatch.setenv("FAKE_CLI_LOG", str(tmp_path / "cli.log"))
    if sys.platform != "win32":
        monkeypatch.setattr(provider, "WindowsRealDesktop", _StubReal)
        monkeypatch.setattr(provider, "WindowsChrome", _StubChrome)
    return tmp_path


@pytest.fixture()
def repo(tmp_path):
    root = (tmp_path / "src").resolve()
    project = root / "shop"
    project.mkdir(parents=True)
    run = lambda *a: subprocess.run(["git", *a], cwd=project, check=True, capture_output=True)  # noqa: E731
    run("init", "-q", "-b", "main")
    run("config", "user.email", "t@example.com")
    run("config", "user.name", "Test")
    (project / "README.md").write_text("# shop\n")
    run("add", ".")
    run("commit", "-qm", "init")
    return root


def lend(path: Path, repo: Path | None, revision: int = 4, **changes) -> None:
    config = {"lend_inventory": False, "lend_coding": True, "permission_revision": revision,
              "coding_directories": [str(repo)] if repo else []} | changes
    provider._save_config(path, config)


def auth(tool: str, arguments: dict, revision: int = 4) -> dict:
    return {"args": {"environment": "coding", "tool": tool, "arguments": arguments,
                     "local_permission_revision": revision},
            "operation_expires": int(time.time() * 1000) + 30000, "bot_id": "exec", "session_id": "s1"}


def kinds(events, kind, session=None):
    return [e for e in events if e.get("kind") == kind and (session is None or e.get("session_id") == session)]


async def wait_for(predicate, timeout=15.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        await asyncio.sleep(0.02)
    raise AssertionError("timed out")


def environments(windows: provider.WindowsProvider) -> dict:
    report = asyncio.run(windows.report())
    assert report["provider"] == "windows"
    return {item["id"]: item for item in report["environments"]}


def test_report_lists_coding_only_while_lent(fakes, repo):
    path = fakes / "provider.json"
    provider._save_config(path, {"lend_inventory": False, "permission_revision": 1})
    windows = provider.WindowsProvider(path, None)
    assert windows.coding is not None
    assert windows.coding.sessions.state_dir == path.parent / "coding"
    # Not chosen: absent, so a Core without coding workers keeps accepting the catalog.
    assert "coding" not in environments(windows)
    lend(path, repo)
    coding = environments(windows)["coding"]
    assert coding["type"] == "native" and coding["permission_revision"] == 4
    assert {tool["name"] for tool in coding["tools"]} == {
        "coding_agents", "coding_sessions", "coding_start", "coding_send", "coding_allow", "coding_deny",
        "coding_stop", "coding_install", "coding_login"}
    assert all(tool["available"] for tool in coding["tools"])
    # Paused, pending setup or no shared folder: still listed, but withdrawn.
    for changes, folder in (({"paused": True}, repo), ({"setup_pending": True}, repo), ({}, None)):
        lend(path, folder, **changes)
        assert not any(tool["available"] for tool in environments(windows)["coding"]["tools"])


def test_invoke_routes_to_coding_and_enforces_local_policy(fakes, repo):
    path = fakes / "provider.json"
    lend(path, repo)

    async def scenario():
        windows = provider.WindowsProvider(path, None)
        events = []
        windows.attach(events.append)
        try:
            agents = await windows.invoke(auth("coding_agents", {}), None)
            assert agents["ok"] and {a["agent"]: a["installed"] for a in agents["agents"]} == {
                "claude_code": True, "codex": True, "cursor": True}
            started = await windows.invoke(auth("coding_start", {"agent": "codex", "repo": "shop", "task": "go",
                                                                  "job_id": "job_7"}), None)
            assert started["ok"], started
            session = started["session"]
            # Its own git worktree under the provider's state folder, never the user's checkout.
            assert Path(session["worktree"]).is_relative_to(path.parent / "coding")
            await wait_for(lambda: kinds(events, "result", session["id"]))
            listed = await windows.invoke(auth("coding_sessions", {}), None)
            assert [s["id"] for s in listed["sessions"]] == [session["id"]]
            outside = await windows.invoke(auth("coding_start", {"agent": "codex", "repo": str(fakes / "home"),
                                                                  "task": "x"}), None)
            assert not outside["ok"] and outside["error"]["code"] == "outside_folders"
            assert await windows.cancel(auth("coding_stop", {"session_id": session["id"]})) is False
            with pytest.raises(PermissionError):  # Core's grant is for an older local choice
                await windows.invoke(auth("coding_sessions", {}, revision=3), None)
            lend(path, repo, paused=True)
            with pytest.raises(PermissionError):
                await windows.invoke(auth("coding_sessions", {}), None)
        finally:
            windows.detach()
            await windows.coding.shutdown()

    asyncio.run(scenario())


def test_attach_detach_and_lending_gate_events(fakes, repo):
    path = fakes / "provider.json"
    provider._save_config(path, {"lend_inventory": False, "permission_revision": 1})

    async def scenario():
        windows = provider.WindowsProvider(path, None)
        events = []
        windows.attach(events.append)
        assert windows._coding_watch is not None
        assert events == []  # nothing about the CLIs leaves before coding is lent
        windows.detach()
        assert windows._coding_watch is None and windows.coding._sink is None

        windows.attach(events.append)
        windows._coding_watch.cancel()
        lend(path, repo)
        watcher = asyncio.ensure_future(windows._watch_coding(interval=0.02))
        windows._coding_watch = watcher
        lend(path, None, lend_coding=False)
        await asyncio.sleep(0.05)
        lend(path, repo)  # lending turned on mid-connection: a fresh snapshot follows
        await wait_for(lambda: kinds(events, "agents") and kinds(events, "sessions"))
        snapshot = kinds(events, "agents")[-1]
        assert snapshot["enabled"] is True and {a["agent"] for a in snapshot["agents"]} == {
            "claude_code", "codex", "cursor"}
        windows.detach()
        await asyncio.sleep(0)
        assert watcher.cancelled() or watcher.done()
        count = len(events)
        windows.coding.push_agents(force=True)
        assert len(events) == count  # detached: nothing is sent

    asyncio.run(scenario())


def test_without_the_package_coding_is_absent(fakes, repo, monkeypatch):
    path = fakes / "provider.json"
    lend(path, repo)
    monkeypatch.setattr(provider, "_CODING", None)
    windows = provider.WindowsProvider(path, None)
    assert windows.coding is None and "coding" not in environments(windows)
    windows.attach(lambda _event: pytest.fail("no events without coding workers"))
    windows.detach()
    with pytest.raises(ValueError):
        asyncio.run(windows.invoke(auth("coding_agents", {}), None))


URL = "ws://core.example:8796/device/ws"
PIN = "a" * 64
CLIENT = "b" * 16


@pytest.fixture()
def setup(fakes, monkeypatch):
    monkeypatch.setattr(provider, "_config_lock", lambda _path: nullcontext())
    monkeypatch.setattr(provider, "_start_enrolled_provider", lambda: None)
    if sys.platform != "win32":
        monkeypatch.setitem(sys.modules, "win32crypt", types.SimpleNamespace(CryptProtectData=lambda key, *a: key))
        monkeypatch.setattr(provider, "_load_identity", lambda config: provider.Identity(
            Ed25519PrivateKey.from_private_bytes(base64.b64decode(config["identity"])), config["core_fingerprint"],
            config["device_id"]))
    path, pending = fakes / "provider.json", fakes / "provider-enrollment.json"
    request = {"core_url": URL, "fingerprint": PIN, "client_id": CLIENT}
    settings = {"enabled": True, "inventory": True, "real": False, "origins": [], "files": False, "office": False,
                "uploads": False, "downloads": False, "directories": [], "bots": ["exec"]}
    return path, pending, request, settings


def test_desktop_setup_registers_coding_only_when_chosen(setup, repo):
    path, pending, request, settings = setup
    # An app without the coding switch: catalog and choices stay exactly as before.
    staged = provider._desktop_setup(path, pending, None, request | {"settings": settings})
    assert staged["coding"] is False and staged["coding_available"] is True
    assert "coding" not in staged["registration"]["environments"]
    assert "coding" not in {env["id"] for env in staged["registration"]["report"]["environments"]}
    provider._desktop_setup(path, pending, None, request | {"ack_revision": staged["revision"]})
    with pytest.raises(ValueError, match="folders"):
        provider._desktop_setup(path, pending, None, request | {"settings": settings | {"coding": True}})
    with pytest.raises(ValueError):
        provider._desktop_setup(path, pending, None, request | {"settings": settings | {"coding": "yes"}})
    chosen = settings | {"coding": True, "directories": [str(repo)]}
    enabled = provider._desktop_setup(path, pending, None, request | {"settings": chosen})
    assert enabled["coding"] and str(repo) in enabled["directories"]
    assert enabled["registration"]["environments"]["coding"] == "ask"
    catalog = {env["id"]: env for env in enabled["registration"]["report"]["environments"]}
    assert catalog["coding"]["type"] == "native"
    config = provider._read_config(path)
    assert config["lend_coding"] is True and config["coding_directories"] == [str(repo)]
    # Pending until Core acknowledges: listed but not usable yet.
    assert not any(tool["available"] for tool in catalog["coding"]["tools"])
    provider._desktop_setup(path, pending, None, request | {"ack_revision": enabled["revision"]})
    assert provider.WindowsProvider(path, None).coding.policy() == (True, enabled["revision"])
    # An older app that omits the switch keeps the saved choice.
    kept = provider._desktop_setup(path, pending, None, request | {"settings": settings | {"directories": [str(repo)]}})
    assert kept["coding"] is True
    off = provider._desktop_setup(path, pending, None, request | {"settings": chosen | {"coding": False}})
    assert off["coding"] is False and "coding" not in off["registration"]["environments"]
    assert provider._read_config(path)["coding_directories"] == []


def test_a_pc_that_never_shared_says_whether_it_has_coding_agents(setup, monkeypatch):
    # Settings → Coding agents offers "Let bots code on this PC" from the first
    # status reply, before anything is shared: every reply says if this engine
    # has coding agents, including the not-enrolled and damaged ones.
    path, pending, request, settings = setup
    fresh = provider._desktop_setup(path, pending, None, request)
    assert fresh["enrolled"] is False and fresh["coding_available"] is True
    stopped = provider._desktop_setup(path, pending, None, request | {"settings": settings | {"enabled": False}})
    assert stopped["coding_available"] is True
    path.write_text("{not json", encoding="utf-8")
    damaged = provider._desktop_setup(path, pending, None, request)
    assert damaged["damaged"] is True and damaged["coding_available"] is True
    monkeypatch.setattr(provider, "_CODING", None)
    path.unlink()
    assert provider._desktop_setup(path, pending, None, request)["coding_available"] is False
