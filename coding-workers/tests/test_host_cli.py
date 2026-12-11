"""The ``cindro-coding-provider`` commands the desktop Settings page runs (QProcess).

env -u PYTHONPATH python3 -m pytest coding-workers/tests -q
"""
from __future__ import annotations

import json
from pathlib import Path
import stat
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "fakes"))

from cindro_coding import environment as environment_module  # noqa: E402
from cindro_coding import host  # noqa: E402
import install_fakes  # noqa: E402

FAKE_NPM = """#!{python}
# Fake npm: `npm install -g --prefix P @anthropic-ai/claude-code` puts the fake claude in P/bin.
import os, shutil, sys
args = sys.argv[1:]
print("npm: resolving", args[-1], flush=True)
if os.environ.get("FAKE_NPM_FAIL"):
    print("npm ERR! code E404", flush=True)
    sys.exit(1)
prefix = args[args.index("--prefix") + 1]
os.makedirs(os.path.join(prefix, "bin"), exist_ok=True)
target = os.path.join(prefix, "bin", "claude")
shutil.copyfile({fake!r}, target)
os.chmod(target, 0o755)
print("added 1 package", flush=True)
"""


@pytest.fixture()
def isolated(tmp_path, monkeypatch):
    """No real CLIs, an empty home, and provider config/state in tmp."""
    home = tmp_path / "home"
    home.mkdir()
    empty = tmp_path / "empty-bin"
    empty.mkdir()
    monkeypatch.setenv("CINDRO_CODING_HOME", str(home))
    monkeypatch.setenv("CINDRO_CODING_PATH", str(empty))
    monkeypatch.setenv("PATH", str(empty))
    monkeypatch.setenv("CINDRO_CODING_CONFIG", str(tmp_path / "config"))
    monkeypatch.setenv("CINDRO_CODING_STATE", str(tmp_path / "state"))
    for key in ("ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "CURSOR_API_KEY", "CODEX_HOME",
                "DISPLAY", "WAYLAND_DISPLAY"):
        monkeypatch.delenv(key, raising=False)
    return tmp_path


@pytest.fixture()
def fakes(isolated, monkeypatch):
    bin_dir = install_fakes.install(isolated / "bin")
    home = isolated / "home"
    (home / ".codex").mkdir()
    (home / ".codex" / "auth.json").write_text("{}")
    monkeypatch.setenv("CINDRO_CODING_PATH", str(bin_dir))
    return isolated


def run(capsys, *argv):
    code = host.main(list(argv))
    out, err = capsys.readouterr()
    return code, out, err


def fake_npm(tmp_path: Path) -> Path:
    fake_claude = tmp_path / "fake-claude"
    fake_claude.write_text(f"#!{sys.executable}\n" + (ROOT / "fakes" / "fake_cli.py").read_text(encoding="utf-8"))
    tools = tmp_path / "tools"
    tools.mkdir()
    npm = tools / "npm"
    npm.write_text(FAKE_NPM.replace("{python}", sys.executable).replace("{fake!r}", repr(str(fake_claude))))
    npm.chmod(npm.stat().st_mode | stat.S_IXUSR)
    return tools


# ------------------------------------------------------------------ agents
def test_agents_json_and_table(fakes, capsys):
    code, out, _ = run(capsys, "agents", "--json")
    assert code == 0
    agents = {a["agent"]: a for a in json.loads(out)["agents"]}
    assert set(agents) == {"claude_code", "codex", "cursor"}
    assert agents["claude_code"]["installed"] and agents["claude_code"]["version"] == "2.1.345"
    assert agents["claude_code"]["signed_in"] is False  # no credentials in the fake home
    assert agents["codex"]["signed_in"] is True and agents["codex"]["version"] == "0.177.1"
    assert {"agent", "label", "installed", "version", "signed_in", "install"} <= set(agents["cursor"])

    code, out, _ = run(capsys, "agents")
    assert code == 0
    lines = out.splitlines()
    assert lines[0].split()[:3] == ["AGENT", "NAME", "INSTALLED"]
    claude = next(line for line in lines if line.startswith("claude_code"))
    assert "Claude Code" in claude and "2.1.345" in claude and " no " in claude


def test_agents_when_nothing_is_installed(isolated, capsys):
    code, out, _ = run(capsys, "agents", "--json")
    assert code == 0
    assert not any(a["installed"] for a in json.loads(out)["agents"])


# ------------------------------------------------------------------ status
def test_status_json_and_text(fakes, capsys, tmp_path):
    folder = tmp_path / "src"
    folder.mkdir()
    assert run(capsys, "folders", "add", str(folder))[0] == 0
    code, out, _ = run(capsys, "status", "--json")
    assert code == 0
    status = json.loads(out)
    assert status["paired"] is False and status["folders"] == [str(folder.resolve())]
    assert status["enabled"] is True and status["sessions"] == []
    assert {a["agent"] for a in status["agents"]} == {"claude_code", "codex", "cursor"}

    code, out, _ = run(capsys, "status")
    assert code == 0 and "Paired:   no" in out and str(folder.resolve()) in out and "Claude Code" in out


