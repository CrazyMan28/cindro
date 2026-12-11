"""``cindro-coding-provider``: share this computer's coding CLIs with Cindro.

    cindro-coding-provider pair --url ws://core:8796/device/ws --code CODE --fingerprint FP [--name NAME]
    cindro-coding-provider folders add ~/src
    cindro-coding-provider serve
    cindro-coding-provider status [--json]
    cindro-coding-provider agents [--json]
    cindro-coding-provider install claude_code
    cindro-coding-provider login claude_code

Pairing uses the code and fingerprint Core shows for a new provider
(Settings → Devices → Pair a computer, or ``mcp.provider.pair_start``).
"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import logging
import os
from pathlib import Path
import platform
import shlex
import socket
import subprocess
import sys
import threading
from collections import deque

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from . import environment as environment_module
from .agents import AGENTS, AgentCatalog, child_env, install_steps, interactive_env, login_command
from .environment import CodingEnvironment
from .provider import CodingProvider

WINDOWS = sys.platform == "win32"


def _sdk_path() -> None:
    """Find the provider SDK (computer_use_mcp.device_provider).

    Installed packages win; otherwise use the repo checkout next to this one
    (or CINDRO_COMPUTER_USE). The SDK module needs only cryptography and websockets.
    """
    try:
        import computer_use_mcp.device_provider  # noqa: F401
        return
    except ImportError:
        pass
    candidates = [os.environ.get("CINDRO_COMPUTER_USE", ""), str(Path(__file__).resolve().parents[2] / "computer-use")]
    for candidate in candidates:
        if candidate and (Path(candidate) / "computer_use_mcp" / "device_provider.py").is_file():
            sys.path.insert(0, candidate)
            return


_sdk_path()


def config_dir() -> Path:
    if os.environ.get("CINDRO_CODING_CONFIG"):
        return Path(os.environ["CINDRO_CODING_CONFIG"])
    if WINDOWS:
        return Path(os.environ.get("APPDATA", Path.home())) / "Cindro" / "coding"
    return Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "cindro-coding"


def state_dir() -> Path:
    if os.environ.get("CINDRO_CODING_STATE"):
        return Path(os.environ["CINDRO_CODING_STATE"])
    if WINDOWS:
        return Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Cindro" / "coding"
    return Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state")) / "cindro-coding"


class Config:
    def __init__(self, directory: Path):
        self.directory = directory
        self.path = directory / "config.json"

    def load(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def save(self, data: dict) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        if not WINDOWS:
            os.chmod(tmp, 0o600)
        os.replace(tmp, self.path)

    def update(self, **changes) -> dict:
        data = self.load() | changes
        self.save(data)
        return data

    # The permission revision changes whenever what is shared changes, so Core
    # re-checks every later call against the new grant.
    def bump(self, data: dict) -> dict:
        data["revision"] = int(data.get("revision", 0)) + 1
        self.save(data)
        return data


def _key_path() -> Path:
    return config_dir() / "provider-key.pem"


def is_paired(data: dict | None = None) -> bool:
    data = Config(config_dir()).load() if data is None else data
    return bool(data.get("device_id")) and _key_path().is_file()


def _load_identity(data: dict):
    from computer_use_mcp.device_provider import Identity
    key = serialization.load_pem_private_key(_key_path().read_bytes(), password=None)
    return Identity(key, data["core_fingerprint"], data.get("device_id", ""))


def make_environment(config: Config) -> CodingEnvironment:
    def policy():
        data = config.load()
        return bool(data.get("enabled", True)) and bool(data.get("roots")), int(data.get("revision", 0))

    def roots():
        return list(config.load().get("roots", []))

    caps = config.load().get("caps") or None
    return CodingEnvironment(state_dir(), policy, roots, AgentCatalog(), caps)


async def _pair(args) -> int:
    from computer_use_mcp.device_provider import Identity, enroll
    config = Config(config_dir())
    config.directory.mkdir(parents=True, exist_ok=True)
    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    name = args.name or f"{socket.gethostname()} ({platform.system()})"
    device_id = await enroll(args.url, Identity(key, args.fingerprint), {
        "name": name, "platform": "windows" if WINDOWS else "linux", "kind": "laptop", "pair_code": args.code})
    _key_path().write_bytes(pem)
    if not WINDOWS:
        os.chmod(_key_path(), 0o600)
    data = config.load() | {"url": args.url, "core_fingerprint": args.fingerprint, "device_id": device_id,
                            "name": name, "enabled": True}
    data.setdefault("roots", [])
    config.bump(data)
    print(json.dumps({"paired": True, "device_id": device_id, "name": name}))
    if not data["roots"]:
        print("Next: share a folder with `cindro-coding-provider folders add <path>`.", file=sys.stderr)
    if not WINDOWS:
        print("Then keep it running: `systemctl --user enable --now cindro-coding-provider` "
              "(or `cindro-coding-provider serve`).", file=sys.stderr)
    return 0


async def _serve(args) -> int:
    config = Config(config_dir())
    data = config.load()
    if not is_paired(data):
        print("Not paired yet: run `cindro-coding-provider pair` first.", file=sys.stderr)
        return 2
    from computer_use_mcp.device_provider import ExecutionJournal, serve
    environment = make_environment(config)
    provider = CodingProvider(environment)
    state_dir().mkdir(parents=True, exist_ok=True)
    journal = ExecutionJournal(state_dir() / "journal.sqlite")
    try:
        await serve(data["url"], _load_identity(data), provider, journal)
    finally:
        await environment.shutdown()
    return 0


def _folders(args) -> int:
    config = Config(config_dir())
    data = config.load()
    roots = list(data.get("roots", []))
    if args.action == "list":
        print("\n".join(roots) or "(no folders shared)")
        return 0
    path = str(Path(args.path).expanduser().resolve())
    if args.action == "add":
        if not Path(path).is_dir():
            print(f"{path} is not a folder", file=sys.stderr)
            return 2
        if path not in roots:
            roots.append(path)
    elif path in roots:
        roots.remove(path)
    data["roots"] = roots
    config.bump(data)
    print("\n".join(roots) or "(no folders shared)")
    return 0


_ALIASES = {"claude": "claude_code", "claude-code": "claude_code", "cursor-agent": "cursor"}


def _agent_id(value: str) -> str:
    agent = _ALIASES.get(value.strip().lower(), value.strip().lower())
    if agent not in AGENTS:
        raise argparse.ArgumentTypeError(f"unknown agent {value!r} (choose from {', '.join(AGENTS)})")
    return agent


def _yes(value) -> str:
    return "unknown" if value is None else "yes" if value else "no"


def _install_hint(info: dict) -> str:
    method = info.get("install") or {}
    if method.get("method") == "npm":
        return f"npm {method.get('package', '')}"
    if method.get("method") == "vendor":
        return "vendor installer"
    return method.get("reason", "")


def _agents_table(agents: list[dict]) -> str:
    rows = [("AGENT", "NAME", "INSTALLED", "VERSION", "SIGNED IN", "INSTALL VIA")]
    for info in agents:
        rows.append((info["agent"], info["label"], _yes(info["installed"]), info.get("version") or "-",
                     _yes(info["signed_in"]) if info["installed"] else "-", _install_hint(info)))
    widths = [max(len(row[i]) for row in rows) for i in range(len(rows[0]) - 1)]
    return "\n".join("  ".join(cell.ljust(width) for cell, width in zip(row, widths)) + "  " + row[-1]
                     for row in rows)


def _agents(args) -> int:
    agents = AgentCatalog().all()
    if args.json:
        print(json.dumps({"agents": agents}, indent=2))
    else:
        print(_agents_table(agents))
    return 0


def _status(args) -> int:
    config = Config(config_dir())
    data = config.load()
    environment = make_environment(config)
    status = {"paired": is_paired(data), "device_id": data.get("device_id", ""), "name": data.get("name", ""),
              "core": data.get("url", ""), "enabled": data.get("enabled", True),
              "folders": data.get("roots", []), "agents": environment.catalog.all(),
              "sessions": environment.sessions.list()}
    if args.json:
        print(json.dumps(status, indent=2))
        return 0
    if status["paired"]:
        print(f"Paired:   yes, as {status['name']!r} with {status['core']}")
    else:
        print("Paired:   no (run `cindro-coding-provider pair`)")
    print(f"Sharing:  {'on' if status['enabled'] else 'off'}")
    print("Folders:  " + (", ".join(status["folders"]) or "none (run `cindro-coding-provider folders add <path>`)"))
    running = [s for s in status["sessions"] if s.get("state") in {"running", "waiting", "idle"}]
    print(f"Sessions: {len(status['sessions'])} ({len(running)} active)")
    print()
    print(_agents_table(status["agents"]))
    return 0


class _Progress:
    """One line per install step: plain text, or JSON lines with ``--json``."""

    def __init__(self, agent: str, as_json: bool):
        self.agent, self.as_json = agent, as_json

    def step(self, number: int, total: int, message: str) -> None:
        if self.as_json:
            print(json.dumps({"agent": self.agent, "state": "running", "step": number, "steps": total,
                              "message": message}), flush=True)
        else:
            print(f"[{number}/{total}] {message}", flush=True)

    def end(self, ok: bool, message: str, **extra) -> None:
        if self.as_json:
            print(json.dumps({"agent": self.agent, "state": "done" if ok else "failed", "message": message} | extra),
                  flush=True)
        else:
            print(f"{'Done' if ok else 'Failed'}: {message}", flush=True)


def _run_step(argv: list[str], timeout: float) -> tuple[int, str]:
    """Run one install step; its output goes to stderr as it comes."""
    tail: deque[str] = deque(maxlen=12)
    try:
        process = subprocess.Popen(argv, env=child_env(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True, errors="replace")
    except OSError as exc:
        return 127, str(exc)
    timer = threading.Timer(timeout, process.kill)
    timer.start()
    try:
        for line in process.stdout:
            sys.stderr.write(line)
            sys.stderr.flush()
            if line.strip():
                tail.append(line.rstrip())
        code = process.wait()
    finally:
        timer.cancel()
    if code < 0:
        tail.append(f"timed out after {int(timeout)} s")
    return code, "\n".join(tail)


def _install(args) -> int:
    agent, label = args.agent, AGENTS[args.agent]["label"]
    progress = _Progress(agent, args.json)
    try:
        steps = install_steps(agent)
    except ValueError as exc:
        progress.end(False, f"Cannot install {label}: {exc}")
        return 2
    total = len(steps) + 1
    for number, argv in enumerate(steps, 1):
        progress.step(number, total, f"Installing {label}: {shlex.join(argv)}")
        code, tail = _run_step(argv, args.timeout)
        if code != 0:
            last = tail.splitlines()[-1] if tail else f"exit code {code}"
            progress.end(False, f"{label} install step {number} failed: {last}", exit_code=code, detail=tail)
            return 1
    progress.step(total, total, f"Checking that {label} runs")
    info = AgentCatalog().describe(agent)
    if not info["installed"]:
        progress.end(False, f"{label} was installed but `{AGENTS[agent]['binaries'][0]}` is not on PATH "
                            "(add ~/.local/bin to PATH and try again).")
        return 1
    message = f"{label} {info['version']} is installed.".replace("  ", " ")
    if info["signed_in"] is False:
        message += f" Sign in with: cindro-coding-provider login {agent}"
    progress.end(True, message, version=info["version"], signed_in=info["signed_in"])
    return 0


def _has_display() -> bool:
    if WINDOWS:
        return True
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _login(args) -> int:
    label = AGENTS[args.agent]["label"]
    try:
        argv = login_command(args.agent)
    except ValueError as exc:
        print(f"{exc}. Install it first: cindro-coding-provider install {args.agent}", file=sys.stderr)
        return 2
    command = shlex.join(argv)
    here = args.here or (not _has_display() and sys.stdin.isatty())
    if here:
        # The user's own terminal: the CLI's sign-in talks to them directly.
        return subprocess.call(argv, env=interactive_env())
    opened = environment_module._open_terminal(argv)
    if args.json:
        print(json.dumps({"agent": args.agent, "opened": bool(opened), "command": command}))
    if opened:
        if not args.json:
            print(f"Opened the {label} sign-in in a new terminal ({command}).")
        return 0
    print(f"No terminal app found to open the {label} sign-in. Run it yourself: {command}", file=sys.stderr)
    return 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cindro-coding-provider", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    pair = sub.add_parser("pair", help="Pair this computer with Cindro Core")
    pair.add_argument("--url", required=True, help="Core device URL, e.g. ws://cindro-core:8796/device/ws")
    pair.add_argument("--code", required=True)
    pair.add_argument("--fingerprint", required=True)
    pair.add_argument("--name", default="")
    sub.add_parser("serve", help="Run the provider (keep this running)")
    folders = sub.add_parser("folders", help="Folders coding agents may work in")
    folders.add_argument("action", choices=["add", "remove", "list"])
    folders.add_argument("path", nargs="?", default=".")
    status = sub.add_parser("status", help="Show pairing, folders, agents and sessions")
    status.add_argument("--json", action="store_true", help="Machine-readable output for the apps")
    agents = sub.add_parser("agents", help="Which coding CLIs are installed and signed in")
    agents.add_argument("--json", action="store_true", help="Machine-readable output for the apps")
    toggle = sub.add_parser("sharing", help="Turn coding on this computer on or off")
    toggle.add_argument("state", choices=["on", "off"])
    install = sub.add_parser("install", help="Install a coding CLI (one progress line per step)")
    install.add_argument("agent", type=_agent_id, metavar="{" + ",".join(AGENTS) + "}")
    install.add_argument("--json", action="store_true", help="Progress as JSON lines")
    install.add_argument("--timeout", type=float, default=900.0, help="Seconds per step (default 900)")
    login = sub.add_parser("login", help="Open a coding CLI's own sign-in in a terminal")
    login.add_argument("agent", type=_agent_id, metavar="{" + ",".join(AGENTS) + "}")
    login.add_argument("--here", action="store_true", help="Run the sign-in in this terminal instead")
    login.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    logging.basicConfig(level=os.environ.get("CINDRO_LOG", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    if args.command == "pair":
        return asyncio.run(_pair(args))
    if args.command == "serve":
        with contextlib.suppress(KeyboardInterrupt):
            return asyncio.run(_serve(args))
        return 0
    if args.command == "folders":
        return _folders(args)
    if args.command == "status":
        return _status(args)
    if args.command == "sharing":
        config = Config(config_dir())
        config.bump(config.load() | {"enabled": args.state == "on"})
        print(f"Coding on this computer is {args.state}.")
        return 0
    if args.command == "agents":
        return _agents(args)
    if args.command == "install":
        return _install(args)
    if args.command == "login":
        return _login(args)
    return 1


if __name__ == "__main__":
    sys.exit(main())
