"""Real window operations stay on the engine's bound nested desktop."""

import json
import os
import shutil
import time

import pytest

from computer_use_mcp import apps, session, windows


def test_real_agent_window_activate_resize_and_close(nested_sway, monkeypatch):
    if not shutil.which("foot"):
        if os.environ.get("CINDRO_REQUIRE_DESKTOP_STACK") == "1":
            pytest.fail("foot is required for actual window control acceptance")
        pytest.skip("foot not installed")
    monkeypatch.setenv(session.AGENT_WAYLAND_ENV, nested_sway["wayland_display"])
    monkeypatch.setenv(session.AGENT_SWAYSOCK_ENV, nested_sway["swaysock"])
    monkeypatch.setenv(session.AGENT_RUNTIME_DIR_ENV, nested_sway["runtime_dir"])
    session._CACHE = None
    try:
        for title in ("Cindro-first-window", "Cindro-second-window"):
            # This test verifies compositor pixel geometry, not a terminal's
            # distro/font-dependent character-cell resize policy.
            launched = apps.launch(
                f"foot --config /dev/null --override resize-by-cells=no --title {title} sh -c 'sleep 60'",
                which="agent")
            assert launched.get("new_windows"), launched
        first = next(item for item in windows.list_windows("agent") if item["title"] == "Cindro-first-window")
        assert not first["active"]
        windows.activate(first["id"])
        assert next(item for item in windows.list_windows("agent") if item["id"] == first["id"])["active"]
        windows.set_state(first["id"], "move_resize", x=30, y=40, w=640, h=400)
        # Wayland configure/ack and Sway layout transactions are asynchronous.
        # Require the real target geometry to remain settled, rather than
        # sampling a possibly pending initial 700x500 Foot configuration.
        deadline = time.monotonic() + 5
        matched_since = None
        while True:
            changed = next(item for item in windows.list_windows("agent") if item["id"] == first["id"])
            now = time.monotonic()
            matches = changed["rect"]["x"] == 30 and changed["rect"]["w"] == 640 and 300 <= changed["rect"]["h"] <= 400
            if matches:
                if matched_since is None:
                    matched_since = now
                elif now - matched_since >= .25:
                    break
            else:
                matched_since = None
            if now >= deadline:
                pytest.fail(f"Window did not settle at the requested pixel geometry: initial={first}, actual={changed}")
            time.sleep(.05)
        assert changed["rect"]["x"] == 30
        # Leaf application rectangles exclude the floating container's title
        # bar. Verify the requested origin on the actual enclosing frame.
        tree = json.loads(windows._swaymsg(session.get_session("agent"), "-t", "get_tree"))

        def frame_for(node, frame=None):
            if node.get("type") == "floating_con":
                frame = node
            if node.get("id") == int(first["id"].split(":")[1]):
                return frame or node
            for child in node.get("nodes", []) + node.get("floating_nodes", []):
                found = frame_for(child, frame)
                if found:
                    return found

        frame_node = frame_for(tree)
        frame = frame_node["rect"]
        decoration = frame_node["deco_rect"]
        assert frame["x"] == 30
        assert (decoration["y"] if decoration["height"] else frame["y"]) == 40
        # Client rectangles exclude decorations; horizontal pixel resizing is
        # exact and must actually change the initial application width.
        assert changed["rect"]["w"] == 640 and changed["rect"]["w"] != first["rect"]["w"]
        assert 300 <= changed["rect"]["h"] <= 400
        windows.set_state(first["id"], "fullscreen")
        windows.set_state(first["id"], "restore")
        windows.close(first["id"])
        deadline = time.monotonic() + 3
        while any(item["id"] == first["id"] for item in windows.list_windows("agent")) and time.monotonic() < deadline:
            time.sleep(.05)
        assert not any(item["id"] == first["id"] for item in windows.list_windows("agent"))
        with pytest.raises(RuntimeError, match="No matching node|refused"):
            windows.activate(first["id"])
    finally:
        session._CACHE = None


@pytest.mark.parametrize("failed_command", [0, 1, 2])
def test_move_resize_reports_any_refused_subcommand(monkeypatch, failed_command):
    monkeypatch.setattr(windows, "_sway_session", lambda: None)
    calls = []

    def command(_info, *args):
        calls.append(args)
        return json.dumps([{"success": index != failed_command} for index in range(3)])

    monkeypatch.setattr(windows, "_swaymsg", command)
    with pytest.raises(RuntimeError, match="refused"):
        windows.set_state("sway:42", "move_resize", x=30, y=40, w=640, h=400)
    assert calls == [("[con_id=42]",
                      "floating enable, resize set width 640 px height 400 px, move absolute position 30 40")]
