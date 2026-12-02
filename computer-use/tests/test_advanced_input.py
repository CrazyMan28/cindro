"""Ownership, cleanup and actual private Wayland input/clipboard acceptance."""
import asyncio
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import time
import uuid

import pytest

from computer_use_mcp import advanced_input, clipboard, desktop_authorization, desktop_control, held_input, session, vpointer


@pytest.fixture
def owned_input(tmp_path, monkeypatch):
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "session")
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", str(tmp_path))
    owner = {"task_id": "task-1", "policy_rev": "rev-1", "session_id": "session"}
    monkeypatch.setattr(desktop_authorization, "enabled", lambda: True)
    monkeypatch.setattr(desktop_authorization, "input_context", lambda: owner.copy())
    monkeypatch.setattr(desktop_control, "_authorize", lambda *a: None)
    with held_input._FENCE_LOCK:
        held_input._fenced.clear()
    yield owner
    held_input.release()
    with held_input._FENCE_LOCK:
        held_input._fenced.clear()


def test_late_release_preserves_new_owner_and_fences_old_scope(owned_input, monkeypatch):
    pressed = []
    monkeypatch.setattr(vpointer, "button", lambda _info, name, down, **_: pressed.append((name, down)))
    held_input.button_down(object(), "left")
    owned_input["task_id"] = "task-2"
    held_input.prepare()
    held_input.button_down(object(), "right")
    assert asyncio.run(desktop_control.release_input({"task_id": "task-1", "policy_rev": "rev-1"})) == {
        "ok": True, "released": True,
    }
    assert pressed == [("left", True), ("left", False), ("right", True)]
    owned_input["task_id"] = "task-1"
    with pytest.raises(PermissionError, match="authorization changed"):
        held_input.button_down(object(), "middle")
    assert asyncio.run(desktop_control.release_input({"task_id": "task-2", "policy_rev": "rev-1"}))["released"]
    assert pressed[-1] == ("right", False)


def test_watchdog_releases_on_control_generation_change(owned_input, monkeypatch, tmp_path):
    pressed = []
    monkeypatch.setattr(vpointer, "button", lambda _info, name, down, **_: pressed.append((name, down)))
    held_input.button_down(object(), "left")
    (tmp_path / ".cindro-control-generation").write_text("handoff")
    deadline = time.monotonic() + 2
    while len(pressed) == 1 and time.monotonic() < deadline:
        time.sleep(.02)
    assert pressed == [("left", True), ("left", False)]


def test_locked_input_rejects_unbound_request(owned_input, monkeypatch):
    monkeypatch.setattr(vpointer, "button", lambda *_args, **_kwargs: None)
    held_input.button_down(object(), "left")
    owned_input.clear()
    with pytest.raises(PermissionError, match="Core did not authorize"):
        held_input.prepare()
    assert held_input.button_held("left")


def test_gesture_releases_even_if_canceled_mid_click(monkeypatch):
    pressed = []
    monkeypatch.setattr(vpointer, "button", lambda _info, name, down, **kwargs: pressed.append((name, down, kwargs)))

    def interrupted(_seconds):
        raise PermissionError("canceled")

    monkeypatch.setattr(advanced_input, "_sleep", interrupted)
    with pytest.raises(PermissionError, match="canceled"):
        advanced_input._clicks(object(), "left", 1, 250)
    assert pressed == [("left", True, {}), ("left", False, {"cleanup": True})]


def test_typed_clipboard_rejects_invalid_png(monkeypatch):
    def unexpected(*_args):
        pytest.fail("An invalid image reached the clipboard")

    monkeypatch.setattr(clipboard, "write_typed", unexpected)
    value = base64.b64encode(b"not a PNG").decode()
    with pytest.raises(ValueError, match="valid PNG"):
        clipboard.model_set(value, "image/png", "agent")


@pytest.fixture
def private_desktop(nested_sway, monkeypatch, tmp_path):
    pytest.importorskip("pywayland")
    for var, key in (("JARVIS_AGENT_SWAYSOCK", "swaysock"), ("JARVIS_AGENT_WAYLAND_DISPLAY", "wayland_display"),
                     ("JARVIS_AGENT_RUNTIME_DIR", "runtime_dir"), ("XDG_RUNTIME_DIR", "runtime_dir")):
        monkeypatch.setenv(var, nested_sway[key])
    monkeypatch.delenv("CINDRO_ISOLATED_DESKTOP", raising=False)
    monkeypatch.setenv("JARVIS_AGENT_POINTER_LOG", str(tmp_path / "pointer.jsonl"))
    session.detect(refresh=True)
    yield
    held_input.release()
    vpointer.close()


