"""Real-Chromium integration tests for graphical (VM-console) browser control.

Headless Chromium runs the REAL unpacked extension, connected to the engine's
real ExtensionBridge; the MCP tool functions drive fixture pages that behave
like noVNC / Guacamole consoles (canvas framebuffers that log input in GUEST
coordinates). See browser_lab.py. Skipped when no Chromium binary is available
(set CINDRO_TEST_CHROMIUM to point at one).
"""

import base64
import asyncio
import json
import urllib.error
import urllib.request
import os
import sys
import time

import pytest

from browser_lab import Lab, find_chromium

CHROMIUM = find_chromium()
# CI jobs that exist to run this lab (e.g. windows-browser-lab) set this so a
# missing/broken browser FAILS instead of silently skipping to green.
REQUIRED = bool(os.environ.get("CINDRO_REQUIRE_BROWSER_LAB"))
pytestmark = pytest.mark.skipif(CHROMIUM is None and not REQUIRED,
                                reason="no Chromium binary for the browser lab")


def _start(ext):
    if CHROMIUM is None:
        pytest.fail("CINDRO_REQUIRE_BROWSER_LAB is set but no Chromium binary was found")
    lab = Lab(ext)
    try:
        return lab.start(CHROMIUM)
    except Exception as exc:  # pragma: no cover - environment problem, not a code bug
        lab.stop()
        if REQUIRED:
            pytest.fail(f"browser lab could not start: {exc}")
        pytest.skip(f"browser lab could not start: {exc}")


@pytest.fixture(scope="module", params=["cindro", "bridge"])
def lab(request):
    """The whole suite runs against BOTH shipped extensions: extension/ (the
    Cindro side-panel extension) and computer-use/extension/ (the standalone
    bridge). They load the same visual.js."""
    from computer_use_mcp import browser_visual as bv
    bv.store.clear()
    lb = _start(request.param)
    yield lb
    lb.stop()
    bv.store.clear()


def downs(log, kind="mousedown"):
    return [(e["gx"], e["gy"]) for e in log if e["type"] == kind]


def near(a, b, tol=1):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def inspect(lab, **kw):
    out = lab.tool("browser_visual_inspect", **kw)
    assert out[0].__class__.__name__ == "Image", out
    return json.loads(out[-1])


def test_novnc_console_detected_and_clicked_in_guest_coords(lab):
    tab = lab.open("novnc.html")
    meta = inspect(lab, tab_id=tab)
    assert meta["graphical"] and meta["primary_kind"] == "novnc"
    s1 = meta["surfaces"][0]
    assert s1["framebuffer"] == {"w": 1024, "h": 768}
    assert s1["rect_image"] == {"x": 40, "y": 30, "w": 800, "h": 600}
    # image coords: the surface center
    lab.call("browser_click_xy", x=440, y=330)
    log = lab.log(tab)
    assert near(downs(log)[0], (512, 384))
    assert all(e["trusted"] for e in log)                 # real input, not synthetic JS
    assert [e["type"] for e in log][:3] == ["mousemove", "mousedown", "mouseup"]
    # guest framebuffer coords
    lab.call("browser_click_xy", x=1000, y=700, coord_space="surface", surface="s1")
    assert near(downs(lab.log(tab))[0], (1000, 700))
    lab.call("browser_tab_close", tab_id=tab)


