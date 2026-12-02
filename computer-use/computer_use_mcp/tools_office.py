"""Personal desktop Office tools using the distribution's PyUNO interpreter."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from urllib.parse import unquote
import uuid

from computer_use_mcp import desktop_control

WORKER = Path(__file__).with_name("office_uno_worker.py")
SYSTEM_PYTHON = "/usr/bin/python3"
_PIPE_NAME = "cindro_" + uuid.uuid4().hex
_office_process: subprocess.Popen | None = None
_MAX_REQUEST = 2 * 1024 * 1024
_MAX_RESPONSE = 4 * 1024 * 1024
_TIMEOUT = 25
_PROFILE_PARENT = Path(".local/state/cindro-office")
_PROFILE_DEFAULTS = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Misc">
    <prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop>
    <prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop>
    <prop oor:name="CrashReport" oor:op="fuse"><value>false</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
  </item>
  <item oor:path="/org.openoffice.Setup/Product">
    <prop oor:name="WhatsNew" oor:op="fuse"><value>false</value></prop>
  </item>
</oor:items>
"""
_OFFICE_LAUNCH_ARGUMENTS = {
    ("localc",): "excel", ("libreoffice", "--calc"): "excel", ("soffice", "--calc"): "excel",
    ("lowriter",): "word", ("libreoffice", "--writer"): "word", ("soffice", "--writer"): "word",
    ("loimpress",): "powerpoint", ("libreoffice", "--impress"): "powerpoint",
    ("soffice", "--impress"): "powerpoint",
}


class OfficeDependencyUnavailable(RuntimeError):
    """The installed GUI can run without its managed automation worker."""


def _scope() -> tuple[Path, Path]:
    if (sys.platform != "linux" or os.environ.get("CINDRO_ISOLATED_DESKTOP") != "1"
            or not os.environ.get("JARVIS_AGENT_SESSION")):
        raise PermissionError("Office automation requires an isolated Linux personal computer")
    try:
        runtime = Path(os.environ["JARVIS_AGENT_RUNTIME_DIR"]).resolve(strict=True)
        home = Path(os.environ["HOME"]).resolve(strict=True)
        display = (runtime / os.environ["WAYLAND_DISPLAY"]).resolve(strict=True)
        if (not display.is_relative_to(runtime) or not display.is_socket()
                or runtime != Path(os.environ["XDG_RUNTIME_DIR"]).resolve(strict=True)):
            raise ValueError("invalid compositor binding")
    except (KeyError, OSError, ValueError):
        raise RuntimeError("The isolated Wayland desktop is unavailable") from None
    return home, runtime


def _app_environment(home: Path, runtime: Path) -> dict[str, str]:
    # The packaged engine and distribution binaries use different C libraries.
    # Pass no engine bearer, signing material, loader or Python variables.
    environment = {
        "HOME": str(home), "XDG_RUNTIME_DIR": str(runtime),
        "WAYLAND_DISPLAY": os.environ["WAYLAND_DISPLAY"],
        "XDG_DATA_HOME": os.environ.get("XDG_DATA_HOME", str(home / ".local/share")),
        "XDG_CONFIG_HOME": os.environ.get("XDG_CONFIG_HOME", str(home / ".config")),
        "XDG_CACHE_HOME": os.environ.get("XDG_CACHE_HOME", str(home / ".cache")),
        "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8",
        "SAL_USE_VCLPLUGIN": "gtk3", "GDK_BACKEND": "wayland",
        "GTK_USE_PORTAL": "0", "XDG_SESSION_TYPE": "wayland",
    }
    session_bus = os.environ.get("DBUS_SESSION_BUS_ADDRESS", "")
    if unquote(session_bus) == f"unix:path={runtime / '.dbus'}":
        environment["DBUS_SESSION_BUS_ADDRESS"] = session_bus
    return environment


def _file_roots(home: Path) -> list[Path]:
    allowed = [home]
    for key in ("JARVIS_DESKTOP_DOWNLOADS_DIR", "JARVIS_DESKTOP_SCRATCH_DIR"):
        if os.environ.get(key):
            allowed.append(Path(os.environ[key]).resolve())
    for root in json.loads(os.environ.get("JARVIS_DESKTOP_WORKSPACE_ROOTS", "[]")):
        allowed.append(Path(root).resolve())
    return allowed


