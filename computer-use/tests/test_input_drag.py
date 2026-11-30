"""Regression tests for the drag path sent to each pointer backend."""

import pytest

from computer_use_mcp import input as inp


@pytest.mark.parametrize("backend", ["nested-sway", "kwin", "uinput"])
@pytest.mark.parametrize("steps", [0, 1, 2])
def test_short_drag_releases_at_destination(monkeypatch, tmp_path, backend, steps):
    events = []
    monkeypatch.setenv("JARVIS_AGENT_POINTER_LOG", str(tmp_path / "pointer.jsonl"))
    monkeypatch.setattr(inp.time, "sleep", lambda _: None)
    monkeypatch.setattr(inp.screen, "map_to_desktop", lambda x, y, *_: (x, y))
    monkeypatch.setattr(inp.session, "compositor_hint", lambda: "sway")
    monkeypatch.setattr(inp.jarvis_seat, "available", lambda: backend == "kwin")

    def move(x, y):
        events.append(("move", x, y))

    def button(name, pressed):
        events.append(("button", name, bool(pressed)))

    which = "active"
    if backend == "nested-sway":
        which = "agent"
        monkeypatch.setattr(inp.session, "get_session", lambda _: object())
        monkeypatch.setattr(inp, "_agent_cursor_set", lambda _, x, y: move(x, y))
        monkeypatch.setattr(inp, "_agent_cursor_button", lambda _, name, down: button(name, down))
    elif backend == "kwin":
        monkeypatch.setattr(inp.jarvis_seat, "move", move)
        monkeypatch.setattr(inp.jarvis_seat, "button", button)
    else:
        monkeypatch.setattr(inp, "_emit_abs", move)
        monkeypatch.setattr(inp, "_emit_button", button)

    inp.drag(10, 90, 50, 30, coord_space="desktop", steps=steps, which=which)

    assert events == [
        ("move", 10, 90),
        ("button", "left", True),
        ("move", 30, 60),
        ("move", 50, 30),
        ("button", "left", False),
    ]
