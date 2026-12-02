"""Clipboard via wl-copy/wl-paste (data-control protocol — works without
focus on both KWin and sway), routed to the requested session's display."""

import base64
import binascii
from contextlib import contextmanager
import csv
import html
from html.parser import HTMLParser
import io
import os
import select
import subprocess
import tempfile
import time

from computer_use_mcp import session

MAX_PAYLOAD = 2 * 1024 * 1024
_TSV = "text/tab-separated-values"
_HTML = "text/html"
_TEXT = ("text/plain;charset=utf-8", "UTF8_STRING", "text/plain", "STRING")
_IMAGE = "image/png"
_MODEL_MIME = {_TSV, _HTML, _IMAGE, _TEXT[0], _TEXT[2]}


def copy(text: str, which: str = "active") -> None:
    info = session.get_session(which)
    # wl-copy forks a child that keeps serving the clipboard; captured pipes
    # would wait for that child forever, so send output to /dev/null.
    proc = subprocess.run(
        ["wl-copy"], input=text.encode(), stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, timeout=10, env=info.env(),
    )
    if proc.returncode != 0:
        raise RuntimeError(f"wl-copy failed (rc={proc.returncode})")


def paste(which: str = "active") -> str:
    info = session.get_session(which)
    proc = subprocess.run(
        ["wl-paste", "--no-newline"], capture_output=True, timeout=10, env=info.env(),
    )
    if proc.returncode != 0:
        err = proc.stderr.decode(errors="replace").strip()
        if "nothing is copied" in err.lower() or "no selection" in err.lower():
            return ""
        raise RuntimeError(f"wl-paste failed: {err}")
    return proc.stdout.decode(errors="replace")


def _capture(info, *args, deadline=None):
    from computer_use_mcp.desktop_control import assert_bot_access

    env = info.env()
    env.pop("WAYLAND_SOCKET", None)
    env["LC_ALL"] = "C"
    with tempfile.TemporaryFile() as errors, subprocess.Popen(
            ["wl-paste", *args], stdout=subprocess.PIPE, stderr=errors, env=env) as process:
        data = bytearray()
        limit = time.monotonic() + 5
        deadline = limit if deadline is None else min(deadline, limit)
        try:
            while True:
                assert_bot_access()
                if time.monotonic() >= deadline:
                    raise TimeoutError("The desktop clipboard did not answer")
                readable, _, _ = select.select([process.stdout], [], [], .1)
                if not readable:
                    continue
                chunk = os.read(process.stdout.fileno(), min(65536, MAX_PAYLOAD + 1 - len(data)))
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > MAX_PAYLOAD:
                    raise ValueError("The clipboard selection exceeds 2 MiB")
            if process.wait(timeout=1) != 0:
                errors.seek(0)
                diagnostic = errors.read(4096).decode(errors="replace").strip()
                if any(message in diagnostic.lower() for message in ("nothing is copied", "no selection")):
                    return b""
                raise RuntimeError(f"Could not read the isolated clipboard: {diagnostic}")
        finally:
            if process.poll() is None:
                process.kill()
    return bytes(data)


def _publish(info, payloads):
    from computer_use_mcp.desktop_control import assert_bot_access
    from computer_use_mcp.wayland_clipboard import Selection

    if not payloads or sum(len(value) for value in payloads.values()) > MAX_PAYLOAD:
        raise ValueError("The clipboard selection must provide formats totaling at most 2 MiB")
    assert_bot_access()
    selection = Selection(info, payloads.copy())
    try:
        selection.start()
        assert_bot_access()
    except BaseException:
        selection.finished.set()
        raise
    return selection


def copy_formats(payloads: dict[str, bytes]) -> None:
    from computer_use_mcp.advanced_input import isolated_desktop
    from computer_use_mcp.desktop_control import input_guard
    with input_guard():
        _publish(isolated_desktop(), payloads)


@contextmanager
def temporary_text(info):
    """Preserve effective clipboard formats around a checked private paste."""
    from computer_use_mcp.desktop_control import assert_bot_access, input_guard

    if info.kind != "agent":
        raise PermissionError("Temporary selections require the private Wayland desktop")
    with input_guard():
        deadline = time.monotonic() + 3
        formats = _capture(info, "--list-types", deadline=deadline).decode().splitlines()
        saved = {}
        size = 0
        for mime in dict.fromkeys(formats):
            if len(saved) >= 32:
                raise ValueError("Too many clipboard formats to preserve during paced typing")
            data = _capture(info, "--no-newline", f"--type={mime}", deadline=deadline)
            size += len(data)
            if size > MAX_PAYLOAD:
                raise ValueError("The clipboard is too large to preserve during paced typing")
            saved[mime] = data
        last = None

        def replace(text):
            nonlocal last
            if last is not None and last.finished.is_set():
                raise RuntimeError("The private clipboard changed during paced typing")
            payload = text.encode()
            last = _publish(info, {mime: payload for mime in _TEXT[:3]})
            return last

        try:
            yield replace
        finally:
            if last is not None and not last.finished.is_set():
                try:
                    if saved:
                        assert_bot_access()
                        _publish(info, saved)
                except PermissionError:
                    # A revoked or transferred lease can clear its own old
                    # source but must never overwrite the current clipboard.
                    pass
                finally:
                    last.finished.set()
                    if not last.closed.wait(.75):
                        raise TimeoutError("The temporary clipboard did not close")