def _file_path(path: str, *, existing: bool) -> str:
    home, _runtime = _scope()
    source = Path(path).expanduser()
    if not source.is_absolute():
        source = home / source
    if source.is_symlink() and not existing:
        raise ValueError("Choose a regular output file, without symbolic links")
    file = source.resolve(strict=existing)
    if (not any(file != root and file.is_relative_to(root) for root in _file_roots(home))
            or file.is_relative_to(home / _PROFILE_PARENT)):
        raise PermissionError("Office files must be in this computer's private document roots")
    if (not file.parent.is_dir() or (existing and not file.is_file())
            or (file.exists() and not file.is_file())):
        raise ValueError("Choose an existing regular input file or an output in an existing folder")
    return str(file)


def _stop_office() -> None:
    global _office_process
    if _office_process is not None and _office_process.poll() is None:
        # This process group was launched inside this engine's private namespace.
        try:
            os.killpg(_office_process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        _office_process.wait(timeout=2)
    _office_process = None


def _running() -> bool:
    return _office_process is not None and _office_process.poll() is None


def _isolate(argv: list[str]) -> list[str]:
    # Office imports untrusted files. The process and its UNO client share only
    # the engine's private /tmp and desktop mounts, with separate PID namespaces
    # and no visibility of the engine endpoint or configuration.
    if not os.path.isfile("/usr/bin/bwrap"):
        raise OfficeDependencyUnavailable("bubblewrap is missing from the personal computer")
    command = ["/usr/bin/bwrap", "--unshare-user", "--unshare-pid", "--unshare-net", "--die-with-parent",
               "--cap-drop", "ALL", "--bind", "/", "/", "--proc", "/proc", "--dev", "/dev"]
    endpoint = os.environ.get("COMPUTER_USE_UDS")
    if endpoint:
        command += ["--tmpfs", str(Path(endpoint).parent.parent)]
    config = os.environ.get("CU_CONFIG_DIR")
    if config:
        command += ["--tmpfs", config]
    return [*command, "--", *argv]


def _start_office(home: Path, env: dict[str, str]) -> None:
    global _office_process
    if _running():
        return
    if not WORKER.is_file() or not os.path.isfile(SYSTEM_PYTHON):
        raise OfficeDependencyUnavailable("The LibreOffice PyUNO worker is not installed")
    program = shutil.which("libreoffice", path=env["PATH"]) or shutil.which("soffice", path=env["PATH"])
    if not program:
        raise OfficeDependencyUnavailable("LibreOffice is not installed in this computer")
    owner = hashlib.sha256(os.environ["JARVIS_AGENT_SESSION"].encode()).hexdigest()[:24]
    profile = home / _PROFILE_PARENT / owner
    profile.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not profile.resolve().is_relative_to(home):
        raise PermissionError("The Office profile must be inside the personal computer")
    prefs = profile / "user" / "registrymodifications.xcu"
    prefs.parent.mkdir(mode=0o700, exist_ok=True)
    try:
        with prefs.open("x", encoding="utf-8") as defaults:
            defaults.write(_PROFILE_DEFAULTS)
    except FileExistsError:
        pass
    _office_process = subprocess.Popen(
        _isolate([program, "-env:UserInstallation=" + profile.as_uri(),
                  "--nodefault", "--norestore", "--nofirststartwizard",
                  f"--accept=pipe,name={_PIPE_NAME};urp;StarOffice.ServiceManager"]),
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env=env, cwd=home, start_new_session=True,
    )


def _worker(operation: str, *, start: bool = False, **arguments) -> dict:
    home, runtime = _scope()
    environment = _app_environment(home, runtime)
    if operation in {"open", "excel_run", "sheet_shortcut", "word_save", "ppt_export"}:
        arguments["roots"] = [str(root) for root in _file_roots(home)]
    request = json.dumps({"operation": operation, "arguments": arguments}, ensure_ascii=False).encode()
    if len(request) > _MAX_REQUEST:
        raise ValueError("Office request exceeds 2 MiB")
    with desktop_control.input_guard():
        if start:
            _start_office(home, environment)
        elif operation != "status" and not _running():
            raise RuntimeError("Open a document with office_open or create one with an Office tool first")
        pipe = _PIPE_NAME if _running() else ""
        with tempfile.TemporaryFile() as incoming, tempfile.TemporaryFile() as outgoing:
            incoming.write(request)
            incoming.seek(0)
            process = subprocess.Popen(
                _isolate([SYSTEM_PYTHON, "-I", str(WORKER), pipe]),
                stdin=incoming, stdout=outgoing, stderr=subprocess.DEVNULL,
                env=environment, cwd=home,
            )
            deadline = time.monotonic() + _TIMEOUT
            try:
                while process.poll() is None:
                    desktop_control.assert_bot_access()
                    if time.monotonic() >= deadline:
                        raise TimeoutError("LibreOffice did not finish the operation")
                    time.sleep(0.02)
                desktop_control.assert_bot_access()
            except (PermissionError, TimeoutError):
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=2)
                # An already-dispatched UNO call can keep running after the
                # client fails. Quiesce the application before releasing input.
                if pipe:
                    _stop_office()
                raise
            outgoing.seek(0)
            raw = outgoing.read(_MAX_RESPONSE + 1)
        if len(raw) > _MAX_RESPONSE:
            raise RuntimeError("Office result exceeds 4 MiB; request a smaller selection")
        try:
            result = json.loads(raw)
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise RuntimeError("The system LibreOffice worker could not return a valid result") from None
        if process.returncode or not isinstance(result, dict):
            raise RuntimeError("The system LibreOffice worker failed")
        if "error" in result:
            if result.get("dependency_unavailable"):
                if start:
                    _stop_office()
                raise OfficeDependencyUnavailable(str(result["error"]))
            raise RuntimeError(str(result["error"]))
        return result