def test_real_sway_multi_format_clipboard(private_desktop):
    if not shutil.which("wl-paste"):
        if os.environ.get("CINDRO_REQUIRE_DESKTOP_STACK") == "1":
            pytest.fail("wl-paste is required for clipboard acceptance")
        pytest.skip("wl-paste is required for clipboard acceptance")
    rows = [["Alpha & Beta", "quoted\"\tcell"], ["漢字🙂", "first\nsecond"]]
    assert clipboard.set_table(rows, include_html=True) == {"rows": 2, "cols": 2, "html": True}
    assert {"text/tab-separated-values", "text/html", "text/plain"} <= set(clipboard.formats())
    assert clipboard.get_table() == rows
    assert b"Alpha &amp; Beta" in clipboard.read_format("text/html")

    from PIL import Image
    png = io.BytesIO()
    Image.new("RGB", (3, 2), (17, 80, 205)).save(png, format="PNG")
    data = base64.b64encode(png.getvalue()).decode()
    assert clipboard.model_set(data, "image/png", "agent")["copied_bytes"] == len(png.getvalue())
    actual = clipboard.model_get("image/png", "agent")
    assert actual["data_base64"] == data
    assert clipboard.formats() == ["image/png"]


@pytest.mark.anyio
async def test_real_sway_signed_mcp_hold_and_release(private_desktop, monkeypatch):
    import httpx
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from fastapi import FastAPI
    from mcp.server.fastmcp import FastMCP
    from computer_use_mcp import policy, tools_advanced_input

    private_key = Ed25519PrivateKey.generate()
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    monkeypatch.setenv("CINDRO_DESKTOP_VERIFY_KEY", base64.b64encode(private_key.public_key().public_bytes_raw()).decode())
    session_id = f"signed-wayland-{uuid.uuid4()}"
    monkeypatch.setenv("JARVIS_AGENT_SESSION", session_id)
    owner = {"session_id": session_id, "task_id": "task", "policy_rev": "rev"}

    def grant(tool, arguments, with_owner=True):
        raw = json.dumps({"session_id": owner["session_id"], "tool": tool, "arguments": arguments,
                          "nonce": uuid.uuid4().hex, "expires_ms": int(time.time() * 1000) + 15_000,
                          "browser_context": {"input_owner": owner} if with_owner else {}}).encode()
        return {"x-cindro-desktop-grant": base64.b64encode(raw).decode() + "." +
                base64.b64encode(private_key.sign(raw)).decode()}

    mcp = FastMCP("private-seat-integration", stateless_http=True, json_response=True)
    tools_advanced_input.register(mcp)
    policy.install(mcp)
    desktop_control.install_mcp_gate(mcp)
    app = FastAPI()
    app.include_router(desktop_control.router)
    app.mount("/", mcp.streamable_http_app())
    async with mcp.session_manager.run(), httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="http://127.0.0.1:8000",
            headers={"accept": "application/json,text/event-stream"}) as client:
        async def press():
            arguments = {"x": 300, "y": 400, "coord_space": "desktop"}
            response = await client.post("/mcp", headers=grant("mouse_down", arguments), json={
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "mouse_down", "arguments": arguments},
            })
            return response.json()["result"]

        result = await press()
        assert not result.get("isError") and held_input.button_held("left")
        arguments = {"task_id": owner["task_id"], "policy_rev": owner["policy_rev"]}
        response = await client.post("/desktop/release-input", json=arguments)
        assert response.status_code == 403 and held_input.button_held("left")
        response = await client.post("/desktop/release-input", json=arguments,
                                     headers=grant("desktop_release_input", arguments, with_owner=False))
        assert response.json() == {"ok": True, "released": True}
        assert not held_input.button_held("left") and (await press())["isError"]


