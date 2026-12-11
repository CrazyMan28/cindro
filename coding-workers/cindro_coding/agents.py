"""Find, describe and install the coding CLIs (Claude Code, Codex, Cursor).

Nothing here runs a shell except the explicit, approved vendor installer
(``install_steps``). Detection runs ``<cli> --version`` with a short timeout and
caches the answer, so a provider report never waits on a slow CLI.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import time

WINDOWS = sys.platform == "win32"

AGENTS: dict[str, dict] = {
    "claude_code": {
        "label": "Claude Code",
        "binaries": ["claude"],
        "npm": "@anthropic-ai/claude-code",
        "login": ["claude", "/login"],
        "vendor_linux": "curl -fsSL https://claude.ai/install.sh | bash",
        "vendor_windows": "irm https://claude.ai/install.ps1 | iex",
    },
    "codex": {
        "label": "Codex",
        "binaries": ["codex"],
        "npm": "@openai/codex",
        "login": ["codex", "login"],
        "vendor_linux": "",
        "vendor_windows": "",
    },
    "cursor": {
        "label": "Cursor",
        "binaries": ["cursor-agent", "agent"],
        "npm": "",
        "login": ["cursor-agent", "login"],
        "vendor_linux": "curl https://cursor.com/install -fsS | bash",
        "vendor_windows": "irm 'https://cursor.com/install?win32=true' | iex",
    },
}

_VERSION = re.compile(r"(\d+\.\d+(?:\.\d+)?(?:[-+.][0-9A-Za-z.]+)?)")
_CACHE_SECONDS = 60.0


def home() -> Path:
    return Path(os.environ.get("CINDRO_CODING_HOME") or Path.home())


def _extra_paths() -> list[str]:
    """Where installers put CLIs that a service's PATH often misses."""
    base = home()
    paths = [base / ".local" / "bin", base / ".npm-global" / "bin", base / ".cursor" / "bin",
             base / ".claude" / "local"]
    if WINDOWS:
        appdata = Path(os.environ.get("APPDATA", base / "AppData" / "Roaming"))
        local = Path(os.environ.get("LOCALAPPDATA", base / "AppData" / "Local"))
        paths += [appdata / "npm", local / "cursor-agent", local / "Programs" / "cursor-agent", base / ".local" / "bin"]
    return [str(p) for p in paths]


def search_path() -> str:
    parts = [p for p in os.environ.get("CINDRO_CODING_PATH", "").split(os.pathsep) if p]
    parts += os.environ.get("PATH", "").split(os.pathsep)
    parts += _extra_paths()
    seen: list[str] = []
    for part in parts:
        if part and part not in seen:
            seen.append(part)
    return os.pathsep.join(seen)


def which(agent: str) -> str | None:
    for name in AGENTS[agent]["binaries"]:
        found = shutil.which(name, path=search_path())
        if found:
            return found
    return None


def command_for(executable: str) -> list[str]:
    """argv prefix that starts ``executable`` without a shell.

    npm puts ``.cmd`` shims on Windows. Running a batch file goes through
    cmd.exe and its quoting rules, so resolve the shim to ``node <script>``.
    """
    if not WINDOWS or not executable.lower().endswith((".cmd", ".bat")):
        return [executable]
    try:
        text = Path(executable).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return [executable]
    match = re.search(r'"%(?:~)?dp0%?\\([^"]+\.(?:c?js|mjs))"', text, re.IGNORECASE)
    node = shutil.which("node", path=search_path())
    if match and node:
        return [node, str(Path(executable).parent / match.group(1))]
    exe = re.search(r'"%(?:~)?dp0%?\\([^"]+\.exe)"', text, re.IGNORECASE)
    if exe:
        return [str(Path(executable).parent / exe.group(1))]
    return [executable]