def managed_launch_kind(argv: list[str]) -> str | None:
    """Only known installed LibreOffice launch forms can reuse managed UNO."""
    if not argv or os.environ.get("CINDRO_ISOLATED_DESKTOP") != "1":
        return None
    program = shutil.which(argv[0])
    # Fedora puts /usr/sbin before /usr/bin in PATH and merges the two
    # directories. Normalize the directory without following the program's
    # symlink, since its installed name determines the permitted launch form.
    if not program or Path(program).parent.resolve() != Path("/usr/bin").resolve():
        return None
    return _OFFICE_LAUNCH_ARGUMENTS.get((Path(program).name, *argv[1:]))


def launch(kind: str) -> dict:
    return _worker("launch", start=True, kind=kind)


def _calc_window(window: str) -> str:
    _scope()
    from computer_use_mcp import windows

    rows = windows.list_windows("agent")
    if window == "foreground":
        matches = [item for item in rows if item.get("active")]
    elif window.startswith("sway:"):
        matches = [item for item in rows if item.get("id") == window]
    else:
        matches = [item for item in rows if window.casefold() in (item.get("title") or "").casefold()]
    if len(matches) != 1:
        raise ValueError("Choose a unique Calc window by its sway ID or title")
    match = matches[0]
    title = match.get("title") or ""
    app = (match.get("app") or "").lower()
    document = re.fullmatch(r"(.+) [—–-] LibreOffice Calc", title)
    if "libreoffice" not in app or document is None:
        raise RuntimeError("The target does not expose a LibreOffice Calc document. Use browser tools for web spreadsheets.")
    return document[1]


def _sheet_worker(operation: str, window: str = "foreground", **arguments) -> dict:
    with desktop_control.input_guard():
        return _worker(operation, book=_calc_window(window), **arguments)


