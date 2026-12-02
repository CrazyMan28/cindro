"""Screen synchronization and local OCR on the selected Linux compositor."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import unicodedata
from collections import OrderedDict

from PIL import Image, ImageChops

from computer_use_mcp import screen, session, windows
from computer_use_mcp.desktop_control import assert_bot_access

_MAX_OCR_DIMENSION = 3072
_MAX_OCR_WORDS = 3000
_OCR_LOCK = threading.Lock()
_OCR_CACHE = OrderedDict()
_LANGUAGES = {
    "en": "eng", "de": "deu", "fr": "fra", "es": "spa", "it": "ita",
    "pt": "por", "ja": "jpn", "ko": "kor", "ru": "rus",
    "zh-cn": "chi_sim", "zh-tw": "chi_tra",
}


def desktop(which: str = "active") -> session.SessionInfo:
    if os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1":
        if which not in {"active", "agent"}:
            raise PermissionError("This tool operates only on the bot's personal desktop")
        which = "agent"
    return session.get_session(which)


def region(x: int | None, y: int | None, w: int | None, h: int | None) -> dict | None:
    values = (x, y, w, h)
    if all(value is None for value in values):
        return None
    if any(value is None for value in values) or w <= 0 or h <= 0:
        raise ValueError("Supply all four desktop region coordinates and positive dimensions")
    return dict(zip(("x", "y", "w", "h"), values))


def resolve_window(selector: str, info: session.SessionInfo) -> dict:
    """Bind a selector to an actual visible compositor window without changing focus."""
    candidates = [
        window for window in windows.list_windows(info.kind)
        if not window.get("error") and not window.get("minimized")
        and window.get("visible") is not False and window.get("output") != "__i3"
    ]
    if selector == "foreground":
        matches = [window for window in candidates if window.get("active")]
    else:
        matches = [window for window in candidates if window["id"] == selector]
        if not matches and not selector.startswith(("sway:", "kwin:")):
            needle = selector.casefold().strip()
            if not needle:
                raise ValueError("Use a window ID, title, or foreground")
            matches = [
                window for window in candidates
                if needle in (window.get("title") or "").casefold()
            ]
    if len(matches) != 1:
        raise RuntimeError(
            "Window title matches multiple visible windows; use a window_list ID"
            if matches else "The requested window is unavailable or is off-screen"
        )
    return matches[0]


def capture_rect(info: session.SessionInfo, requested: dict | None) -> dict:
    if not (bounds := info.bbox):
        raise RuntimeError("The selected desktop has no available output")
    if requested is None:
        return bounds
    x, y = (max(bounds[k], requested[k]) for k in ("x", "y"))
    right = min(bounds["x"] + bounds["w"], requested["x"] + requested["w"])
    bottom = min(bounds["y"] + bounds["h"], requested["y"] + requested["h"])
    if right <= x or bottom <= y:
        raise ValueError("The requested area is off-screen")
    return {"x": x, "y": y, "w": right - x, "h": bottom - y}


def capture(which: str = "active", window: str | None = None, area: dict | None = None,
            max_width: int | None = 0, include_cursor: bool = False,
            update_image_coordinates: bool = False, timeout: float = 4) -> tuple[bytes, dict]:
    assert_bot_access()
    if window is not None and area is not None:
        raise ValueError("Choose a window or a desktop region")
    info = desktop(which)
    selected = resolve_window(window, info) if window is not None else None
    rect = capture_rect(info, selected["rect"] if selected else area)
    png, metadata = screen.take_screenshot(
        region=rect, max_width=max_width, include_cursor=include_cursor,
        which=info.kind, update_image_coordinates=False,
        capture_timeout=timeout,
    )
    assert_bot_access()
    if selected:
        current = resolve_window(window, info)
        if selected["id"] != current["id"] or selected["rect"] != current["rect"]:
            raise RuntimeError("The window moved or lost focus during capture; retry")
        metadata["window_id"] = selected["id"]
    if update_image_coordinates:
        screen.record_image_coordinates(metadata)
    return png, metadata


def _frame(which: str, area: dict | None, timeout: float) -> Image.Image:
    png, _ = capture(which, area=area, timeout=timeout)
    with Image.open(io.BytesIO(png)) as image:
        frame = image.convert("RGB")
    frame.thumbnail((400, 300), Image.Resampling.BOX)
    return frame


def _different(before: Image.Image, after: Image.Image) -> bool:
    if before.size != after.size:
        return True
    channels = ImageChops.difference(before, after).split()
    largest = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2])
    # Allow single-pixel noise and faint compositor fluctuations, while keeping
    # local changes such as a small dialog detectable on a whole-desktop sample.
    pixels = before.width * before.height
    return sum(largest.histogram()[25:]) >= max(4, pixels // 5000)


def _wait(seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while (remaining := deadline - time.monotonic()) > 0:
        assert_bot_access()
        time.sleep(min(remaining, 0.05))


def wait_screen(timeout_s: float, interval_s: float, area: dict | None,
                which: str = "active", quiet_s: float | None = None) -> dict:
    times = (timeout_s, interval_s) if quiet_s is None else (timeout_s, interval_s, quiet_s)
    if any(not math.isfinite(value) or value <= 0 for value in times):
        raise ValueError("Screen wait timings must be finite and positive")
    start = time.monotonic()
    deadline = start + min(120, timeout_s)
    interval = max(0.12, interval_s)
    flag = "changed" if quiet_s is None else "idle"
    baseline = _frame(which, area, min(4, timeout_s))
    still_since = time.monotonic()
    while (remaining := deadline - time.monotonic()) > interval:
        _wait(interval)
        try:
            current = _frame(which, area, min(4, max(0.01, deadline - time.monotonic())))
        except subprocess.TimeoutExpired:
            break
        now = time.monotonic()
        if now > deadline:
            break
        if _different(baseline, current):
            if quiet_s is None:
                return {flag: True, "waited_s": round(now - start, 3)}
            baseline, still_since = current, now
        if quiet_s is not None and now - still_since >= quiet_s:
            return {flag: True, "waited_s": round(now - start, 3)}
    _wait(max(0, deadline - time.monotonic()))
    return {flag: False, "waited_s": round(time.monotonic() - start, 3)}


def _language(lang: str | None) -> str:
    if lang is None:
        return "eng"
    normalized = lang.casefold()
    selected = _LANGUAGES.get(normalized, _LANGUAGES.get(normalized.split("-")[0], lang))
    if re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{1,24}(?:\+[A-Za-z][A-Za-z0-9_]{1,24}){0,3}",
                    selected) is None:
        raise ValueError("Use an installed Tesseract language code, such as eng or eng+deu")
    return selected


def _union(boxes: list[list[int]]) -> list[int]:
    left = min(box[0] for box in boxes)
    top = min(box[1] for box in boxes)
    return [left, top, max(box[0] + box[2] for box in boxes) - left,
            max(box[1] + box[3] for box in boxes) - top]


def _words(tsv: str) -> tuple[list[list[tuple]], bool]:
    lines = {}
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] != "5" or not (text := (row["text"] or "").strip()):
            continue
        ident = tuple(row[key] for key in ("page_num", "block_num", "par_num", "line_num"))
        rect = tuple(int(row[key]) for key in ("left", "top", "width", "height"))
        confidence = round(float(row["conf"]), 1)
        lines.setdefault(ident, []).append((text, rect, confidence))
    bounded = []
    count = 0
    for line in lines.values():
        remaining = _MAX_OCR_WORDS - count
        if remaining:
            bounded.append(line[:remaining])
        if len(line) > remaining:
            return bounded, True
        count += len(line)
    return bounded, False


def _recognize(size: tuple[int, int], pixels: bytes, lang: str) -> tuple[list, bool]:
    key = (size, hashlib.sha256(pixels).digest(), lang)
    if key in _OCR_CACHE:
        _OCR_CACHE.move_to_end(key)
        return _OCR_CACHE[key]
    command = shutil.which("tesseract")
    if not command:
        raise RuntimeError("Install Tesseract and its language data to use screen OCR")
    # A timeout during a pipe write could leave Tesseract awaiting the rest of its input.
    with tempfile.TemporaryFile() as source:
        Image.frombytes("L", size, pixels).save(source, format="PNG")
        source.seek(0)
        with subprocess.Popen(
            [command, "stdin", "stdout", "-l", lang, "tsv"], stdin=source,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        ) as process:
            deadline = time.monotonic() + 12
            try:
                while True:
                    assert_bot_access()
                    try:
                        text, _ = process.communicate(timeout=0.05)
                        break
                    except subprocess.TimeoutExpired:
                        if time.monotonic() >= deadline:
                            raise RuntimeError("Tesseract exceeded the OCR time limit") from None
            finally:
                if process.poll() is None:
                    process.kill()
    if process.returncode:
        raise RuntimeError(
            f"Tesseract could not read this image. Verify that language data for {lang} is installed"
        )
    result = _words(text.decode("utf-8", errors="replace"))
    _OCR_CACHE[key] = result
    if len(_OCR_CACHE) > 8:
        _OCR_CACHE.popitem(last=False)
    return result


def _map_box(rect: tuple[int, int, int, int], area: dict, sx: float, sy: float) -> list[int]:
    x, y, width, height = rect
    left, top = int(x / sx), int(y / sy)
    right, bottom = math.ceil((x + width) / sx), math.ceil((y + height) / sy)
    return [area["x"] + left, area["y"] + top,
            min(area["w"], right) - left, min(area["h"], bottom) - top]


def read_ocr(window: str | None = None, area: dict | None = None,
             scale: float = 2.0, lang: str | None = None) -> dict:
    if not math.isfinite(scale) or not 0.25 <= scale <= 4:
        raise ValueError("OCR scale must be between 0.25 and 4")
    language = _language(lang)
    png, metadata = capture(window=window, area=area)
    with Image.open(io.BytesIO(png)) as image:
        gray = image.convert("L")
    ratio = min(scale, _MAX_OCR_DIMENSION / max(gray.size))
    size = tuple(max(1, round(dimension * ratio)) for dimension in gray.size)
    if size != gray.size:
        gray = gray.resize(size, Image.Resampling.LANCZOS)
    pixels = gray.tobytes()
    # The input is bounded by _MAX_OCR_DIMENSION. Serialize recognition so two
    # sessions asking for the same pixels in one engine do not run OCR twice.
    while not _OCR_LOCK.acquire(timeout=0.05):
        assert_bot_access()
    try:
        assert_bot_access()
        raw, truncated = _recognize(size, pixels, language)
    finally:
        _OCR_LOCK.release()
    assert_bot_access()
    rect = metadata["captured_rect"]
    sx, sy = size[0] / rect["w"], size[1] / rect["h"]
    lines = []
    for entries in raw:
        words = [{"text": text, "rect": _map_box(box, rect, sx, sy), "confidence": confidence}
                 for text, box, confidence in entries]
        lines.append({
            "text": " ".join(word["text"] for word in words),
            "rect": _union([word["rect"] for word in words]),
            "confidence": round(sum(word["confidence"] for word in words) / len(words), 1),
            "words": words,
        })
    lines.sort(key=lambda line: (line["rect"][1], line["rect"][0]))
    return {
        "captured_rect": rect, "scale": round(sx, 3), "lines": lines[:600],
        "truncated": truncated or len(lines) > 600,
        "window_id": metadata.get("window_id"), "session": metadata["session"],
        "coord_space": "desktop", "language": language, "engine": "tesseract",
    }


def _normalized(value: str) -> str:
    return " ".join(unicodedata.normalize("NFC", value).casefold().split())


def find_text(text: str, window: str | None = None, exact: bool = False,
              area: dict | None = None, scale: float = 2, lang: str | None = None) -> dict:
    needle = _normalized(text)
    if not needle or len(needle) > 500:
        raise ValueError("Supply between 1 and 500 characters of visible text")
    observation = read_ocr(window, area, scale, lang)
    matches = []
    span = len(needle.split()) + 2
    for index, line in enumerate(observation.pop("lines")):
        words = line["words"]
        folded = [_normalized(word["text"]) for word in words]
        for start in range(len(words)):
            for end in range(start + 1, min(len(words), start + span) + 1):
                compared = " ".join(folded[start:end])
                matched = compared == needle if exact else needle in compared
                if not matched:
                    continue
                if exact or needle not in " ".join(folded[start + 1:end]):
                    group = words[start:end]
                    box = _union([word["rect"] for word in group])
                    matches.append({
                        "text": " ".join(word["text"] for word in group),
                        "rect": box, "center": [box[0] + box[2] // 2, box[1] + box[3] // 2],
                        "line": index, "confidence": min(word["confidence"] for word in group),
                    })
                break
    matches.sort(key=lambda hit: (hit["rect"][1] // 8, hit["rect"][0]))
    return {**observation, "text": text, "count": len(matches), "matches": matches[:200],
            "truncated": observation["truncated"] or len(matches) > 200}


def text_target(arguments: dict) -> dict:
    """Resolve an OCR click to one exact current point for signed input preflight."""
    occurrence = arguments.get("occurrence", 1)
    if not 1 <= occurrence <= 200:
        raise ValueError("occurrence must be between 1 and 200")
    info = desktop()
    before = resolve_window("foreground", info)
    area = region(*(arguments.get("region_" + key) for key in ("x", "y", "w", "h")))
    result = find_text(arguments["text"], arguments.get("window"), arguments.get("exact", False),
                       area, arguments.get("scale", 2.0))
    if len(result["matches"]) < occurrence:
        raise RuntimeError(f"Visible text occurrence {occurrence} was not found")
    target = dict(result["matches"][occurrence - 1])
    target["matches"] = result["count"]
    x, y = target["center"]
    bound_window = resolve_window("foreground", info)
    if before["id"] != bound_window["id"] or before["rect"] != bound_window["rect"]:
        raise RuntimeError("The active window changed while resolving its text")
    if result["window_id"] is not None and result["window_id"] != bound_window["id"]:
        raise RuntimeError("Activate the requested window before clicking its text")
    rect = bound_window["rect"]
    if not (rect["x"] <= x < rect["x"] + rect["w"] and rect["y"] <= y < rect["y"] + rect["h"]):
        raise RuntimeError("Activate the window containing the text before clicking it")
    target["window_id"] = bound_window["id"]
    target["fingerprint"] = hashlib.sha256(json.dumps({
        "area": result["captured_rect"], "session": result["session"],
        "window": {key: bound_window.get(key) for key in ("id", "pid", "app", "rect")},
        "text": target["text"], "rect": target["rect"],
        "occurrence": occurrence,
    }, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return target
