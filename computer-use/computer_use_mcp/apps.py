"""Enumerate and launch desktop applications (.desktop entries).

Launching goes through `systemd-run --user` with the ACTIVE session's env so
apps get the right Wayland display, land in their own transient unit (they
survive MCP server restarts — a plain child would die with the service
cgroup), and work for remote agents that have no shell here. Exec= field
codes (%u/%f/...) are stripped rather than going through gio, because gio
exits right after spawning and systemd would reap the orphaned app.
"""

from __future__ import annotations

import configparser
import json
import os
import shlex
import shutil
import subprocess
import time
from pathlib import Path

from computer_use_mcp import managed_browser, session, windows

# Chromium-family browsers are SINGLE-INSTANCE per --user-data-dir: launching
# `google-chrome` with the user's default profile reconnects to whatever Chrome
# is already running (on the user's REAL screen) and just opens a tab there —
# NOT in the nested agent desktop. To keep the agent's browser confined to its
# own desktop we give it a private profile dir.
_CHROMIUM_HINTS = ("chrome", "chromium", "brave", "msedge", "microsoft-edge",
                   "vivaldi", "opera")


def _agent_profile_dir(subdir: str) -> Path:
    """A per-agent-session writable dir, e.g. ~/.local/share/jarvis/agent/<sid>/<subdir>."""
    sid = os.environ.get("JARVIS_AGENT_SESSION", "default")
    data = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "jarvis"
    d = Path(os.environ.get("JARVIS_DATA_DIR") or data) / "agent" / sid / subdir
    d.mkdir(parents=True, exist_ok=True)
    return d