def register(mcp) -> None:
    if sys.platform != "linux":
        return

    @mcp.tool()
    def office_status() -> dict:
        """Report LibreOffice Calc, Writer and Impress availability and managed open documents."""
        return _worker("status")

    @mcp.tool()
    def office_open(path: str) -> dict:
        """Open an Office or OpenDocument file in this computer's LibreOffice. Use a private file path."""
        return _worker("open", start=True, path=_file_path(path, existing=True))

    @mcp.tool()
    def excel_read_range(range: str | None = None, sheet: str | None = None,
                         book: str | None = None, formulas: bool = False) -> dict:
        """Read a LibreOffice Calc range using A1 notation. Omit range to read the used area."""
        return _worker("excel_read", ref=range, sheet=sheet, book=book, formulas=formulas)

    @mcp.tool()
    def excel_write_range(start: str, rows: list[list], sheet: str | None = None,
                          book: str | None = None) -> dict:
        """Write and verify values or formulas in Calc, starting at a cell such as B2."""
        return _worker("excel_write", start=True, ref=start, rows=rows, sheet=sheet, book=book)

    @mcp.tool()
    def excel_run(action: str, arg: str | None = None, sheet: str | None = None,
                  book: str | None = None) -> dict:
        """Run a Calc workbook action: save, save_as, recalc, autofit, add_sheet, activate_sheet, list_sheets, select or new_workbook."""
        if action == "save_as":
            if not arg:
                raise ValueError("save_as requires an output path in arg")
            arg = _file_path(arg, existing=False)
        return _worker("excel_run", start=action == "new_workbook", action=action,
                       arg=arg, sheet=sheet, book=book)

    @mcp.tool()
    def word_read(doc: str | None = None, max_chars: int = 20000) -> dict:
        """Read text from a LibreOffice Writer document."""
        return _worker("word_read", doc=doc, max_chars=max_chars)

    @mcp.tool()
    def word_insert(text: str, where: str = "end", doc: str | None = None) -> dict:
        """Insert text at the start, end or cursor in a LibreOffice Writer document. Creates an untitled document when needed."""
        return _worker("word_insert", start=True, text=text, where=where, doc=doc)

    @mcp.tool()
    def word_find_replace(find: str, replace: str, doc: str | None = None,
                          match_case: bool = False, whole_word: bool = False) -> dict:
        """Find and replace literal text in LibreOffice Writer and return the replacement count."""
        return _worker("word_replace", find=find, replace=replace, doc=doc,
                       match_case=match_case, whole_word=whole_word)

    @mcp.tool()
    def word_save_as(path: str, format: str = "docx", doc: str | None = None) -> dict:
        """Save a LibreOffice Writer document as DOCX, ODT, PDF, TXT or RTF in a private folder."""
        return _worker("word_save", path=_file_path(path, existing=False), fmt=format, doc=doc)

    @mcp.tool()
    def ppt_list_slides(pres: str | None = None) -> dict:
        """List LibreOffice Impress slides and the names, indices and text of their shapes."""
        return _worker("ppt_list", pres=pres)

    @mcp.tool()
    def ppt_add_slide(title: str = "", body: str = "", layout: int = 2,
                      index: int | None = None, pres: str | None = None) -> dict:
        """Add an Impress slide with layout 1 (title and subtitle), 2 (title and content), 11 (title only) or 12 (blank)."""
        return _worker("ppt_add", start=True, title=title, body=body, layout=layout, index=index, pres=pres)

    @mcp.tool()
    def ppt_set_text(slide: int, shape: str, text: str, pres: str | None = None) -> dict:
        """Replace the text of an Impress shape by its name or 1-based index."""
        return _worker("ppt_set", slide=slide, shape=shape, text=text, pres=pres)

    @mcp.tool()
    def ppt_export(path: str, format: str = "pptx", pres: str | None = None) -> dict:
        """Save a LibreOffice Impress presentation as PPTX, ODP or PDF in a private folder."""
        return _worker("ppt_export", path=_file_path(path, existing=False), fmt=format, pres=pres)

    @mcp.tool()
    def sheet_paste_table(rows: list[list], ref: str | None = None,
                          x: float | None = None, y: float | None = None,
                          coord_space: str = "image", include_html: bool = False,
                          restore_clipboard: bool = True, settle_ms: int = 1000,
                          window: str = "foreground") -> dict:
        """Write and verify cells in the target Calc window using A1 notation or its current selection."""
        if x is not None or y is not None:
            raise ValueError("Select the cell in Calc first or provide an A1 reference")
        return _sheet_worker("sheet_paste", window, rows=rows, ref=ref)

    @mcp.tool()
    def sheet_read_selection(restore_clipboard: bool = True, timeout_ms: int = 2500) -> dict:
        """Read the currently selected rectangular range in the focused Calc window."""
        return _sheet_worker("sheet_read_selection")

    @mcp.tool()
    def sheet_goto(ref: str, window: str = "foreground", method: str = "auto") -> dict:
        """Select an A1 cell or range in a Calc window. Supports Sheet2!B7 and 'My Sheet'!A1:B2."""
        if method not in ("auto", "uno"):
            raise ValueError("LibreOffice Calc supports method=auto or method=uno")
        return _sheet_worker("sheet_goto", window, ref=ref)

    @mcp.tool()
    def sheet_read_range(ref: str, window: str = "foreground", restore_clipboard: bool = True) -> dict:
        """Read displayed values from an A1 range in the specified Calc window."""
        return _sheet_worker("sheet_read_range", window, ref=ref)

    @mcp.tool()
    def sheet_set_cell(ref: str, value: str, window: str = "foreground") -> dict:
        """Write and verify one cell or formula in a Calc window."""
        return _sheet_worker("sheet_paste", window, rows=[[value]], ref=ref)

    @mcp.tool()
    def sheet_active_cell(window: str = "foreground") -> dict:
        """Read the selected cell or range, plus the first cell's value and formula."""
        return _sheet_worker("sheet_active", window)

    @mcp.tool()
    def sheet_shortcut(action: str, repeat: int = 1) -> dict:
        """Apply a verified Calc action: undo, redo, bold, italic, underline, clear, fill_down/right, jump_up/down/left/right, extend_up/down/left/right, go_top, go_last_cell, next_cell, next_sheet, prev_sheet, select_all, select_column, select_row, format_currency, format_percent or save."""
        return _sheet_worker("sheet_shortcut", action=action, repeat=repeat)