def test_verify_loop_sees_the_console_change(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    # the console's red "button" lives at guest (100..300, 100..160)
    out = lab.tool("browser_click_xy", x=200, y=130, coord_space="surface", verify=True,
                   settle_ms=300)
    res = json.loads(out[-1])
    assert out[0].__class__.__name__ == "Image"
    assert res["verify"]["screen_changed"] is True and res["verify"]["change_ratio"] > 0.002
    # clicking empty framebuffer changes nothing
    out = lab.tool("browser_click_xy", x=900, y=700, coord_space="surface", verify=True,
                   settle_ms=200)
    assert json.loads(out[-1])["verify"]["screen_changed"] is False
    lab.call("browser_tab_close", tab_id=tab)


def test_double_right_shift_click_drag_and_hold(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    lab.call("browser_click_xy", x=300, y=300, clicks=2)
    log = lab.log(tab)
    assert [e["detail"] for e in log if e["type"] == "mousedown"] == [1, 2]
    assert any(e["type"] == "dblclick" for e in log)
    lab.call("browser_click_xy", x=300, y=300, button="right")
    log = lab.log(tab)
    assert [e["button"] for e in log if e["type"] == "mousedown"] == [2]
    assert any(e["type"] == "contextmenu" for e in log)
    lab.call("browser_click_xy", x=300, y=300, modifiers="shift")
    log = lab.log(tab)
    assert [e["shift"] for e in log if e["type"] == "mousedown"] == [True]
    assert [e["key"] for e in log if e["type"] == "keydown"] == ["Shift"]   # the VM sees Shift
    # drag: press at A, moves with the button held, release at B
    lab.call("browser_drag_xy", x1=100, y1=100, x2=400, y2=300, steps=6)
    log = lab.log(tab)
    mv = [e for e in log if e["type"] == "mousemove" and e["buttons"] == 1]
    assert len(mv) >= 5
    assert near(downs(log)[0], ((100 - 40) * 1.28, (100 - 30) * 1.28))
    assert near(downs(log, "mouseup")[0], ((400 - 40) * 1.28, (300 - 30) * 1.28))
    # manual hold: down, move, up
    lab.call("browser_mouse_down", x=200, y=200)
    lab.call("browser_move_xy", x=250, y=260, steps=3)
    lab.call("browser_mouse_up")
    log = lab.log(tab)
    kinds = [e["type"] for e in log if e["type"] != "mousemove"]
    assert kinds == ["mousedown", "mouseup"]
    i_down = [e["type"] for e in log].index("mousedown")
    i_up = [e["type"] for e in log].index("mouseup")
    held_moves = [e for e in log[i_down:i_up] if e["type"] == "mousemove"]
    assert len(held_moves) >= 2 and all(e["buttons"] == 1 for e in held_moves)
    assert near(downs(log, "mouseup")[0], ((250 - 40) * 1.28, (260 - 30) * 1.28))
    lab.call("browser_tab_close", tab_id=tab)


def test_keyboard_shortcuts_and_typing_reach_the_console(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    lab.call("browser_click_xy", x=400, y=300)   # focus the console canvas
    meta = inspect(lab, tab_id=tab)
    assert meta["surfaces"][0]["focused"] is True
    lab.log(tab)
    lab.call("browser_key_press", keys="ctrl+alt+delete")
    log = lab.log(tab)
    assert [(e["type"], e["key"]) for e in log] == [
        ("keydown", "Control"), ("keydown", "Alt"), ("keydown", "Delete"),
        ("keyup", "Delete"), ("keyup", "Alt"), ("keyup", "Control")]
    dl = [e for e in log if e["key"] == "Delete"][0]
    assert dl["ctrl"] and dl["alt"] and dl["keyCode"] == 46 and dl["code"] == "Delete"
    lab.call("browser_key_press", keys="win+r")
    log = lab.log(tab)
    r = [e for e in log if e["key"] == "r" and e["type"] == "keydown"][0]
    assert r["meta"] and r["code"] == "KeyR"
    res = lab.call("browser_type_trusted", text="ipconfig /all", submit=True)
    assert res["mode"] == "keys"          # a focused canvas never gets insertText
    log = lab.log(tab)
    typed = "".join(e["key"] for e in log if e["type"] == "keydown" and len(e["key"]) == 1)
    assert typed == "ipconfig /all"
    assert [e["key"] for e in log if e["type"] == "keydown"][-1] == "Enter"
    slash = [e for e in log if e["type"] == "keydown" and e["key"] == "/"][0]
    assert slash["code"] == "Slash" and slash["keyCode"] == 191
    res = lab.call("browser_type_trusted", text='Pa$$w0rd!"')
    log = lab.log(tab)
    typed = "".join(e["key"] for e in log if e["type"] == "keydown" and len(e["key"]) == 1)
    assert typed == 'Pa$$w0rd!"'
    assert all(e["trusted"] for e in log)
    lab.call("browser_tab_close", tab_id=tab)


def test_scroll_wheel_notches(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    lab.call("browser_scroll_xy", x=400, y=300, direction="down", amount=3)
    wheels = [e for e in lab.log(tab) if e["type"] == "wheel"]
    assert [w["dy"] for w in wheels] == [100, 100, 100]
    lab.call("browser_scroll_xy", x=400, y=300, direction="up", amount=1)
    assert [w["dy"] for w in lab.log(tab) if w["type"] == "wheel"] == [-100]
    lab.call("browser_tab_close", tab_id=tab)


@pytest.mark.parametrize("page,origin", [
    ("frame_outer.html", (162, 102)),          # cross-origin iframe (OOPIF), border+padding
    ("nested.html", (222, 142)),               # main -> wrapper iframe -> cross-origin console
])
def test_iframe_offsets_are_composed(lab, page, origin):
    tab = lab.open(page)
    meta = inspect(lab, tab_id=tab)
    s1 = meta["surfaces"][0]
    assert s1["kind"] == "guacamole"
    assert s1["rect_image"] == {"x": origin[0], "y": origin[1], "w": 640, "h": 480}
    assert s1.get("frame_placement", "exact") == "exact"
    lab.call("browser_click_xy", x=origin[0] + 200, y=origin[1] + 130)
    assert near(downs(lab.log(tab))[0], (200, 130))
    lab.call("browser_click_xy", x=600, y=400, coord_space="surface")
    assert near(downs(lab.log(tab))[0], (600, 400))
    lab.call("browser_type_trusted", text="ok")
    assert "".join(e["key"] for e in lab.log(tab) if e["type"] == "keydown") == "ok"
    lab.call("browser_tab_close", tab_id=tab)


def test_css_transformed_iframe_and_letterboxed_canvas(lab):
    tab = lab.open("frame_outer_scaled.html")
    meta = inspect(lab, tab_id=tab)
    assert meta["surfaces"][0]["rect_image"]["w"] == 480        # scale(0.75)
    lab.call("browser_click_xy", x=320, y=240, coord_space="surface")
    assert near(downs(lab.log(tab))[0], (320, 240), tol=2)
    lab.call("browser_tab_close", tab_id=tab)

    tab = lab.open("letterbox.html")
    meta = inspect(lab, tab_id=tab)
    s1 = meta["surfaces"][0]
    # 1920x1080 in an 800x800 object-fit:contain box -> 800x450 band, 175px bars
    assert s1["rect_image"] == {"x": 100, "y": 225, "w": 800, "h": 450}
    lab.call("browser_click_xy", x=1919, y=1079, coord_space="surface")
    assert near(downs(lab.log(tab))[0], (1919, 1079), tol=3)
    lab.call("browser_click_xy", x=960, y=540, coord_space="surface")
    assert near(downs(lab.log(tab))[0], (960, 540), tol=3)
    lab.call("browser_tab_close", tab_id=tab)


def test_browser_zoom_and_hidpi_scaling(lab):
    tab = lab.open("novnc.html")
    lab.sw_eval(f"chrome.tabs.setZoom({tab}, 1.5).then(() => true)")
    time.sleep(0.4)
    meta = inspect(lab, tab_id=tab)
    assert meta["browser_zoom"] == 1.5 and abs(meta["image_px_per_css_px"] - 1.5) < 0.01
    s1 = meta["surfaces"][0]["rect_image"]
    assert (s1["x"], s1["y"]) == (60, 45)
    lab.call("browser_click_xy", x=60 + 300, y=45 + 225)          # guest (256,192)*1.5 css
    assert near(downs(lab.log(tab))[0], (256, 192))
    lab.sw_eval(f"chrome.tabs.setZoom({tab}, 1).then(() => true)")
    # Device pixel ratio 2 (HiDPI): the capture is 2x the CSS viewport.
    lab.call("browser_cdp", method="Emulation.setDeviceMetricsOverride", tab_id=tab,
             params_json=json.dumps({"width": 1100, "height": 700, "deviceScaleFactor": 2,
                                     "mobile": False}))
    meta = inspect(lab, tab_id=tab, max_width=4000, max_height=4000)
    assert meta["image"] == {"width": 2200, "height": 1400} and meta["device_pixel_ratio"] == 2
    lab.call("browser_click_xy", x=(40 + 400) * 2, y=(30 + 300) * 2)
    assert near(downs(lab.log(tab))[0], (512, 384))
    # The default max_width (1280) downscales the 2200px capture: still exact.
    meta = inspect(lab, tab_id=tab)
    k = meta["image_px_per_css_px"]
    assert meta["image"]["width"] == 1280 and abs(k - 1280 / 1100) < 0.01
    lab.call("browser_click_xy", x=440 * k, y=330 * k)
    assert near(downs(lab.log(tab))[0], (512, 384))
    lab.call("browser_tab_close", tab_id=tab)


def test_console_resize_is_detected_then_reinspect_recovers(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    lab.call("browser_cdp", method="Emulation.setDeviceMetricsOverride", tab_id=tab,
             params_json=json.dumps({"width": 900, "height": 650, "deviceScaleFactor": 1,
                                     "mobile": False}))
    res = lab.call("browser_click_xy", x=100, y=100)
    assert "viewport changed" in res["error"]
    assert lab.log(tab) == []                     # nothing was dispatched on a stale map
    meta = inspect(lab, tab_id=tab)
    assert meta["viewport_css"] == {"width": 900, "height": 650}
    lab.call("browser_click_xy", x=440, y=330)
    assert near(downs(lab.log(tab))[0], (512, 384))
    lab.call("browser_cdp", method="Emulation.clearDeviceMetricsOverride", tab_id=tab)
    lab.call("browser_tab_close", tab_id=tab)


def test_page_scroll_since_inspection_is_detected(lab):
    tab = lab.open("letterbox.html")       # its canvas overflows the viewport
    inspect(lab, tab_id=tab)
    lab.eval("document.documentElement.style.overflow='auto';"
             "document.body.style.overflow='auto'; scrollTo(0, 60); scrollY", tab)
    res = lab.call("browser_click_xy", x=500, y=450)
    assert "page scrolled" in res["error"]
    assert lab.log(tab) == []
    inspect(lab, tab_id=tab)
    lab.call("browser_click_xy", x=500, y=450 - 60)
    assert near(downs(lab.log(tab))[0], (960, 540), tol=3)
    lab.call("browser_tab_close", tab_id=tab)


def test_fullscreen_console(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    # Fullscreen needs a user gesture — a trusted CDP click provides one.
    lab.eval("document.getElementById('noVNC_canvas').addEventListener('mousedown', "
             "() => document.getElementById('noVNC_container').requestFullscreen(), {once: true})", tab)
    lab.call("browser_click_xy", x=600, y=500)
    time.sleep(0.6)
    meta = inspect(lab, tab_id=tab)
    assert meta["fullscreen"] is True
    lab.log(tab)
    s1 = meta["surfaces"][0]
    lab.call("browser_click_xy", x=s1["rect_image"]["x"] + 10, y=s1["rect_image"]["y"] + 10)
    assert len(downs(lab.log(tab))) == 1
    lab.eval("document.exitFullscreen()", tab)
    lab.call("browser_tab_close", tab_id=tab)


def test_zoomed_surface_crop_for_reading_console_text(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    meta = inspect(lab, surface="s1")
    assert meta["zoomed_region"] and meta["image_origin_css"] == {"x": 40.0, "y": 30.0}
    assert meta["image"]["width"] == 1280      # magnified from 800 css px
    # coordinates on the crop: its (0,0) is the console's top-left
    lab.call("browser_click_xy", x=meta["image"]["width"] / 2, y=meta["image"]["height"] / 2)
    assert near(downs(lab.log(tab))[0], (512, 384))
    lab.call("browser_tab_close", tab_id=tab)


def test_dom_pages_keep_working_and_insert_mode(lab):
    tab = lab.open("form.html")
    snap = lab.call("browser_snapshot", tab_id=tab)
    assert "graphical" not in snap and "INTERACTIVE" in snap["text"]
    meta = inspect(lab, tab_id=tab)
    assert meta["graphical"] is False
    lab.call("browser_click_xy", x=200, y=65)       # focus the input by pixel
    res = lab.call("browser_type_trusted", text="Ada Lovelace")
    assert res["mode"] == "insert"
    assert lab.eval("document.getElementById('name').value", tab) == "Ada Lovelace"
    # existing DOM tools still work alongside
    lab.call("browser_type", selector="#name", text="Grace")
    lab.call("browser_click", selector="#go")
    assert lab.eval("document.title", tab) == "clicked:Grace"
    lab.call("browser_click", selector="#go", trusted=True)
    shot = lab.tool("browser_screenshot", tab_id=tab)
    assert shot[0].__class__.__name__ == "Image"
    lab.call("browser_tab_close", tab_id=tab)


def test_snapshot_flags_console_pages(lab):
    tab = lab.open("novnc.html")
    snap = lab.call("browser_snapshot", tab_id=tab)
    assert snap["graphical"]["graphical"] and snap["graphical"]["primary_kind"] == "novnc"
    lab.call("browser_tab_close", tab_id=tab)


def test_two_tabs_stay_isolated(lab):
    a = lab.open("novnc.html")
    b = lab.open("letterbox.html")
    inspect(lab, tab_id=a)
    inspect(lab, tab_id=b)
    lab.call("browser_click_xy", x=440, y=330, tab_id=a)      # a's console center
    assert near(downs(lab.log(a))[0], (512, 384))
    assert downs(lab.log(b)) == []
    lab.call("browser_click_xy", x=500, y=450, tab_id=b)      # b's console center
    assert near(downs(lab.log(b))[0], (960, 540), tol=3)
    assert downs(lab.log(a)) == []
    lab.call("browser_tab_close", tab_id=a)
    lab.call("browser_tab_close", tab_id=b)


def test_extension_disconnect_and_recovery(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    lab.sw_eval("(() => { ws.close(); return true; })()")
    deadline = time.time() + 5
    while lab.bridge.connected and time.time() < deadline:
        time.sleep(0.05)
    res = lab.call("browser_click_xy", x=10, y=10)
    assert "not connected" in res["error"].lower()
    deadline = time.time() + 20                      # the extension reconnects by itself
    while not lab.bridge.connected and time.time() < deadline:
        time.sleep(0.1)
    assert lab.bridge.connected
    lab.call("browser_click_xy", x=440, y=330, tab_id=tab)
    assert near(downs(lab.log(tab))[0], (512, 384))
    lab.call("browser_tab_close", tab_id=tab)


def test_concurrent_extension_connects_use_one_socket(lab):
    attempts = lab.sw_eval("""(async () => {
        await new Promise(resolve => {
            ws.addEventListener('close', resolve, {once: true});
            ws.close();
        });
        const Socket = globalThis.WebSocket;
        let attempts = 0;
        globalThis.WebSocket = class extends Socket {
            constructor(url) {
                super(url);
                attempts++;
            }
        };
        try {
            await Promise.all([ensureConnected(), ensureConnected()]);
            await ensureConnected();
            if (attempts === 1 && ws.readyState === Socket.CONNECTING) {
                await new Promise((resolve, reject) => {
                    ws.addEventListener('open', resolve, {once: true});
                    ws.addEventListener('close', () => reject(new Error('bridge closed')), {once: true});
                });
            }
            return attempts;
        } finally {
            globalThis.WebSocket = Socket;
        }
    })()""")
    assert attempts == 1


def test_failed_sequence_releases_held_input(lab):
    tab = lab.open("novnc.html")
    inspect(lab, tab_id=tab)
    lab.call("browser_mouse_down", x=200, y=200)
    lab.log(tab)
    # a bad event mid-sequence makes Chrome reject it; held input must be freed
    bad = {"tabId": tab, "events": [
        {"method": "Input.dispatchKeyEvent", "params": {"type": "rawKeyDown", "key": "Shift",
                                                       "code": "ShiftLeft", "modifiers": 8,
                                                       "windowsVirtualKeyCode": 16}},
        {"method": "Input.dispatchMouseEvent", "params": {"type": "bogus", "x": 1, "y": 1}}],
        "releaseOnError": [
            {"method": "Input.dispatchMouseEvent", "params": {"type": "mouseReleased", "x": 200,
                                                             "y": 200, "button": "left", "buttons": 0,
                                                             "clickCount": 1}},
            {"method": "Input.dispatchKeyEvent", "params": {"type": "keyUp", "key": "Shift",
                                                           "code": "ShiftLeft", "modifiers": 0,
                                                           "windowsVirtualKeyCode": 16}}]}
    with pytest.raises(RuntimeError, match="released"):
        lab.run(lab.bridge.send_command("input.sequence", bad))
    log = lab.log(tab)
    assert [e["type"] for e in log if e["type"] != "mousemove"] == ["keydown", "mouseup", "keyup"]
    # and only Input.* methods are accepted
    with pytest.raises(RuntimeError, match="only dispatches Input"):
        lab.run(lab.bridge.send_command("input.sequence", {
            "tabId": tab, "events": [{"method": "Runtime.evaluate", "params": {"expression": "1"}}]}))
    lab.call("browser_input_release", tab_id=tab)
    lab.call("browser_tab_close", tab_id=tab)


def _ring_visible(lab, tab):
    return lab.eval("getComputedStyle(document.getElementById('ring')).display", tab) == "block"


@pytest.mark.parametrize("page", ["dnd_pointer.html", "dnd_html5.html"])
def test_step_by_step_drag_sees_mid_drag_targets_and_drops_on_them(lab, page):
    """The blue circle only exists while the item is held over the building:
    press, move in, LOOK (it's there), move onto it, release on it."""
    tab = lab.open(page)
    inspect(lab, tab_id=tab)
    vp = dict(coord_space="viewport", tab_id=tab)
    assert not _ring_visible(lab, tab)
    lab.call("browser_mouse_down_xy", x=140, y=140, **vp)
    moved = lab.call("browser_mouse_move_xy", x=600, y=350, **vp)
    if page == "dnd_html5.html":
        assert moved.get("html5_drag") == "started", moved
    time.sleep(0.2)
    assert _ring_visible(lab, tab), "drop target should appear mid-drag"
    meta = inspect(lab, tab_id=tab)                  # looking must not end the drag
    assert meta.get("url")
    assert _ring_visible(lab, tab)
    lab.call("browser_mouse_move_xy", x=740, y=440, **vp)
    res = lab.call("browser_mouse_up_xy", verify=False, **vp)
    assert res.get("released") == "left", res
    if page == "dnd_html5.html":
        assert res.get("html5_drag") == "dropped", res
    time.sleep(0.2)
    drops = [e for e in lab.eval("window.__log", tab) if e["type"] == "drop"]
    assert len(drops) == 1, lab.eval("window.__log", tab)
    assert drops[0]["onRing"] and near((drops[0]["x"], drops[0]["y"]), (740, 440))
    if page == "dnd_html5.html":
        assert drops[0]["data"] == "router"
    assert not _ring_visible(lab, tab)
    lab.call("browser_tab_close", tab_id=tab)


def test_html5_drag_is_cancelled_not_dropped_by_input_release(lab):
    tab = lab.open("dnd_html5.html")
    inspect(lab, tab_id=tab)
    vp = dict(coord_space="viewport", tab_id=tab)
    lab.call("browser_mouse_down_xy", x=140, y=140, **vp)
    lab.call("browser_mouse_move_xy", x=600, y=350, **vp)
    assert _ring_visible(lab, tab)
    lab.call("browser_input_release", tab_id=tab)
    time.sleep(0.2)
    log = lab.eval("window.__log", tab)
    assert not [e for e in log if e["type"] == "drop"], log
    # and plain clicks work again afterwards (interception switched off)
    lab.call("browser_click_xy", x=140, y=140, **vp)
    lab.call("browser_tab_close", tab_id=tab)


def test_personal_browser_takeover_waits_for_delayed_input_to_stop(lab):
    if lab.ext_dir.name != "extension" or lab.ext_dir.parent.name != "computer-use":
        pytest.skip("Personal computer control belongs to the bundled desktop bridge")
    tab = lab.open("form.html")
    try:
        lab.call("browser_click", selector="#name", tab_id=tab)
        key = {"key": "x", "code": "KeyX", "windowsVirtualKeyCode": 88, "nativeVirtualKeyCode": 88}
        events = [
            {"method": "Input.dispatchKeyEvent", "params": dict(key, type="keyDown", text="x")},
            {"method": "Input.dispatchKeyEvent", "params": dict(key, type="keyUp"), "delayMs": 2000},
            {"method": "Input.insertText", "params": {"text": "must-not-arrive"}},
        ]
        pending = asyncio.run_coroutine_threadsafe(lab.bridge.send_command(
            "input.sequence", {"tabId": tab, "events": events, "releaseOnError": []}, timeout=10), lab.loop)
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline and lab.eval("document.querySelector('#name').value", tab) != "x":
            time.sleep(.025)
        assert lab.eval("document.querySelector('#name').value", tab) == "x"
        started = time.monotonic()
        held = lab.run(lab.bridge.send_command("control.user", {"held": True}, timeout=5))
        assert held["quiescent"] is True
        assert time.monotonic() - started < 1.8
        with pytest.raises(RuntimeError, match="canceled"):
            pending.result(timeout=5)
        time.sleep(.1)
        assert lab.eval("document.querySelector('#name').value", tab) == "x"
        lab.run(lab.bridge.send_command("control.user", {"held": False}))
        lab.call("browser_type", text="resumed", selector="#name", tab_id=tab)
        assert lab.eval("document.querySelector('#name').value", tab) == "resumed"
    finally:
        lab.run(lab.bridge.send_command("control.user", {"held": False}))
        lab.call("browser_tab_close", tab_id=tab)


def test_personal_browser_quiescence_releases_completed_command_input(lab):
    if lab.ext_dir.parent.name != "computer-use":
        pytest.skip("Personal computer quiescence belongs to the bundled desktop bridge")
    tab = lab.open("novnc.html")
    try:
        inspect(lab, tab_id=tab)
        lab.log(tab)
        lab.call("browser_mouse_down", x=300, y=300, tab_id=tab)
        quiet = lab.run(lab.bridge.quiesce())
        assert quiet["quiescent"] is True
        events = lab.log(tab)
        assert [event["type"] for event in events if event["type"] in {"mousedown", "mouseup"}] == ["mousedown", "mouseup"]
    finally:
        lab.call("browser_tab_close", tab_id=tab)


def test_personal_browser_actual_download_and_upload_snapshots(lab, monkeypatch):
    if lab.ext_dir.parent.name != "computer-use":
        pytest.skip("Personal transfers belong to the bundled desktop bridge")
    from mcp.server.fastmcp import FastMCP
    from computer_use_mcp import managed_browser, tools_browser
    monkeypatch.setattr(managed_browser, "enabled", lambda: True)
    original_mcp = lab.mcp
    lab.mcp = FastMCP("personal-transfer-browser-fixture")
    tools_browser.register(lab.mcp)
    downloads = lab.tmp / "authorized-transfers"
    downloads.mkdir()
    monkeypatch.setenv("JARVIS_DESKTOP_DOWNLOADS_DIR", str(downloads))
    monkeypatch.delenv("JARVIS_DESKTOP_SCRATCH_DIR", raising=False)
    monkeypatch.delenv("JARVIS_DESKTOP_WORKSPACE_ROOTS", raising=False)
    tab = lab.open("form.html")
    try:
        transfer = lab.call("browser_download", url=f"{lab.origin_a}/form.html", filename="browser-transfer-fixture.html")
        assert isinstance(transfer.get("id"), int), transfer
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            actual = lab.call("browser_downloads", download_id=transfer["id"])[0]
            if actual["state"] != "in_progress":
                break
            time.sleep(.05)
        assert actual["state"] == "complete", actual
        assert "<title>form</title>" in __import__("pathlib").Path(actual["filename"]).read_text()
        source = downloads / "safe-report.txt"
        source.write_text("IMMUTABLE_AUTHORIZED_UPLOAD")
        lab.eval("document.body.insertAdjacentHTML('beforeend','<input id=upload type=file>')", tab)
        uploaded = lab.call("browser_upload", paths=[str(source)], selector="#upload", tab_id=tab)
        if sys.platform != "linux":
            # Paired Windows clients view Linux Core desktops; Windows itself
            # cannot provide the Linux descriptor-bound file gateway. Keep
            # actual download coverage above and prove uploads fail closed.
            assert "isolated Linux desktop file gateway" in uploaded.get("error", ""), uploaded
            assert lab.eval("document.querySelector('#upload').files.length", tab) == 0
            return
        assert uploaded.get("selected") == 1, uploaded
        source.write_text("CHANGED_AFTER_SELECTION")
        assert lab.eval("document.querySelector('#upload').files[0].name", tab) == "safe-report.txt"
        assert lab.eval("document.querySelector('#upload').files[0].text()", tab) == "IMMUTABLE_AUTHORIZED_UPLOAD"
    finally:
        lab.call("browser_tab_close", tab_id=tab)
        lab.mcp = original_mcp


def test_personal_browser_binds_sensitive_controls_without_exposing_values(lab):
    if lab.ext_dir.parent.name != "computer-use":
        pytest.skip("Personal target attestation belongs to the bundled desktop bridge")
    tab = lab.open("form.html")
    try:
        lab.eval("""document.body.insertAdjacentHTML('beforeend',
          '<form method=post action="https://fixture.test/send?token=hidden" onsubmit="event.preventDefault()">'
          + '<input type=password value=NEVER_RETURN_THIS><button id=send>Send message</button></form>');
          window.sent=0; document.querySelector('#send').onclick=()=>window.sent++;
          document.querySelector('#send').scrollIntoView({block:'center'});""", tab)
        request = {"tabId": tab, "tool": "browser_click", "arguments": {"selector": "#send"}}
        context = lab.run(lab.bridge.send_command("page.context", request))
        target = context["target"]
        assert target["tag"] == "button" and target["label"] == "Send message"
        assert target["form_method"] == "POST" and target["submit_control"] is True
        assert "NEVER_RETURN_THIS" not in json.dumps(context)
        assert target["form_action"] == "https://fixture.test/send"
        # Attaching Chrome's debugger can resize the viewport. A synthetic
        # compositor rectangle is valid only while those dimensions stay put.
        for _ in range(3):
            geometry = lab.eval("""(()=>{const r=document.querySelector('#send').getBoundingClientRect();
              return {x:r.x+r.width/2,y:r.y+r.height/2,w:innerWidth,h:innerHeight,dpr:devicePixelRatio}})()""", tab)
            scale = geometry["dpr"]
            assert 0 < geometry["x"] < geometry["w"] and 0 < geometry["y"] < geometry["h"], geometry
            native_context = lab.run(lab.bridge.send_command("page.context", {
                "tabId": tab, "tool": "mouse_click", "arguments": {},
                "point": {"x": geometry["x"] * scale, "y": 146 + geometry["y"] * scale, "desktop": True},
                "native_window": {"client_rect": {"x": 0, "y": 0, "w": geometry["w"] * scale,
                                                  "h": geometry["h"] * scale + 146}, "output_scale": 1},
            }))
            viewport = lab.eval("({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})", tab)
            if viewport == {key: geometry[key] for key in ("w", "h", "dpr")}:
                break
        else:
            pytest.fail(f"Fixture viewport kept resizing: {geometry}, {viewport}")
        assert native_context["target"]["target_id"] == target["target_id"], (geometry, native_context)
        assert native_context["target"]["label"] == "Send message"
        assert native_context["target"]["submit_control"] is True
        origin = lab.origin_a
        bound = {"tabId": tab, "selector": "#send", "expectedTabId": tab,
                 "expectedOrigin": origin, "expectedTargetFingerprint": context["target_fingerprint"]}
        lab.eval("document.querySelector('#send').replaceWith(document.querySelector('#send').cloneNode(true))", tab)
        with pytest.raises(RuntimeError, match="target control changed"):
            lab.run(lab.bridge.send_command("page.click", bound))
        assert lab.eval("window.sent", tab) == 0
    finally:
        lab.call("browser_tab_close", tab_id=tab)


def test_browser_window_listing_and_creation_use_actual_window_ids(lab):
    assert lab.call("browser_status")["hello"]["pageTools"] == 1
    existing = {window["id"] for window in lab.call("browser_windows")}
    window = lab.call("browser_window_new", url=f"{lab.origin_a}/form.html")
    assert window["id"] not in existing
    tab = window["tab_id"]
    try:
        observed = next(item for item in lab.call("browser_windows") if item["id"] == window["id"])
        assert observed["tab_ids"] == [tab]
        assert next(item for item in lab.call("browser_tabs") if item["id"] == tab)["windowId"] == window["id"]
        assert observed["bounds"]["width"] > 0
    finally:
        lab.call("browser_tab_close", tab_id=tab)
    assert window["id"] not in {item["id"] for item in lab.call("browser_windows")}


def test_browser_wait_accessibility_history_and_reload(lab):
    tab = lab.open("form.html", lab.origin_b)
    try:
        lab.call("browser_navigate", url=f"{lab.origin_a}/form.html", tab_id=tab)
        lab.eval("""document.querySelector('#go').setAttribute('aria-label', 'Run verification');
          document.body.insertAdjacentHTML('beforeend', '<input id=secret type=password value=NOT_IN_AX>');
          setTimeout(() => document.body.insertAdjacentHTML('beforeend','<button id=ready>Ready now</button>'), 250);""", tab)
        ready = lab.call("browser_wait", state="visible", selector="#ready", timeout_ms=3000, tab_id=tab)
        assert ready["matched"] and not ready["timed_out"]
        timeout = lab.call("browser_wait", state="hidden", selector="#ready", timeout_ms=50, tab_id=tab)
        assert timeout["timed_out"] and not timeout["matched"]
        assert lab.call("browser_wait", tab_id=tab)["ready_state"] == "complete"
        snapshot = lab.call("browser_accessibility_snapshot", tab_id=tab)
        assert any(node["role"] == "button" and node["name"] == "Run verification" for node in snapshot["nodes"])
        assert "NOT_IN_AX" not in json.dumps(snapshot)
        failed = lab.call("browser_eval", js="window.applied = (window.applied || 0) + 1; throw Error('one-shot');", tab_id=tab)
        assert "one-shot" in failed["error"] and lab.eval("window.applied", tab) == 1
        assert lab.call("browser_history", tab_id=tab)["can_back"]
        params = {"tabId": tab, "expectedTabId": tab, "expectedOrigin": lab.origin_a, "limit": 30}
        history = lab.run(lab.bridge.send_command("nav.history", params))
        assert history["entries"][0]["url"] == f"{lab.origin_a}/form.html"
        assert not history["can_back"] and lab.origin_b not in json.dumps(history)
        with pytest.raises(RuntimeError, match="different origin"):
            lab.run(lab.bridge.send_command("nav.goto", {**params, "url": "back"}))
        assert lab.call("browser_reload", bypass_cache=True, tab_id=tab)["status"] == "complete"
        assert lab.call("browser_wait", state="hidden", selector="#ready", timeout_ms=1000, tab_id=tab)["matched"]
        lab.call("browser_navigate", url=f"{lab.origin_a}/form.html?step=2", tab_id=tab)
        back = lab.run(lab.bridge.send_command("nav.goto", {**params, "url": "back"}))
        assert back["url"] == f"{lab.origin_a}/form.html"
    finally:
        lab.call("browser_tab_close", tab_id=tab)


def test_browser_dialog_respond_checks_observed_dialog_id(lab):
    tab = lab.open("form.html")
    try:
        assert lab.call("browser_dialog_status", tab_id=tab)["dialog"] is None
        lab.eval("setTimeout(() => { window.answer = prompt('Choose response'); }, 200)", tab)
        until = time.monotonic() + 5
        dialog = None
        while dialog is None and time.monotonic() < until:
            dialog = lab.call("browser_dialog_status", tab_id=tab)["dialog"]
            if dialog is None:
                time.sleep(0.05)
        assert dialog and dialog["type"] == "prompt" and dialog["message"] == "Choose response"
        stale = lab.call("browser_dialog_respond", tab_id=tab, accept=False,
                         dialog_id="deadbeef-0000-0000-0000-000000000000")
        assert "closed or changed" in stale["error"]
        if lab.ext_dir.parent.name == "computer-use":
            context = lab.run(lab.bridge.send_command("page.context", {"tabId": tab, "tool": "browser_dialog_respond",
                                                                     "arguments": {"dialog_id": dialog["id"]}}))
            assert context["target"]["target_id"] == dialog["id"]
            response = lab.run(lab.bridge.send_command("dialogs.respond", {"tabId": tab, "dialogId": dialog["id"],
                "accept": True, "promptText": "Accepted value", "expectedTabId": tab, "expectedOrigin": lab.origin_a,
                "expectedTargetFingerprint": context["target_fingerprint"]}))
        else:
            response = lab.call("browser_dialog_respond", tab_id=tab, accept=True,
                                dialog_id=dialog["id"], prompt_text="Accepted value")
        assert response["accepted"] and response["dialog_id"] == dialog["id"]
        assert lab.eval("window.answer", tab) == "Accepted value"
        assert lab.call("browser_dialog_status", tab_id=tab)["dialog"] is None
    finally:
        lab.call("browser_tab_close", tab_id=tab)


def test_browser_tool_discovery_and_results_over_mcp(lab):
    from mcp.shared.memory import create_connected_server_and_client_session

    tab = lab.open("form.html")
    try:
        async def inspect():
            async with create_connected_server_and_client_session(lab.mcp) as client:
                catalog = await client.list_tools()
                schemas = {tool.name: tool.inputSchema for tool in catalog.tools}
                assert {"browser_windows", "browser_window_new", "browser_reload", "browser_history", "browser_wait",
                        "browser_accessibility_snapshot", "browser_dialog_status", "browser_dialog_respond"} <= schemas.keys()
                assert set(schemas["browser_dialog_respond"]["required"]) == {"accept", "dialog_id"}
                result = await client.call_tool("browser_wait", {"tab_id": tab, "state": "visible", "selector": "#name"})
                assert not result.isError
                return json.loads(result.content[0].text)

        assert lab.run(inspect()) == {"tabId": tab, "matched": True, "ready_state": "complete", "timed_out": False}
    finally:
        lab.call("browser_tab_close", tab_id=tab)


def test_browser_page_http_uses_the_live_extension(lab, monkeypatch):
    from computer_use_mcp import policy

    # This lab isolates the real extension and bridge from the daemon. HTTP auth
    # and the actual policy gate are tested separately in test_browser_http.py.
    monkeypatch.setattr(policy, "authorize_tool_call", lambda *_, **__: None)
    tab_id = lab.open("form.html")
    base = f"http://127.0.0.1:{lab.ws_port}/browser"

    def post(action, params=None, *, expected_status=200):
        request = urllib.request.Request(f"{base}/{action}", json.dumps(params or {}).encode(),
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                assert response.status == expected_status
                return json.load(response)
        except urllib.error.HTTPError as exc:
            if exc.code != expected_status:
                pytest.fail(f"{action}: {exc.code} {exc.read().decode()}")
            return json.load(exc)

    assert post("status")["title"] == "form"
    assert post("navigate", {"url": lab.origin_a + "/novnc.html"})["can_back"]
    assert post("back")["title"] == "form"
    assert post("forward")["url"].endswith("/novnc.html")
    assert post("back")["title"] == "form"
    assert post("reload")["title"] == "form"
    lab.eval("document.body.insertAdjacentHTML('beforeend', '<input type=password value=HiddenBrowserValue>')", tab_id)
    nodes = post("snapshot")["nodes"]
    assert "HiddenBrowserValue" not in json.dumps(nodes)
    go = next(node for node in nodes if node["name"] == "Go")
    other_tab = lab.open("form.html")
    other_go = next(node for node in post("snapshot")["nodes"] if node["name"] == "Go")
    assert other_go["ref"] != go["ref"]
    assert "stale" in post("click", {"ref": go["ref"]}, expected_status=502)["detail"]
    assert post("status")["title"] == "form"
    lab.call("browser_tab_close", tab_id=other_tab)
    assert post("click", {"ref": go["ref"]})["title"] == "clicked:"
    assert base64.b64decode(post("screenshot")["image_b64"]).startswith(b"\x89PNG\r\n\x1a\n")
    lab.call("browser_tab_close", tab_id=tab_id)