def _seed_desktop_downloads(profile: str, downloads: str) -> None:
    """Set the first-run download destination without rewriting a live profile."""
    preferences = Path(profile) / "Default" / "Preferences"
    preferences.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        fd = os.open(preferences, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        json.dump({"download": {"default_directory": downloads, "directory_upgrade": True,
                                "prompt_for_download": False}}, file)

def _managed_chromium_flags() -> list[str]:
    profile = os.environ["JARVIS_DESKTOP_PROFILE_DIR"]
    downloads = os.environ.get("JARVIS_DESKTOP_DOWNLOADS_DIR")
    if downloads:
        _seed_desktop_downloads(profile, downloads)
    flags = [f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
             "--ozone-platform=wayland", "--disable-background-mode", "--restore-last-session"]
    if os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1":
        # The namespace has no external interface. Only its own loopback engine
        # bypasses the domain-filtering egress broker; Chromium's sandbox stays on.
        flags.append("--proxy-server=http://127.0.0.1:3128")
        # Host root is unmapped and privilege elevation is prohibited here.
        # Exclude the unusable legacy SUID helper, retaining Chromium's own
        # user/PID/network namespaces and seccomp renderer sandbox. Chromium
        # fails closed if its unprivileged namespace backend is unavailable.
        flags.append("--disable-setuid-sandbox")
    return flags


def _isolate_browser_argv(argv: list[str], *, managed_profile: bool = True) -> list[str]:
    """For an AGENT-desktop launch of a chromium-family browser, force a private
    --user-data-dir (+ skip first-run prompts) so it opens a FRESH instance inside
    the nested compositor instead of hijacking the user's real Chrome window."""
    if not argv:
        return argv
    exe = Path(argv[0]).name.lower()
    if not any(h in exe for h in _CHROMIUM_HINTS):
        return argv
    managed = os.environ.get("JARVIS_DESKTOP_PROFILE_DIR")
    if any(a == "--user-data-dir" or a.startswith("--user-data-dir=") for a in argv):
        if managed:
            raise ValueError("The bot desktop manages the browser profile for this launch.")
        return argv  # legacy desktop with an explicit profile
    # E12.05: a profile the daemon granted this session (browser_profile_use) —
    # owned by a bot + trust domain, locked to us; vault-bound ones expose a
    # DevTools port ONLY for the daemon's own login fill (agents can't use CDP there).
    granted = os.environ.get("JARVIS_BROWSER_PROFILE_DIR", "")
    if granted:
        return [argv[0], f"--user-data-dir={granted}", "--remote-debugging-port=0",
                "--remote-allow-origins=http://127.0.0.1", "--no-first-run",
                "--no-default-browser-check"] + argv[1:]
    if managed and managed_profile:
        return [argv[0], *_managed_chromium_flags(), *argv[1:]]
    profile = Path(managed) / "other-browsers" / exe if managed else _agent_profile_dir("chrome")
    return [argv[0], f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check", *argv[1:]]


APP_DIRS = [
    Path.home() / ".local/share/applications",
    Path.home() / ".local/share/flatpak/exports/share/applications",
    Path("/var/lib/flatpak/exports/share/applications"),
    Path("/var/lib/snapd/desktop/applications"),
    Path("/usr/local/share/applications"),
    Path("/usr/share/applications"),
]


def list_apps(filter_text: str | None = None) -> list[dict]:
    apps: dict[str, dict] = {}
    for d in APP_DIRS:  # earlier dirs shadow later ones (XDG precedence)
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*.desktop")):
            app_id = f.stem
            if app_id in apps:
                continue
            cp = configparser.RawConfigParser(strict=False)
            try:
                cp.read(f, encoding="utf-8")
            except (configparser.Error, OSError, UnicodeDecodeError):
                continue
            if not cp.has_section("Desktop Entry"):
                continue
            e = dict(cp.items("Desktop Entry"))
            if e.get("type", "Application") != "Application":
                continue
            if e.get("nodisplay", "").lower() == "true" or e.get("hidden", "").lower() == "true":
                continue
            if not e.get("exec"):
                continue
            apps[app_id] = {
                "id": app_id,
                "name": e.get("name", app_id),
                "comment": e.get("comment", ""),
                "exec": e["exec"],
                "terminal": e.get("terminal", "").lower() == "true",
                "path": str(f),
            }
    out = sorted(apps.values(), key=lambda a: a["name"].lower())
    if filter_text:
        ft = filter_text.lower()
        out = [a for a in out
               if ft in a["id"].lower() or ft in a["name"].lower() or ft in a["comment"].lower()]
    return out


def _resolve(app: str) -> dict | None:
    apps = list_apps()
    al = app.lower()
    for a in apps:
        if a["id"].lower() == al or a["name"].lower() == al:
            return a
    for pool in (
        [a for a in apps if a["id"].lower().startswith(al) or a["name"].lower().startswith(al)],
        [a for a in apps if al in a["id"].lower() or al in a["name"].lower()],
    ):
        if len(pool) == 1:
            return pool[0]
        if pool:
            names = ", ".join(f"{a['id']} ({a['name']})" for a in pool[:8])
            raise RuntimeError(f"Ambiguous app {app!r} — candidates: {names}")
    return None


def _exec_argv(exec_line: str) -> list[str]:
    """Strip .desktop Exec field codes (%u, %F, ...) down to a plain argv."""
    argv = [t for t in shlex.split(exec_line) if not (t.startswith("%") and len(t) == 2)]
    if not argv:
        raise RuntimeError(f"Unusable Exec line: {exec_line!r}")
    return argv


def _default_which() -> str:
    """When this engine is bound to a nested agent desktop (the daemon set
    JARVIS_AGENT_*), app launches must land THERE by default — not on the host
    seat. Outside agent mode the default stays the real active session."""
    return "agent" if session.compositor_hint() == "agent" else "active"


def launch(app: str, wait_for_window: bool = True, timeout: float = 10.0,
           which: str | None = None) -> dict:
    if which is None:
        which = _default_which()
    info = session.get_session(which)
    is_agent = info.kind == "agent"
    entry = _resolve(app)
    if entry:
        # A terminal .desktop entry on the host seat just nests gio/xterm wrongly,
        # so it's refused there; in the nested agent desktop a terminal IS a
        # first-class window we want to open, so allow it.
        if entry["terminal"] and not is_agent:
            raise RuntimeError(f"{entry['name']} is a terminal app — run it from a shell instead.")
        argv = _exec_argv(entry["exec"])
        label = entry["name"]
    else:
        argv = shlex.split(app)
        if shutil.which(argv[0]) is None:
            raise RuntimeError(
                f"No installed app or command matches {app!r}. Use app_list to see "
                "installed applications."
            )
        label = app

    env = info.env()
    # Scope window polling to THIS session. In agent mode this avoids the host
    # KDE branch (kscreen-doctor blocks ~10s while the screen is locked), which
    # otherwise makes wait_for_window — and the whole MCP call — time out.
    win_scope = info.kind if is_agent else "all"
    before = {w["id"] for w in windows.list_windows(win_scope) if "error" not in w}

    managed = is_agent and managed_browser.enabled()
    office_result = None
    office_unavailable = None
    if is_agent and os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1":
        from computer_use_mcp import tools_office
        office_kind = tools_office.managed_launch_kind(argv)
        if office_kind:
            try:
                office_result = tools_office.launch(office_kind)
            except tools_office.OfficeDependencyUnavailable as exc:
                office_unavailable = str(exc)
    if office_result is not None:
        unit = None
    elif managed and not os.environ.get("JARVIS_BROWSER_PROFILE_DIR") and managed_browser.owns_program(argv[0]):
        argv = managed_browser.launch(argv[1:] or ["about:blank"])
        unit = None
    elif is_agent:
        # Confine single-instance browsers to a private profile so they open in
        # the nested desktop instead of hijacking the user's real browser window.
        argv = _isolate_browser_argv(argv, managed_profile=not managed)
        # Launch INTO the nested compositor: `swaymsg exec` spawns the process as
        # a child of the nested sway, which inherits that sway's WAYLAND_DISPLAY
        # so the window maps on HEADLESS-1 (never the host seat). systemd-run with
        # the host bus would instead spawn under the user manager on wayland-0.
        if not info.swaysock:
            raise RuntimeError("agent session has no swaysock — nested compositor not ready")
        cmd = ["swaymsg", "-s", info.swaysock, "exec", "--",
               " ".join(shlex.quote(a) for a in argv)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, env=env)
        if proc.returncode != 0:
            raise RuntimeError(
                f"swaymsg exec failed: {proc.stderr.strip() or proc.stdout.strip()}")
        unit = None
    else:
        unit = f"cu-app-{int(time.time() * 1000)}"
        cmd = ["systemd-run", "--user", "--collect", "--quiet", f"--unit={unit}"]
        for key in ("WAYLAND_DISPLAY", "DISPLAY", "XDG_RUNTIME_DIR",
                    "DBUS_SESSION_BUS_ADDRESS", "SWAYSOCK", "XDG_SESSION_TYPE"):
            if key in env:
                cmd.append(f"--setenv={key}={env[key]}")
        cmd += ["--", *argv]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        if proc.returncode != 0:
            raise RuntimeError(f"systemd-run failed: {proc.stderr.strip()}")

    result = {"launched": label, "argv": argv, "unit": unit,
              "which": info.kind, "new_windows": []}
    if office_result is not None:
        result["office"] = office_result
    elif office_unavailable:
        result["office_automation_unavailable"] = office_unavailable
    if wait_for_window:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            time.sleep(0.5)
            current = [w for w in windows.list_windows(win_scope) if "error" not in w]
            new = [w for w in current if w["id"] not in before]
            if new:
                result["new_windows"] = new
                break
        if not result["new_windows"]:
            # Single-instance apps just raise their existing window.
            al = label.lower()
            existing = [w for w in windows.list_windows(win_scope) if "error" not in w
                        and (al in (w.get("app") or "").lower() or al in (w.get("title") or "").lower())]
            result["existing_windows"] = existing
            result["note"] = ("no new window appeared (single-instance app already running, "
                              "still starting, or background service); see existing_windows")
    return result
