#!/usr/bin/env python3
"""Exercise real GTK controls, Sway frames, and Tesseract through the signed MCP engine.

Run as a normal user with Sway, grim, Tesseract English data, AT-SPI,
python3-gi/GTK 3 and the computer-use Python dependencies installed.
This harness uses a fresh compositor and a disposable signing key. It checks
the engine protocol, including a separate bubblewrap namespace when requested.
"""
from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import io
import json
import os
from pathlib import Path
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from xml.sax.saxutils import escape

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from PIL import Image

REPO = Path(__file__).resolve().parents[1]

FIXTURE = """
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk

window = Gtk.Window(title="Cindro Observation Fixture")
window.set_default_size(550, 350)
outer = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, margin=20)
window.add(outer)

label = Gtk.Label(label="Desktop observation ready")
outer.pack_start(label, False, False, 0)
button = Gtk.Button(label="Visible Target")
def toggle_label(_):
    label.set_text("Verified selection" if label.get_text() == "Desktop observation ready"
                   else "Desktop observation ready")
button.connect("clicked", toggle_label)
outer.pack_start(button, False, False, 0)

entry = Gtk.Entry()
entry.set_text("fixture start")
entry.get_accessible().set_name("Editable field")
outer.pack_start(entry, False, False, 0)
password = Gtk.Entry(visibility=False)
password.set_text("fixture-private-value")
password.get_accessible().set_name("Password")
outer.pack_start(password, False, False, 0)

outer.pack_start(Gtk.CheckButton(label="Toggle fixture"), False, False, 0)
expanded = Gtk.Expander(label="Fixture details")
expanded.add(Gtk.Label(label="Expanded detail text"))
outer.pack_start(expanded, False, False, 0)

notebook = Gtk.Notebook()
notebook.append_page(Gtk.Label(label="First page content"), Gtk.Label(label="First fixture tab"))
notebook.append_page(Gtk.Label(label="Second page content"), Gtk.Label(label="Second fixture tab"))
outer.pack_start(notebook, True, True, 0)

window.connect("destroy", Gtk.main_quit)
window.show_all()
entry.grab_focus()
Gtk.main()
"""


def _bytes(value: bytes) -> str:
    return base64.b64encode(value).decode()


def _stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)


def _wait_for(predicate, process: subprocess.Popen):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Process stopped during startup with code {process.returncode}")
        if result := predicate():
            return result
        time.sleep(.1)
    raise TimeoutError("Desktop or MCP endpoint did not start")