def test_status_reports_paired_only_with_a_key(isolated, capsys):
    host.Config(host.config_dir()).save({"device_id": "dev_1", "name": "Victus", "url": "ws://core:8796/device/ws"})
    assert json.loads(run(capsys, "status", "--json")[1])["paired"] is False
    host._key_path().write_text("not a real key")
    status = json.loads(run(capsys, "status", "--json")[1])
    assert status["paired"] is True and status["device_id"] == "dev_1"


def test_serve_refuses_when_not_paired(isolated, capsys):
    code, _, err = run(capsys, "serve")
    assert code == 2 and "Not paired" in err


# ------------------------------------------------------------------ install
def test_install_prints_one_line_per_step_and_succeeds(isolated, capsys, monkeypatch):
    monkeypatch.setenv("CINDRO_CODING_PATH", str(fake_npm(isolated)))
    code, out, err = run(capsys, "install", "claude")
    assert code == 0, out + err
    lines = out.splitlines()
    assert lines[0].startswith("[1/2] Installing Claude Code: ") and "@anthropic-ai/claude-code" in lines[0]
    assert "--prefix" in lines[0] and str(isolated / "home" / ".local") in lines[0]
    assert lines[1] == "[2/2] Checking that Claude Code runs"
    assert lines[2].startswith("Done: Claude Code 2.1.345 is installed.") and "login claude_code" in lines[2]
    assert len(lines) == 3
    assert "added 1 package" in err  # the installer's own output goes to stderr
    assert (isolated / "home" / ".local" / "bin" / "claude").is_file()


def test_install_json_lines(isolated, capsys, monkeypatch):
    monkeypatch.setenv("CINDRO_CODING_PATH", str(fake_npm(isolated)))
    code, out, _ = run(capsys, "install", "claude_code", "--json")
    events = [json.loads(line) for line in out.splitlines()]
    assert code == 0
    assert [e["state"] for e in events] == ["running", "running", "done"]
    assert events[0]["step"] == 1 and events[0]["steps"] == 2 and events[-1]["version"] == "2.1.345"


def test_install_failure_exits_non_zero(isolated, capsys, monkeypatch):
    monkeypatch.setenv("CINDRO_CODING_PATH", str(fake_npm(isolated)))
    monkeypatch.setenv("FAKE_NPM_FAIL", "1")
    code, out, _ = run(capsys, "install", "claude_code")
    assert code == 1
    assert out.splitlines()[0].startswith("[1/2] ")
    assert out.splitlines()[-1] == "Failed: Claude Code install step 1 failed: npm ERR! code E404"


def test_install_without_npm_or_installer_exits_non_zero(isolated, capsys):
    code, out, _ = run(capsys, "install", "codex")  # codex has no vendor installer, and there is no npm
    assert code == 2 and out.startswith("Failed: Cannot install Codex") and "Node.js" in out


def test_install_reports_a_cli_that_is_not_on_path(isolated, capsys, monkeypatch):
    tools = isolated / "tools"
    tools.mkdir()
    npm = tools / "npm"
    npm.write_text("#!/bin/sh\necho installed somewhere else\n")
    npm.chmod(0o755)
    monkeypatch.setenv("CINDRO_CODING_PATH", str(tools))
    code, out, _ = run(capsys, "install", "claude_code")
    assert code == 1 and out.splitlines()[-1].startswith("Failed: Claude Code was installed but `claude` is not on PATH")


# ------------------------------------------------------------------ login
def test_login_opens_the_cli_sign_in_in_a_terminal(fakes, capsys, monkeypatch):
    opened = []
    monkeypatch.setattr(environment_module, "_open_terminal", lambda argv: opened.append(argv) or True)
    code, out, _ = run(capsys, "login", "claude")
    assert code == 0 and "Opened the Claude Code sign-in" in out
    assert Path(opened[0][0]).name == "claude" and opened[0][1:] == ["/login"]

    code, out, _ = run(capsys, "login", "codex", "--json")
    assert code == 0 and json.loads(out)["opened"] is True and opened[1][1:] == ["login"]


def test_login_without_a_terminal_app_tells_the_command(fakes, capsys, monkeypatch):
    monkeypatch.setattr(environment_module, "_open_terminal", lambda argv: False)
    code, _, err = run(capsys, "login", "cursor")
    assert code == 1 and "cursor-agent login" in err


def test_login_here_runs_in_this_terminal(fakes, capsys, monkeypatch):
    calls = []

    def fake_call(argv, env):
        calls.append((argv, env))
        return 0

    monkeypatch.setattr(host.subprocess, "call", fake_call)
    monkeypatch.setattr(environment_module, "_open_terminal", lambda argv: pytest.fail("opened a terminal"))
    monkeypatch.delenv("CI", raising=False)
    assert run(capsys, "login", "codex", "--here")[0] == 0
    argv, env = calls[0]
    assert argv[1:] == ["login"] and "CI" not in env and "PYTHONPATH" not in env


def test_login_needs_the_cli_installed(isolated, capsys):
    code, _, err = run(capsys, "login", "claude_code")
    assert code == 2 and "not installed" in err and "install claude_code" in err
