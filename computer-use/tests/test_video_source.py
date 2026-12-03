"""Upgrade (3): screen.video_source yields valid JPEG frames of the agent output.

Spins a real nested headless Sway (HEADLESS-1), points the engine at it via the
JARVIS_AGENT_* env vars, and grabs one frame. Skips gracefully (via the
nested_sway fixture) when headless sway / grim are unavailable.
"""

from __future__ import annotations

import io
import os
import shutil
import time

import pytest

from computer_use_mcp import screen, session


@pytest.fixture
def agent_env(nested_sway, monkeypatch):
    monkeypatch.setenv(session.AGENT_WAYLAND_ENV, nested_sway["wayland_display"])
    monkeypatch.setenv(session.AGENT_SWAYSOCK_ENV, nested_sway["swaysock"])
    monkeypatch.setenv(session.AGENT_RUNTIME_DIR_ENV, nested_sway["runtime_dir"])
    session._CACHE = None
    # The screenshot-tool probe caches per kind across the process; clear it so
    # this fresh 'agent' kind is probed against the live nested compositor.
    screen._GRIM_WORKS.clear()
    yield
    session._CACHE = None


def _is_jpeg(data: bytes) -> bool:
    # JPEG SOI marker 0xFFD8 ... EOI 0xFFD9.
    return len(data) > 4 and data[:2] == b"\xff\xd8" and data[-2:] == b"\xff\xd9"


def test_agent_session_detected_live(agent_env):
    info = session.get_session("agent")
    assert info.kind == "agent"
    assert info.outputs, "nested sway should report HEADLESS-1"
    assert any(o.name == "HEADLESS-1" for o in info.outputs)


def test_grab_jpeg_frame_is_valid_jpeg(agent_env):
    jpeg = screen.grab_jpeg_frame("agent", width=800, quality=70)
    assert _is_jpeg(jpeg)
    from PIL import Image
    img = Image.open(io.BytesIO(jpeg))
    assert img.format == "JPEG"
    assert img.width <= 800


def test_video_source_yields_a_jpeg_frame(agent_env):
    gen = screen.video_source("agent", fps=8, width=640, quality=60, max_frames=1)
    frame = next(gen)
    assert _is_jpeg(frame)
    from PIL import Image
    assert Image.open(io.BytesIO(frame)).format == "JPEG"
    gen.close()


def test_expanded_native_capture_preserves_resolution_and_text_chroma(agent_env):
    from PIL import Image, JpegImagePlugin

    native = session.get_session("agent").bbox
    expanded = Image.open(io.BytesIO(screen.grab_jpeg_frame("agent", width=1920, quality=85)))
    thumbnail = Image.open(io.BytesIO(screen.grab_jpeg_frame("agent", width=320, quality=60)))
    assert expanded.size == (native["w"], native["h"]) == (1600, 1000)
    assert thumbnail.size == (320, 200)
    assert JpegImagePlugin.get_sampling(expanded) == 0  # 4:4:4 retains colored desktop text.
    assert JpegImagePlugin.get_sampling(thumbnail) == 2  # Thumbnail keeps bandwidth-saving 4:2:0.


@pytest.mark.parametrize("text", ["CINDRO_REAL_KEYBOARD", "Unicode café 漢字", "long-paste-" * 25])
def test_real_terminal_receives_nested_keyboard_and_wheel(agent_env, tmp_path, text):
    """A successful virtual-key request must reach an application, not just IPC."""
    if not shutil.which("foot"):
        if os.environ.get("CINDRO_REQUIRE_DESKTOP_STACK") == "1":
            pytest.fail("foot is required for actual application input acceptance")
        pytest.skip("foot not installed")
    import shlex
    from computer_use_mcp import apps, input as desktop_input
    marker = tmp_path / "typed.txt"
    command = "IFS= read -r line; printf '%s' \"$line\" > " + shlex.quote(str(marker))
    launched = apps.launch("foot --title Cindro-keyboard-acceptance sh -c " + shlex.quote(command), which="agent")
    assert launched.get("new_windows"), launched
    desktop_input.type_text("discard-me")
    desktop_input.key_press("ctrl+u")
    result = desktop_input.type_text(text)
    assert result["typed_chars"] == len(text), result
    desktop_input.scroll(amount=1, direction="down", which="agent")
    desktop_input.key_press("enter")
    deadline = time.monotonic() + 3
    while not marker.exists() and time.monotonic() < deadline:
        time.sleep(.05)
    assert marker.read_text() == text


def test_real_pointer_click_changes_application_focus(agent_env, tmp_path):
    """Headless Sway needs a real pointer device before clients receive clicks."""
    if not shutil.which("foot"):
        if os.environ.get("CINDRO_REQUIRE_DESKTOP_STACK") == "1":
            pytest.fail("foot is required for actual pointer acceptance")
        pytest.skip("foot not installed")
    import shlex
    from computer_use_mcp import apps, input as desktop_input, windows
    first = tmp_path / "first.txt"
    second = tmp_path / "second.txt"
    for title, marker in (("Pointer-first", first), ("Pointer-second", second)):
        command = "IFS= read -r line; printf '%s' \"$line\" > " + shlex.quote(str(marker))
        result = apps.launch("foot --title " + title + " sh -c " + shlex.quote(command), which="agent")
        assert result.get("new_windows"), result
    window = next(window for window in windows.list_windows("agent") if window["title"] == "Pointer-first")
    rectangle = window["rect"]
    desktop_input.click(rectangle["x"] + rectangle["w"] // 2,
                        rectangle["y"] + rectangle["h"] // 2,
                        coord_space="desktop", which="agent")
    desktop_input.type_text("ACTUAL_POINTER_FOCUS")
    desktop_input.key_press("enter")
    deadline = time.monotonic() + 3
    while not first.exists() and time.monotonic() < deadline:
        time.sleep(.05)
    assert first.read_text() == "ACTUAL_POINTER_FOCUS"
    assert not second.exists(), "Input went to the previous active application"