_GTK_APP = '''
import gi
import json
import sys
from pathlib import Path

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
from gi.repository import Gdk, Gio, Gtk

output = Path(sys.argv[1])
application = Gtk.Application(application_id="org.cindro.InputFixture")

def log(event, *values):
    with output.open("a") as handle:
        handle.write(json.dumps([event, *values]) + "\\n")

def activate(app):
    window = Gtk.ApplicationWindow(application=app, title="Cindro input fixture")
    field = Gtk.Entry()
    overlay = Gtk.Overlay()
    overlay.set_child(field)
    window.set_child(overlay)
    # Use an inert surface for the manual pointer stream. The text entry can
    # claim otherwise identical motion as a selection gesture.
    gesture_area = Gtk.DrawingArea()
    gesture_area.set_size_request(240, 230)
    gesture_area.set_halign(Gtk.Align.START)
    gesture_area.set_valign(Gtk.Align.START)
    gesture_area.set_margin_start(240)
    gesture_area.set_margin_top(330)
    overlay.add_overlay(gesture_area)
    field.set_tooltip_text("Cindro hover fixture")
    field.connect("query-tooltip", lambda *_: log("tooltip") or False)
    field.connect("changed", lambda entry: log("text", entry.get_text()))
    source_path = output.with_name("drag-file.txt")
    source_path.write_text("Cindro drag fixture")
    source = Gtk.Label(label="Drag file from here")
    source.set_halign(Gtk.Align.START)
    source.set_margin_start(80)
    target = Gtk.Label(label="Drop file here")
    target.set_halign(Gtk.Align.END)
    target.set_margin_end(80)
    for label in (source, target):
        label.set_size_request(300, 100)
        label.set_valign(Gtk.Align.END)
        label.set_margin_bottom(80)
        overlay.add_overlay(label)
    reset = Gtk.Button(label="Clear text")
    reset.set_size_request(100, 100)
    reset.set_halign(Gtk.Align.CENTER)
    reset.set_valign(Gtk.Align.END)
    reset.set_margin_bottom(80)
    reset.connect("clicked", lambda _button: (field.set_text(""), field.grab_focus()))
    overlay.add_overlay(reset)
    drag = Gtk.DragSource(actions=Gdk.DragAction.COPY)
    drag.set_content(Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_list([Gio.File.new_for_path(str(source_path))])))
    source.add_controller(drag)
    drop = Gtk.DropTarget.new(Gdk.FileList, Gdk.DragAction.COPY)
    drop.connect("drop", lambda _, files, x, y: log("file-drop", Path(files.get_files()[0].get_path()).read_text()) or True)
    target.add_controller(drop)
    keyboard = Gtk.EventControllerKey()
    keyboard.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
    keyboard.connect("key-pressed", lambda _, symbol, code, state: log("key", symbol, int(state)) or False)
    keyboard.connect("key-released", lambda _, symbol, code, state: log("key-up", symbol, int(state)))
    window.add_controller(keyboard)
    click = Gtk.GestureClick()
    click.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
    click.connect("pressed", lambda g, count, x, y: log("down", count, x, y, int(g.get_current_event_state())))
    click.connect("released", lambda g, count, x, y: log("up", count, x, y, int(g.get_current_event_state())))
    window.add_controller(click)
    motion = Gtk.EventControllerMotion()
    motion.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
    motion.connect("motion", lambda controller, x, y: log("motion", x, y, int(controller.get_current_event_state())))
    window.add_controller(motion)
    scroll = Gtk.EventControllerScroll(flags=Gtk.EventControllerScrollFlags.BOTH_AXES)
    scroll.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
    scroll.connect("scroll", lambda _s, x, y: log("scroll", x, y) or False)
    window.add_controller(scroll)
    window.present()
    field.grab_focus()
    log("ready")

application.connect("activate", activate)
application.run([])
'''


def _wait_events(path, condition, timeout=4):
    deadline = time.monotonic() + timeout
    events = []
    while time.monotonic() < deadline:
        if path.exists():
            data = path.read_text()
            events = [json.loads(line) for line in data.split("\n")[:-1]]
        if condition(events):
            return events
        time.sleep(.03)
    pytest.fail(f"The Wayland application did not observe the expected events: {events[-25:]}")


