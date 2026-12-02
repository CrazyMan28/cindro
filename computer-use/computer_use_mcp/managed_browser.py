"""Launch the desktop's Chromium and pair its bundled bridge to session engines."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit


def enabled() -> bool:
    return (os.name == "posix" and all(os.environ.get(key) for key in (
        "JARVIS_AGENT_RUNTIME_DIR", "JARVIS_AGENT_SWAYSOCK",
        "JARVIS_DESKTOP_PROFILE_DIR", "JARVIS_AGENT_BROWSER_TOKEN",
    )))


def accepts_token(token: str | None) -> bool:
    expected = os.environ.get("JARVIS_AGENT_BROWSER_TOKEN", "")
    return bool(token and expected and hmac.compare_digest(token.encode(), expected.encode()))


def _extension_dir() -> Path:
    return Path(os.environ["JARVIS_AGENT_RUNTIME_DIR"]) / "desktop-browser"


def extension_origin() -> str:
    # Chromium's ID for an unpacked extension without a manifest key is
    # the first 128 bits of SHA-256 over its canonical path, encoded a–p.
    digest = hashlib.sha256(os.fsencode(_extension_dir().resolve())).hexdigest()[:32]
    extension_id = digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))
    return f"chrome-extension://{extension_id}"


def _chromium_program() -> str:
    override = os.environ.get("JARVIS_AGENT_CHROMIUM_BIN")
    names = (override,) if override else ("chromium", "chromium-browser")
    for name in names:
        if executable := shutil.which(name):
            return executable
    raise RuntimeError("The isolated desktop needs Chromium. Install it on cindro-core.")


def owns_program(program: str) -> bool:
    if not (resolved := shutil.which(program)):
        return False
    try:
        return Path(resolved).resolve() == Path(_chromium_program()).resolve()
    except RuntimeError:
        return False


def _valid_browser_argument(argument: str) -> bool:
    if argument in {"--new-window", "--new-tab", "about:blank"}:
        return True
    try:
        parsed = urlsplit(argument)
        return (parsed.scheme in {"http", "https"} and bool(parsed.hostname) and
                not any(ch.isspace() or ord(ch) < 32 for ch in argument))
    except ValueError:
        return False


def _stage_extension() -> Path:
    target = _extension_dir()
    if not (target / "sessions.json").is_file():
        raise RuntimeError("The desktop browser pairing is unavailable")
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
    source = base / "extension"
    # Keep registrations under daemon ownership. Bundle files are copied once
    # per compositor by the launch lock, before any browser can load them.
    if not (target / "manifest.json").is_file():
        for path in source.iterdir():
            if path.is_file() and path.name != "manifest.json":
                shutil.copyfile(path, target / path.name)
        manifest = target / "manifest.json.new"
        settings = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
        settings["name"] = "Cindro Desktop Browser"
        settings.pop("options_page", None)
        settings["action"].pop("default_popup", None)
        manifest.write_text(json.dumps(settings), encoding="utf-8")
        manifest.replace(target / "manifest.json")
    return target


def _already_running() -> bool:
    if os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1":
        from computer_use_mcp.browser_bridge import bridge
        # The browser lives in Sway's PID namespace. Only its authenticated
        # bridge handshake proves readiness to this engine's namespace.
        if bridge.connected and bridge._ready.is_set():
            return True
    profile = Path(os.environ["JARVIS_DESKTOP_PROFILE_DIR"])
    try:
        pid = int((profile / "SingletonLock").readlink().name.rsplit("-", 1)[1])
    except (OSError, ValueError, IndexError):
        return False
    try:
        args = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")
        if os.fsencode(f"--user-data-dir={profile}") in args:
            return True
    except OSError:
        pass
    # Engine and compositor can be in distinct PID namespaces. Resolve the
    # profile lock's PID through Sway, whose namespace also owns Chromium,
    # rather than mistaking an unrelated engine-namespace PID for the browser.
    try:
        result = subprocess.run(["swaymsg", "-s", os.environ["JARVIS_AGENT_SWAYSOCK"],
                                 "-t", "get_tree"], capture_output=True, text=True, timeout=3)
        if result.returncode != 0:
            return False
        tree = json.loads(result.stdout)
        stack = [tree]
        while stack:
            node = stack.pop()
            if node.get("pid") == pid:
                app = str(node.get("app_id") or node.get("window_properties", {}).get("class", "")).lower()
                if "chromium" in app:
                    return True
            stack.extend(node.get("nodes", []))
            stack.extend(node.get("floating_nodes", []))
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return False


def launch(args: list[str] | None = None) -> list[str]:
    """Run Chromium from Sway, independent of the engine that requested it."""
    import fcntl

    from computer_use_mcp.apps import _managed_chromium_flags

    if args and not all(_valid_browser_argument(arg) for arg in args):
        raise ValueError("The bot desktop manages Chromium's options. Pass a web address or --new-window.")
    with (_extension_dir() / "launch.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args is None and _already_running():
            return []
        extension = _stage_extension()
        argv = [_chromium_program(), *_managed_chromium_flags(), f"--load-extension={extension}",
                f"--disable-extensions-except={extension}",
                *(args or ["about:blank"])]
        command = ["swaymsg", "-s", os.environ["JARVIS_AGENT_SWAYSOCK"], "exec", "--", shlex.join(argv)]
        environment = dict(os.environ)
        if getattr(sys, "frozen", False):
            original = environment.pop("LD_LIBRARY_PATH_ORIG", None)
            if original is None:
                environment.pop("LD_LIBRARY_PATH", None)
            else:
                environment["LD_LIBRARY_PATH"] = original
        result = subprocess.run(command, capture_output=True, text=True, timeout=10, env=environment)
        if result.returncode != 0:
            raise RuntimeError(f"Chromium launch failed inside the bot desktop: {result.stderr.strip()}")
        if result.stdout:
            acknowledgement = json.loads(result.stdout)
            if (not isinstance(acknowledgement, list) or not acknowledgement or
                    any(not row.get("success") for row in acknowledgement)):
                raise RuntimeError("The desktop refused the Chromium launch")
        if os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1":
            # wait_for_connection() awaits the actual authenticated extension
            # hello and control/privacy acknowledgement. A profile PID cannot
            # establish readiness across distinct PID namespaces.
            return argv
        deadline = time.monotonic() + 10
        while not _already_running() and time.monotonic() < deadline:
            time.sleep(0.05)
        if not _already_running():
            raise RuntimeError("Chromium did not start with this desktop's private profile; inspect its startup diagnostics")
        return argv


async def wait_for_connection(ready: asyncio.Event) -> None:
    try:
        await asyncio.to_thread(launch)
        await asyncio.wait_for(ready.wait(), 35)
    except TimeoutError:
        raise RuntimeError("Chromium opened but its isolated browser bridge did not connect") from None
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuntimeError(f"Cannot start the desktop Chromium: {exc}") from exc