def read_format(mime_type: str) -> bytes:
    from computer_use_mcp.advanced_input import isolated_desktop
    return _capture(isolated_desktop(), "--no-newline", "--type", mime_type)


def formats() -> list[str]:
    from computer_use_mcp.advanced_input import isolated_desktop
    return _capture(isolated_desktop(), "--list-types").decode(errors="replace").splitlines()


def read_typed(mime_type: str, which: str) -> bytes:
    from computer_use_mcp.advanced_input import isolated_desktop
    info = isolated_desktop(which)
    if mime_type in _TEXT:
        available = _capture(info, "--list-types").decode(errors="replace").splitlines()
        mime_type = next((kind for kind in (mime_type, *_TEXT) if kind in available), None)
        if mime_type is None:
            return b""
    return _capture(info, "--no-newline", "--type", mime_type)


def write_typed(mime_type: str, payload: bytes, which: str) -> None:
    from computer_use_mcp.advanced_input import isolated_desktop
    isolated_desktop(which)
    formats = {mime_type: payload}
    if mime_type == _TSV or mime_type in _TEXT:
        formats.update({mime: payload for mime in _TEXT[:3]})
    copy_formats(formats)


def validate_png(payload: bytes) -> None:
    from PIL import Image

    try:
        with Image.open(io.BytesIO(payload), formats=("PNG",)) as image:
            if image.width * image.height > 4_000_000:
                raise ValueError("Clipboard PNG exceeds 4 million pixels")
            image.verify()
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("The clipboard payload is not a valid PNG") from exc


def model_get(mime_type: str, which: str) -> dict:
    if mime_type not in _MODEL_MIME:
        raise ValueError("Supported clipboard types are plain text, TSV, HTML and image/png")
    payload = read_typed(mime_type, which)
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("The clipboard selection exceeds 2 MiB")
    if mime_type == _IMAGE:
        if payload:
            validate_png(payload)
        return {"mime_type": mime_type, "data_base64": base64.b64encode(payload).decode("ascii")}
    return {"mime_type": mime_type, "text": payload.decode(errors="replace")}


def model_set(value: str, mime_type: str, which: str) -> dict:
    if mime_type not in _MODEL_MIME:
        raise ValueError("Supported clipboard types are plain text, TSV, HTML and image/png")
    if mime_type == _IMAGE:
        if len(value) > 4 * ((MAX_PAYLOAD + 2) // 3):
            raise ValueError("The clipboard selection exceeds 2 MiB")
        try:
            payload = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("Supply base64-encoded PNG bytes") from exc
        validate_png(payload)
    else:
        payload = value.encode()
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("The clipboard selection exceeds 2 MiB")
    write_typed(mime_type, payload, which)
    return {"mime_type": mime_type, "copied_bytes": len(payload)}


def table_payloads(rows: list[list], include_html: bool = False) -> dict[str, bytes]:
    if len(rows) > 10_000 or sum(map(len, rows)) > 50_000:
        raise ValueError("Clipboard tables support up to 10,000 rows and 50,000 cells")
    cells = [["" if cell is None else str(cell) for cell in row] for row in rows]
    encoded = io.StringIO()
    csv.writer(encoded, delimiter="\t", lineterminator="\r\n").writerows(cells)
    tsv = encoded.getvalue().encode()
    payloads = {_TSV: tsv, _TEXT[0]: tsv, _TEXT[1]: tsv, _TEXT[2]: tsv}
    if include_html:
        body = "".join("<tr>" + "".join(f"<td>{html.escape(cell)}</td>" for cell in row) + "</tr>"
                       for row in cells)
        payloads[_HTML] = f"<meta charset=utf-8><table>{body}</table>".encode()
    return payloads


def set_table(rows: list[list], include_html: bool = False) -> dict:
    copy_formats(table_payloads(rows, include_html))
    return {"rows": len(rows), "cols": max(map(len, rows), default=0), "html": include_html}


class _HtmlTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None
        self.depth = 0
        self.done = False

    def handle_starttag(self, tag, attrs):
        if self.done:
            return
        if tag == "table":
            self.depth += 1
        if self.depth != 1:
            return
        if tag == "tr":
            self.handle_endtag("tr")
            self.row = []
        elif tag in {"td", "th"}:
            self.handle_endtag("td")
            if self.row is None:
                self.row = []
            self.cell = []
        elif tag == "br" and self.cell is not None:
            self.cell.append("\n")

    def handle_endtag(self, tag):
        if self.depth == 1:
            if tag in {"td", "th", "tr", "table"} and self.cell is not None:
                self.row.append("".join(self.cell))
                self.cell = None
            if tag in {"tr", "table"} and self.row is not None:
                self.rows.append(self.row)
                self.row = None
        if tag == "table" and self.depth:
            self.depth -= 1
            self.done = self.depth == 0

    def handle_data(self, data):
        if self.depth == 1 and self.cell is not None:
            self.cell.append(data)


def get_table() -> list[list[str]]:
    available = set(formats())
    if _TSV in available:
        text = read_format(_TSV).decode(errors="replace")
    else:
        if _HTML in available:
            parser = _HtmlTable()
            parser.feed(read_format(_HTML).decode(errors="replace"))
            parser.close()
            if parser.rows:
                return parser.rows
        mime_type = next((mime for mime in _TEXT if mime in available), None)
        text = read_format(mime_type).decode(errors="replace") if mime_type else ""
    return list(csv.reader(io.StringIO(text, newline=""), delimiter="\t"))