def test_real_sway_gtk_input_watchdog_and_unicode(private_desktop, tmp_path, monkeypatch):
    gtk_python = os.environ.get("CINDRO_GTK_TEST_PYTHON", sys.executable)
    check = subprocess.run([gtk_python, "-c", "import gi; gi.require_version('Gtk', '4.0'); from gi.repository import Gtk"],
                           capture_output=True)
    if check.returncode:
        if os.environ.get("CINDRO_REQUIRE_DESKTOP_STACK") == "1":
            pytest.fail(check.stderr.decode(errors="replace"))
        pytest.skip("PyGObject GTK4 is required for the native input acceptance fixture")
    from computer_use_mcp import input as basic_input, windows

    path = tmp_path / "events.jsonl"
    env = session.get_session("agent").env()
    env["GDK_BACKEND"] = "wayland"
    with subprocess.Popen([gtk_python, "-c", _GTK_APP, str(path)], env=env, stdout=subprocess.DEVNULL,
                          stderr=subprocess.PIPE) as app:
        try:
            _wait_events(path, lambda events: ["ready"] in events)
            deadline = time.monotonic() + 4
            while time.monotonic() < deadline:
                mapped = next((item for item in windows.list_windows("agent")
                               if item.get("title") == "Cindro input fixture" and item.get("active")), None)
                if mapped:
                    break
                time.sleep(.03)
            assert mapped, "GTK4 input fixture did not map and focus its Wayland window"
            probe_x = 480
            deadline = time.monotonic() + 4
            while time.monotonic() < deadline and '"motion"' not in path.read_text():
                basic_input.move(probe_x, 300, coord_space="desktop")
                probe_x = 481 if probe_x == 480 else 480
                time.sleep(.05)
            assert '"motion"' in path.read_text(), "GTK4 did not receive the initial Wayland pointer motion"
            advanced_input.mouse_click_ex(500, 300, clicks=2, modifiers="shift", coord_space="desktop")
            events = _wait_events(path, lambda ev: any(e[0] == "down" and e[1] == 2 for e in ev))
            assert any(e[0] == "down" and e[4] & 1 for e in events)
            assert advanced_input.mouse_position()["desktop_pos"] == (500, 300)

            advanced_input.key_down("shift")
            basic_input.key_press("a")
            advanced_input.key_up("shift")
            _wait_events(path, lambda ev: ["text", "A"] in ev)
            basic_input.key_press("ctrl+a")
            basic_input.key_press("backspace")
            text = "é漢🙂👩🏽\u200d💻Z"
            assert not clipboard.formats()
            advanced_input.type_text_paced(text, delay_ms=1)
            _wait_events(path, lambda ev: ["text", text] in ev)
            assert not clipboard.formats()
            before = len(path.read_text().splitlines())
            advanced_input.mouse_click_ex(800, 860, coord_space="desktop")
            _wait_events(path, lambda ev: ["text", ""] in ev[before:])

            clipboard.set_table([["Old", "clipboard"]], include_html=True)
            old_formats = set(clipboard.formats())
            before = len(path.read_text().splitlines())
            advanced_input.type_text_paced(text, delay_ms=1)
            _wait_events(path, lambda ev: ["text", text] in ev[before:])
            assert set(clipboard.formats()) == old_formats
            assert clipboard.get_table() == [["Old", "clipboard"]]

            before = len(path.read_text().splitlines())
            advanced_input.mouse_down(300, 400, coord_space="desktop")
            events = _wait_events(path, lambda ev: any(e[0] == "down" for e in ev[before:]))
            down = next(e for e in events[before:] if e[0] == "down")
            basic_input.move(350, 425, coord_space="desktop")
            button1_mask = 1 << 8  # GDK_BUTTON1_MASK
            _wait_events(path, lambda ev: any(e[0] == "motion" and e[3] & button1_mask
                                             for e in ev[before:]))
            advanced_input.mouse_up(400, 450, coord_space="desktop")
            drop = [down[2] + 100, down[3] + 50]
            events = _wait_events(path, lambda ev: any(e[0] == "motion" and e[1:3] == drop
                                                       and e[3] & button1_mask for e in ev[before:]))
            assert advanced_input.mouse_position()["desktop_pos"] == (400, 450)
            # GTK can cancel the click gesture when drag motion crosses its
            # threshold. The next real pointer event proves the button is up.
            basic_input.move(420, 475, coord_space="desktop")
            after_drop = [drop[0] + 20, drop[1] + 25]
            _wait_events(path, lambda ev: any(e[0] == "motion" and e[1:3] == after_drop
                                              and not (e[3] & button1_mask) for e in ev[len(events):]))
            advanced_input.mouse_drag_smooth(200, 860, 1380, 860, steps=20)
            _wait_events(path, lambda ev: ["file-drop", "Cindro drag fixture"] in ev)
            advanced_input.mouse_hover(450, 300, dwell_ms=750, coord_space="desktop")
            _wait_events(path, lambda ev: ["tooltip"] in ev)
            advanced_input.scroll_smooth(.5, "right", 460, 310, coord_space="desktop")
            _wait_events(path, lambda ev: any(e[0] == "scroll" and e[1] > 0 for e in ev))

            monkeypatch.setattr(held_input, "HOLD_SECONDS", .2)
            before = len(path.read_text().splitlines())
            advanced_input.key_down("shift")
            _wait_events(path, lambda ev: any(e[0] == "key-up" and e[1] == 65505 for e in ev[before:]))
            assert not held_input._keyboard
        finally:
            app.terminate()
            app.wait(timeout=5)
            if sys.exc_info()[0]:
                print(app.stderr.read().decode(errors="replace"))