class Engine:
    def __init__(self, socket: str, bearer: str, private_key, session_id: str):
        self.http = httpx.Client(
            base_url="http://desktop", transport=httpx.HTTPTransport(uds=socket), timeout=30,
            headers={"Authorization": "Bearer " + bearer,
                     "Accept": "application/json, text/event-stream"},
        )
        self.private_key, self.session_id = private_key, session_id
        self.initialize()

    def grant(self, operation, arguments, context=None):
        raw = json.dumps({
            "session_id": self.session_id, "tool": operation, "arguments": arguments,
            "nonce": secrets.token_hex(16), "expires_ms": int(time.time() * 1000) + 25000,
            "browser_context": {**(context or {}), "input_owner": {
                "session_id": self.session_id, "task_id": "observation-smoke", "policy_rev": "fixture",
            }},
        }, separators=(",", ":")).encode()
        return {"X-Cindro-Desktop-Grant": _bytes(raw) + "." + _bytes(self.private_key.sign(raw))}

    def rpc(self, method, params, headers=None, notification=False):
        payload = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notification:
            payload["id"] = secrets.token_hex(8)
        response = self.http.post("/mcp", json=payload, headers=headers)
        response.raise_for_status()
        if notification:
            return response
        if response.headers.get("content-type", "").startswith("text/event-stream"):
            message = next(json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: "))
        else:
            message = response.json()
        if "error" in message:
            raise RuntimeError(message["error"])
        return message["result"], response

    def initialize(self):
        _, response = self.rpc("initialize", {
            "protocolVersion": "2025-03-26", "capabilities": {},
            "clientInfo": {"name": "linux-desktop-observation-smoke", "version": "1"},
        })
        self.http.headers["Mcp-Session-Id"] = response.headers["Mcp-Session-Id"]
        self.rpc("notifications/initialized", {}, notification=True)

    def context(self, operation, arguments):
        body = {"tab_id": None, "tool": operation, "arguments": arguments}
        response = self.http.post("/browser/context", json=body, headers=self.grant("browser_context", body))
        response.raise_for_status()
        target = response.json()
        return {key: target[key] for key in ("tab_id", "origin", "target_fingerprint", "native_resolution")
                if key in target}

    def tool(self, operation, arguments=None, *, bound=False, context=None, allow_error=False):
        arguments = arguments or {}
        if bound:
            context = self.context(operation, arguments)
        result, _ = self.rpc("tools/call", {"name": operation, "arguments": arguments},
                             headers=self.grant(operation, arguments, context))
        items = result["content"]
        if items[0]["type"] == "image":
            value = json.loads(items[1]["text"])
            value["image"] = base64.b64decode(items[0]["data"])
        else:
            try:
                value = json.loads(items[0]["text"])
            except json.JSONDecodeError:
                value = {"error": items[0]["text"]}
        if not allow_error and (result.get("isError") or "error" in value):
            raise RuntimeError(f"{operation}: {value}")
        return value


def _namespace(command, directory, enabled):
    if not enabled:
        return command
    return ["bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--ro-bind",
            "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--bind",
            str(directory), str(directory), "--", *command]


def _start_desktop(stack, directory, separate_namespace, title="Cindro Observation Fixture"):
    directory.mkdir(mode=0o700)
    runtime = directory / "run"
    runtime.mkdir(mode=0o700)
    home = directory / "home"
    home.mkdir(mode=0o700)
    gtk = directory / "gtk_fixture.py"
    gtk.write_text(FIXTURE.replace("Cindro Observation Fixture", title))
    bus_config = directory / "session-bus.conf"
    address = f"unix:path={runtime}/.dbus"
    bus_config.write_text(
        f"<busconfig><type>session</type><listen>{escape(address)}</listen>"
        '<auth>EXTERNAL</auth><standard_session_servicedirs/>'
        '<policy context="default"><allow send_destination="*"/>'
        '<allow receive_sender="*"/><allow own="*"/></policy></busconfig>'
    )
    sway_config = directory / "sway.conf"
    sway_config.write_text(
        "output HEADLESS-1 resolution 900x650 position 0 0\ndefault_border none\n"
        "xwayland disable\n"
        f"exec /usr/bin/python3 {shlex.quote(str(gtk))}\n"
    )
    env = {key: value for key, value in os.environ.items()
           if key in {"PATH", "LD_LIBRARY_PATH", "LANG", "LC_ALL"}}
    env.update(
        HOME=str(home), XDG_RUNTIME_DIR=str(runtime), WLR_BACKENDS="headless",
        WLR_RENDERER="pixman", WLR_LIBINPUT_NO_DEVICES="1", GDK_BACKEND="wayland",
    )
    sway_log = stack.enter_context((directory / "sway.log").open("w"))
    command = ["dbus-run-session", f"--config-file={bus_config}", "--", "sway", "-c", str(sway_config)]
    sway = subprocess.Popen(
        _namespace(command, directory, separate_namespace),
        env=env, stdout=sway_log, stderr=sway_log, start_new_session=True,
    )
    stack.callback(_stop, sway)

    def sway_socket():
        sock = next(runtime.glob("sway-ipc.*.sock"), None)
        compositor = next((path for path in runtime.glob("wayland-*") if path.is_socket()), None)
        return (sock, compositor) if sock and compositor else None

    sway_socket, display_socket = _wait_for(sway_socket, sway)
    return env, runtime, address, sway_socket, display_socket


def _start_engine(stack, directory, desktop, separate_namespace):
    env, runtime, address, sway_socket, display_socket = desktop
    engine_socket = str(runtime / "engine")
    bearer, session_id = secrets.token_hex(16), "observation-" + secrets.token_hex(6)
    private_key = Ed25519PrivateKey.generate()
    env = {**env, "DBUS_SESSION_BUS_ADDRESS": address, "WAYLAND_DISPLAY": display_socket.name,
           "SWAYSOCK": str(sway_socket), "JARVIS_AGENT_RUNTIME_DIR": str(runtime),
           "JARVIS_AGENT_SESSION": session_id, "JARVIS_AGENT_WAYLAND_DISPLAY": display_socket.name,
           "JARVIS_AGENT_SWAYSOCK": str(sway_socket), "CINDRO_ISOLATED_DESKTOP": "1",
           "CINDRO_DESKTOP_VERIFY_KEY": _bytes(private_key.public_key().public_bytes_raw()),
           "COMPUTER_USE_PORT": "8794", "COMPUTER_USE_BEARER": bearer, "COMPUTER_USE_UDS": engine_socket}
    command = [sys.executable, "-m", "computer_use_mcp.server"]
    engine_log = stack.enter_context((directory / "engine.log").open("w"))
    process = subprocess.Popen(_namespace(command, directory, separate_namespace),
                               env=env, stdout=engine_log, stderr=engine_log,
                               cwd=REPO / "computer-use", start_new_session=True)
    stack.callback(_stop, process)
    _wait_for(lambda: Path(engine_socket).is_socket(), process)
    engine = Engine(engine_socket, bearer, private_key, session_id)
    stack.callback(engine.http.close)
    return engine


def _verify(engine, other_engine):
    catalog, _ = engine.rpc("tools/list", {})
    required = {"screen_ocr", "screen_find_text", "click_text", "window_screenshot",
                "wait_for_screen_change", "wait_for_screen_idle", "ui_tree", "ui_find", "ui_focused",
                "ui_element_at", "ui_click", "ui_set_value", "ui_toggle", "ui_expand", "ui_select"}
    assert required <= {tool["name"] for tool in catalog["tools"]}

    deadline = time.monotonic() + 8
    while True:
        start = time.monotonic()
        tree = engine.tool("ui_tree", allow_error=True)
        if "elements" in tree or time.monotonic() > deadline:
            break
        time.sleep(.2)
    assert "elements" in tree, tree
    accessibility_ms = round((time.monotonic() - start) * 1000, 1)
    assert "fixture-private-value" not in json.dumps(tree)
    assert any(node["protected"] for node in tree["elements"])
    other_tree = other_engine.tool("ui_tree")
    assert other_tree["elements"][0]["name"] == "Other Desktop Fixture"
    foreign = engine.tool("ui_tree", {"window": "Other Desktop Fixture"}, allow_error=True)
    assert "unavailable" in foreign["error"].lower()

    shot = engine.tool("window_screenshot", {"max_width": 450})
    image = Image.open(io.BytesIO(shot["image"]))
    assert image.size == (450, 325)
    assert shot["scale"] == .5 and shot["window_id"] == tree["window"]
    edge = engine.tool("ui_element_at", {"x": 449.99, "y": 324.99})
    assert edge["desktop_pos"] == [899, 649]

    start = time.monotonic()
    match = engine.tool("screen_find_text", {"text": "Visible Target", "exact": True})
    ocr_first_ms = round((time.monotonic() - start) * 1000, 1)
    start = time.monotonic()
    recognized = engine.tool("screen_ocr", {"include_words": True})
    ocr_cached_ms = round((time.monotonic() - start) * 1000, 1)
    assert any(line["words"] for line in recognized["lines"])
    center = match["matches"][0]["center"]
    element = engine.tool("ui_element_at", {"x": center[0] / 2, "y": center[1] / 2})["element"]
    assert element["name"] == "Visible Target"

    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(engine.tool, "wait_for_screen_change", {
            "timeout_s": 8, "interval_s": .15, "region_x": 300,
            "region_y": 12, "region_w": 300, "region_h": 38,
        })
        time.sleep(.4)
        assert engine.tool("click_text", {"text": "Visible Target", "exact": True}, bound=True)["clicked"] == "left"
        assert pending.result()["changed"] is True
    assert engine.tool("wait_for_screen_idle", {"quiet_s": .3, "timeout_s": 3})["idle"] is True
    assert engine.tool("screen_find_text", {"text": "Verified selection", "exact": True})["count"] == 1

    field = engine.tool("ui_find", {"name": "Editable field"})["elements"][0]
    assert engine.tool("ui_set_value", {"eid": field["eid"], "text": "new verified text"}, bound=True)["performed"] == "editable_text"
    assert engine.tool("ui_find", {"name": "Editable field"})["elements"][0]["value"] == "new verified text"
    assert engine.tool("ui_toggle", {"name": "Toggle fixture"}, bound=True)["performed"] == "toggle"
    assert "checked" in engine.tool("ui_find", {"name": "Toggle fixture"})["elements"][0]["states"]
    assert engine.tool("ui_expand", {"name": "Fixture details"}, bound=True)["performed"] == "expand"
    # Expanding re-lays out the window; let it settle so the collapse is authorized
    # against the control's final position rather than a mid-layout one.
    assert engine.tool("wait_for_screen_idle", {"quiet_s": .3, "timeout_s": 3})["idle"] is True
    assert engine.tool("ui_expand", {"name": "Fixture details", "expand": False}, bound=True)["performed"] == "collapse"
    # GTK can finish its layout after reporting the collapsed accessibility state.
    assert engine.tool("wait_for_screen_idle", {"quiet_s": .3, "timeout_s": 3})["idle"] is True
    assert engine.tool("ui_select", {"name": "Second fixture tab"}, bound=True)["performed"] == "select"
    assert "selected" in engine.tool("ui_find", {"name": "Second fixture tab"})["elements"][0]["states"]

    changed = {"name": "Toggle fixture"}
    context = engine.context("ui_toggle", changed)
    engine.tool("ui_toggle", changed, bound=True)
    stale = engine.tool("ui_toggle", changed, context=context, allow_error=True)
    assert "changed" in stale["error"].lower(), stale

    assert engine.tool("ui_click", {"eid": element["eid"], "method": "invoke"}, bound=True)["performed"] == "invoke"
    assert engine.tool("ui_find", {"name": "Desktop observation ready"})["count"] == 1
    assert engine.tool("ui_click", {"eid": element["eid"], "method": "mouse"}, bound=True)["performed"] == "mouse"
    assert engine.tool("ui_find", {"name": "Verified selection"})["count"] == 1
    x, y, w, h = field["rect"]
    engine.tool("mouse_click", {"x": x + w // 2, "y": y + h // 2, "coord_space": "desktop"}, bound=True)
    engine.tool("key_down", {"combo": "Shift"}, bound=True)
    try:
        focused = engine.tool("ui_focused")["element"]
        assert focused and focused["eid"] == field["eid"], focused
    finally:
        engine.tool("key_up", {"combo": "Shift"}, bound=True)

    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(engine.tool, "wait_for_screen_change", {
            "timeout_s": 15, "region_x": 0, "region_y": 0, "region_w": 40, "region_h": 40,
        }, allow_error=True)
        time.sleep(.5)
        body = {"held": True}
        takeover = engine.http.post("/desktop/control", json=body, headers=engine.grant("desktop_control", body))
        takeover.raise_for_status()
        assert takeover.json()["held"] is True
        revoked = pending.result(timeout=4)
        assert "user" in revoked.get("error", "").casefold(), revoked
    return {
        "real_mcp_tools": len(required), "ocr_first_ms": ocr_first_ms, "ocr_cached_ms": ocr_cached_ms,
        "accessibility_tree_ms": accessibility_ms, "accessibility_nodes": tree["count"],
        "focused_role": focused["role"], "private_desktops_checked": 2,
        "user_takeover_canceled_wait": True,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--separate-namespace", action="store_true", help="Run each compositor and engine in separate bubblewrap namespaces")
    args = parser.parse_args()
    dependencies = ["sway", "grim", "dbus-run-session", "tesseract"]
    if args.separate_namespace:
        dependencies.append("bwrap")
    if missing := [program for program in dependencies if not shutil.which(program)]:
        parser.error("Install dependencies: " + ", ".join(missing))
    with tempfile.TemporaryDirectory(prefix="cindro-observe-") as scratch:
        directory = Path(scratch)
        try:
            with ExitStack() as stack:
                owner = directory / "a"
                other = directory / "b"
                engine = _start_engine(stack, owner, _start_desktop(stack, owner, args.separate_namespace),
                                       args.separate_namespace)
                other_desktop = _start_desktop(stack, other, args.separate_namespace, "Other Desktop Fixture")
                other_engine = _start_engine(stack, other, other_desktop, args.separate_namespace)
                results = _verify(engine, other_engine)
        except Exception:
            for file in directory.glob("*/*.log"):
                if file.name in {"engine.log", "sway.log"}:
                    print(file.read_text()[-5000:], file=sys.stderr)
            raise
    results["separate_namespace"] = args.separate_namespace
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