def _signed_in(agent: str) -> bool | None:
    base = home()
    if agent == "claude_code":
        if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"):
            return True
        if (base / ".claude" / ".credentials.json").is_file():
            return True
        config = base / ".claude.json"
        try:
            data = json.loads(config.read_text(encoding="utf-8"))
            if data.get("oauthAccount") or data.get("primaryApiKey"):
                return True
        except (OSError, ValueError):
            pass
        # macOS/Windows keep the token in the OS keychain: not visible from here.
        return None if WINDOWS else False
    if agent == "codex":
        codex_home = Path(os.environ.get("CODEX_HOME") or base / ".codex")
        if os.environ.get("OPENAI_API_KEY") or (codex_home / "auth.json").is_file():
            return True
        return False
    if agent == "cursor":
        if os.environ.get("CURSOR_API_KEY"):
            return True
        for candidate in (base / ".cursor" / "cli-config.json", base / ".config" / "cursor" / "auth.json"):
            try:
                data = json.loads(candidate.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if data.get("authInfo") or data.get("accessToken") or data.get("auth"):
                return True
        return None
    return None


class AgentCatalog:
    """Cached detection of every coding CLI on this computer."""

    def __init__(self, runner=subprocess.run):
        self._runner = runner
        self._lock = threading.Lock()
        self._cache: dict[str, tuple[float, dict]] = {}

    def invalidate(self) -> None:
        with self._lock:
            self._cache.clear()

    def describe(self, agent: str) -> dict:
        now = time.monotonic()
        with self._lock:
            cached = self._cache.get(agent)
            if cached and now - cached[0] < _CACHE_SECONDS:
                return dict(cached[1])
        info = self._detect(agent)
        with self._lock:
            self._cache[agent] = (now, info)
        return dict(info)

    def all(self) -> list[dict]:
        return [self.describe(agent) for agent in AGENTS]

    def _detect(self, agent: str) -> dict:
        spec = AGENTS[agent]
        path = which(agent)
        info = {"agent": agent, "label": spec["label"], "installed": bool(path), "version": "",
                "signed_in": None, "install": install_method(agent)}
        if not path:
            info["signed_in"] = False
            return info
        try:
            done = self._runner(command_for(path) + ["--version"], capture_output=True, text=True, timeout=8,
                                env=child_env(), stdin=subprocess.DEVNULL)
            match = _VERSION.search((done.stdout or "") + " " + (done.stderr or ""))
            info["version"] = match.group(1) if match else ""
        except (OSError, subprocess.SubprocessError):
            info["installed"] = False
        info["signed_in"] = _signed_in(agent)
        return info


def child_env(extra: dict | None = None) -> dict:
    env = dict(os.environ)
    env["PATH"] = search_path()
    # A provider started by Cindro's engine may inherit a Python path that
    # breaks Python-based tools the CLI runs.
    env.pop("PYTHONPATH", None)
    env.setdefault("NO_COLOR", "1")
    env.setdefault("CI", "1")
    if extra:
        env.update(extra)
    return env


def interactive_env() -> dict:
    """Environment for a CLI the user drives by hand (its own sign-in).

    Like ``child_env`` but without the CI/NO_COLOR defaults, which make some
    CLIs skip their interactive prompts.
    """
    env = child_env()
    for key in ("CI", "NO_COLOR"):
        if key not in os.environ:
            env.pop(key, None)
    return env


def install_method(agent: str) -> dict:
    spec = AGENTS[agent]
    npm = shutil.which("npm", path=search_path())
    if spec["npm"] and npm:
        return {"method": "npm", "package": spec["npm"]}
    vendor = spec["vendor_windows" if WINDOWS else "vendor_linux"]
    if vendor:
        return {"method": "vendor", "command": vendor}
    return {"method": "unavailable", "reason": "Install Node.js first (npm is needed for this CLI)."}


def install_steps(agent: str) -> list[list[str]]:
    """argv lists that install ``agent``. Raises ValueError when impossible."""
    method = install_method(agent)
    if method["method"] == "npm":
        npm = shutil.which("npm", path=search_path())
        prefix = []
        # A user-level prefix avoids sudo on Linux; Windows npm is per-user already.
        if not WINDOWS:
            prefix = ["--prefix", str(home() / ".local")]
        return [command_for(npm) + ["install", "-g", *prefix, method["package"]]]
    if method["method"] == "vendor":
        if WINDOWS:
            shell = shutil.which("powershell", path=search_path()) or "powershell"
            return [[shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", method["command"]]]
        shell = shutil.which("bash", path=search_path()) or "/bin/bash"
        return [[shell, "-c", method["command"]]]
    raise ValueError(method["reason"])


def login_command(agent: str) -> list[str]:
    path = which(agent)
    if not path:
        raise ValueError(f"{AGENTS[agent]['label']} is not installed")
    return command_for(path) + AGENTS[agent]["login"][1:]
