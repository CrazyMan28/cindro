"""Verify paired Chrome profile authorization with the actual unpacked extension."""
import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
from urllib.parse import quote
from urllib.request import Request, urlopen

import pytest
from websockets.asyncio.client import connect

if sys.platform == "win32":
    import server_windows  # noqa: F401

from chrome_device_provider import (ACCESS_LEVELS, ENVIRONMENT, PERSONAL_BROWSER_NAME, _FULL_CDP, _READ_ACTIONS, ChromeChannel,
                                    WindowsChrome, access_level, extension_version, origin, stage_extension)
from computer_use_mcp.browser_bridge import bridge
from computer_use_mcp.device_provider import OperationUncertain

_REPO = Path(__file__).resolve().parents[3]
_CHROMIUM = os.environ.get("CINDRO_TEST_CHROMIUM") or shutil.which("chromium")


def test_browser_channel_pins_one_profile(tmp_path):
    first = "9cf17bb2-35a0-4c07-9feb-37a05278f35b"
    second = "9cf17bb2-35a0-4c07-9feb-37a05278f35c"
    broker = ChromeChannel(tmp_path)
    assert broker.accepts_token(broker.token)
    assert not broker.accepts_token("untrusted")
    assert broker.accepts_hello({"profileId": first, "pairedSecurity": 1})
    instance = broker.instance
    assert not broker.accepts_hello({"profileId": second, "pairedSecurity": 1})
    assert broker.accepts_hello({"profileId": first, "pairedSecurity": 1}) and broker.instance != instance
    assert not ChromeChannel(tmp_path).accepts_hello({"profileId": second, "pairedSecurity": 1})
    assert origin("https://example.test:443/home") == "https://example.test"
    for unsafe in ("https://example.test@other.test", "chrome://settings", "https://example.test\\@other.test"):
        with pytest.raises(ValueError):
            origin(unsafe)


def test_browser_channel_reports_structured_rejections(tmp_path):
    first = "9cf17bb2-35a0-4c07-9feb-37a05278f35b"
    second = "9cf17bb2-35a0-4c07-9feb-37a05278f35c"
    broker = ChromeChannel(tmp_path, version="1.2.3.4")
    assert not broker.accepts_hello({"profileId": first, "pairedSecurity": 1, "extVersion": "0.3.4"})
    assert broker.rejection == "version_mismatch"
    assert not (tmp_path / "chrome-profile.json").exists()  # stale code never pins a profile
    assert broker.accepts_hello({"profileId": first, "pairedSecurity": 1, "extVersion": "1.2.3.4"})
    assert broker.rejection == "" and broker.profile_pinned()
    assert not broker.accepts_hello({"profileId": second, "pairedSecurity": 1, "extVersion": "1.2.3.4"})
    assert broker.rejection == "profile_mismatch"
    assert not broker.accepts_hello({"profileId": "not-a-profile", "pairedSecurity": 1})
    assert broker.rejection == "invalid_hello"
    # Reset (chrome_reset_profile / forget) removes the pin: the next profile enrolls.
    (tmp_path / "chrome-profile.json").unlink()
    assert broker.accepts_hello({"profileId": second, "pairedSecurity": 1, "extVersion": "1.2.3.4"})


def test_staged_extension_identity_and_content_version(tmp_path):
    source = tmp_path / "source"
    shutil.copytree(_REPO / "computer-use" / "extension", source)
    first = tmp_path / "first"
    first.mkdir()
    version = stage_extension(source, first)
    manifest = json.loads((first / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "Cindro \u2014 Personal Browser" == PERSONAL_BROWSER_NAME
    assert manifest["version"] == version == extension_version(source)
    parts = version.split(".")
    assert len(parts) == 4 and all(0 <= int(part) <= 65535 and str(int(part)) == part for part in parts)
    sw = (first / "sw.js").read_text(encoding="utf-8")
    assert f'const PERSONAL_BROWSER_NAME = "{PERSONAL_BROWSER_NAME}"' in sw
    assert 'const AI_BROWSER_NAME = "Cindro \u2014 AI Browser"' in sw
    with (source / "paired.js").open("a", encoding="utf-8") as stream:
        stream.write("\n// upgraded\n")
    assert extension_version(source) != version
    # The extension's own full-access CDP allowlist matches the provider's catalog.
    block = re.search(r"const PAIRED_FULL_CDP = new Set\(\[(.*?)\]\);", sw, re.S).group(1)
    assert set(re.findall(r'"([A-Za-z]+\.[A-Za-z]+)"', block)) == _FULL_CDP


def test_bridge_closes_rejected_hello_with_reason(tmp_path, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    channel = ChromeChannel(tmp_path, version="1.2.3.4")
    monkeypatch.setattr(bridge, "paired_channel", channel)
    app = FastAPI()
    app.websocket("/ws/extension")(bridge.handle)
    client = TestClient(app)
    offer = {"subprotocols": ["cindro-browser-v1", "token." + channel.token],
             "headers": {"origin": channel.extension_origin()}}
    (tmp_path / "chrome-profile.json").write_text(json.dumps("9cf17bb2-35a0-4c07-9feb-37a05278f35b"))
    for hello, code, reason in (
        ({"extVersion": "0.3.4", "profileId": "9cf17bb2-35a0-4c07-9feb-37a05278f35b"}, 4426, "version_mismatch"),
        ({"extVersion": "1.2.3.4", "profileId": "9cf17bb2-35a0-4c07-9feb-37a05278f35c"}, 4401, "profile_mismatch"),
    ):
        with client.websocket_connect("/ws/extension", **offer) as socket:
            socket.send_text(json.dumps({"event": "hello", "params": hello | {"pairedSecurity": 1}}))
            with pytest.raises(WebSocketDisconnect) as closed:
                socket.receive_text()
        assert (closed.value.code, closed.value.reason) == (code, reason)
    assert not bridge.connected


@pytest.mark.parametrize("access", ["sites", "full", "read"])
def test_access_level_shapes_the_catalog(tmp_path, monkeypatch, access):
    monkeypatch.setattr(bridge, "_ready", asyncio.Event())
    bridge._ready.set()
    provider = WindowsChrome(tmp_path, _REPO / "computer-use" / "extension", lambda: (True, 3),
                             lambda: ["https://example.test"], desktop=FixtureDesktop(),
                             uploads=lambda: (tmp_path,), downloads=lambda: True, access=lambda: access)
    report = asyncio.run(provider.report(start_bridge=False))
    assert report["access"] == access
    tools = {tool["name"]: tool for tool in report["tools"]}
    available = {name for name, tool in tools.items() if tool["available"]}
    click, typing = tools["browser_click"]["inputSchema"], tools["browser_type"]["inputSchema"]
    cdp, script = tools["browser_cdp"]["inputSchema"], tools["browser_eval"]["inputSchema"]
    bind = tools["browser_bind_tab"]["inputSchema"]
    if access == "full":
        assert "trusted" in click["properties"] and "submit" in typing["properties"]
        assert script["properties"]["js"]["maxLength"] == 20000
        assert {"Runtime.evaluate", "Network.getResponseBody", "Network.enable"} <= set(cdp["properties"]["method"]["enum"])
        assert "params_json" in cdp["properties"]
    else:
        assert "trusted" not in click["properties"] and "submit" not in typing["properties"]
        assert script["properties"]["js"]["maxLength"] == 600
        assert cdp["properties"]["method"]["enum"] == ["Page.getFrameTree", "Page.getLayoutMetrics"]
        assert "params_json" not in cdp["properties"]
    if access == "read":
        assert available == _READ_ACTIONS & set(tools)
        assert not {"browser_click", "browser_type", "browser_eval", "browser_cdp", "browser_upload",
                    "browser_download", "browser_click_xy"} & available
        assert set(bind["properties"]) == {"tab_id"}
    else:
        assert available == set(tools)
        assert "tool" in bind["properties"]
    assert all(tool["constraints"][1] == WindowsChrome._CONSTRAINTS[access] for tool in tools.values())
    assert provider._allowed("https://example.test/page")
    assert provider._allowed("https://elsewhere.test/") is (access != "sites")
    for unsafe in ("chrome://settings", "file:///C:/Windows", "https://user@elsewhere.test/",
                   provider.channel.extension_origin() + "/paired.html"):
        assert not provider._allowed(unsafe)


def test_access_level_defaults_to_listed_sites():
    assert access_level(None) == access_level("admin") == "sites"
    assert ACCESS_LEVELS == ("sites", "full", "read")


class FixtureDesktop:
    def available(self):
        return True

    def watch(self, lease, approved, valid):
        lease.ready.set()
        approved.set_result(True)
        while valid():
            lease.revoked.wait(0.02)


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/download":
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.end_headers()
            self.wfile.write(b"verified download")
            return
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", f"http://localhost:{self.server.server_port}/outside")
            self.end_headers()
            return
        if self.path == "/outside":
            self.server.outside_hits += 1
        body = (b'<!DOCTYPE html><title>Paired fixture</title><button id="action" style="width:160px;height:40px" '
                b'onclick="this.textContent = \'Verified result\'">Test action</button>'
                + f'<form action="http://localhost:{self.server.server_port}/external">'
                  '<button id="external">Outside origin</button></form>'.encode()
                + b'<form action="/upload"><input name="document" id="upload" type="file"></form>'
                  b'<script>document.getElementById("upload").onchange = e => '
                  b'fetch("/upload", {method:"POST",body:new FormData(e.target.form)});</script>')
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        self.server.uploaded = self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *_):
        pass


@pytest.mark.skipif(not _CHROMIUM, reason="Chrome for Testing required")
def test_paired_browser_rejects_old_document_on_real_chrome(tmp_path, monkeypatch):
    import backend_windows

    monkeypatch.setattr(bridge, "paired_channel", None)
    monkeypatch.setattr(backend_windows, "release_all", lambda: {"pending": 0})
    http = ThreadingHTTPServer(("127.0.0.1", 0), Page)
    http.outside_hits = 0
    http.uploaded = b""
    thread = threading.Thread(target=http.serve_forever, daemon=True)
    thread.start()
    allowed = f"http://127.0.0.1:{http.server_port}"
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    attachment = workspace / "attachment.txt"
    attachment.write_bytes(b"approved browser transfer fixture")

    def signed(tool, args=None):
        return {"connection_generation": "generation", "bot_id": "browser-lab", "session_id": "session", "task": "task",
                "operation_expires": int(time.time() * 1000) + 20000,
                "args": {"tool": tool, "arguments": args or {}, "environment": ENVIRONMENT, "local_permission_revision": 1,
                         "approved_directories": [str(workspace)]}}

    async def select_profile(profile, page):
        for _ in range(50):
            try:
                port = (profile / "DevToolsActivePort").read_text().splitlines()[0]
                with urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1) as response:
                    targets = json.load(response)
                target = next((row for row in targets if row.get("url") == page), None)
                if target is None:
                    prepare = Request(f"http://127.0.0.1:{port}/json/new?{quote(page, safe='')}", method="PUT")
                    with urlopen(prepare, timeout=1) as response:
                        target = json.load(response)
                async with connect(target["webSocketDebuggerUrl"]) as debugger:
                    await debugger.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {
                        "expression": """(async () => {
                            document.querySelector("#pair")?.click();
                            await new Promise(resolve => setTimeout(resolve, 150));
                            return Boolean((await chrome.storage.local.get("profileId")).profileId);
                        })()""", "awaitPromise": True, "returnByValue": True}}))
                    result = json.loads(await debugger.recv())
                    if result.get("result", {}).get("result", {}).get("value") is True:
                        return
            except (OSError, IndexError, TimeoutError):
                pass
            await asyncio.sleep(0.1)
        raise RuntimeError("Chrome did not load the local profile selection page")

    async def run():
        provider = WindowsChrome(tmp_path, _REPO / "computer-use" / "extension", lambda: (True, 1),
                                 lambda: [allowed], desktop=FixtureDesktop(), uploads=lambda: (workspace,),
                                 downloads=lambda: True)
        process = None
        try:
            assert not any(tool["available"] for tool in (await provider.report())["tools"])
            profile = tmp_path / "profile"
            preferences = profile / "Default" / "Preferences"
            preferences.parent.mkdir(parents=True)
            download_root = tmp_path / "received"
            download_root.mkdir()
            preferences.write_text(json.dumps({"download": {"default_directory": str(download_root),
                                                               "prompt_for_download": False}}), encoding="utf-8")
            page = f"{provider.channel.extension_origin()}/paired.html"
            process = subprocess.Popen([_CHROMIUM, "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
                "--remote-debugging-port=0", f"--user-data-dir={profile}", f"--load-extension={provider.target}",
                f"--disable-extensions-except={provider.target}", allowed],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            await select_profile(profile, page)
            try:
                await asyncio.wait_for(bridge._ready.wait(), 35)
            except TimeoutError as failure:
                raise RuntimeError(
                    f"Chrome profile handshake did not complete (Chrome exit {process.poll()}, "
                    f"listener started {provider.server.started}, profile pinned "
                    f"{(tmp_path / 'chrome-profile.json').exists()})"
                ) from failure
            with pytest.raises(PermissionError):
                await provider.invoke(signed("browser_tabs"), None)
            await provider.invoke(signed("browser_lend_begin"), None)
            for _ in range(40):
                tabs = (await provider.invoke(signed("browser_tabs"), None))["tabs"]
                if tabs:
                    break
                await asyncio.sleep(0.1)
            assert tabs
            tab = tabs[0]["id"]
            scope = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab, "tool": "browser_click",
                                                                    "selector": "#action"}), None)
            await provider.invoke(signed("browser_click", {"scope": scope, "selector": "#action"}), None)
            document = {key: value for key, value in scope.items() if key != "target_fingerprint"}
            snapshot = await provider.invoke(signed("browser_snapshot", {"scope": document}), None)
            assert "Verified result" in str(snapshot)
            wrong_window = document | {"window_id": document["window_id"] + 1}
            with pytest.raises(OperationUncertain):
                await provider.invoke(signed("browser_snapshot", {"scope": wrong_window}), None)
            outside = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab, "tool": "browser_click",
                                                                     "selector": "#external"}), None)
            with pytest.raises(OperationUncertain):
                await provider.invoke(signed("browser_click", {"scope": outside, "selector": "#external"}), None)
            await provider.invoke(signed("browser_reload", {"scope": document}), None)
            with pytest.raises(OperationUncertain):
                await provider.invoke(signed("browser_snapshot", {"scope": document}), None)
            with pytest.raises(PermissionError):
                await provider.invoke(signed("browser_navigate", {"scope": document, "url": "https://other.test/"}), None)
            new_document = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab}), None)
            assert new_document["document_id"] != document["document_id"]
            with pytest.raises(PermissionError):
                await provider.invoke(signed("browser_cdp", {"scope": new_document, "method": "Network.getCookies"}), None)
            metrics = await provider.invoke(signed("browser_cdp", {"scope": new_document, "method": "Page.getLayoutMetrics"}), None)
            assert "cssVisualViewport" in metrics
            expression = await provider.invoke(signed("browser_eval", {"scope": new_document,
                "js": 'document.querySelectorAll("#action").length'}), None)
            assert expression["value"] == 1
            with pytest.raises(OperationUncertain):
                await provider.invoke(signed("browser_eval", {"scope": new_document, "js": "document.cookie"}), None)
            visual = await provider.invoke(signed("browser_visual_inspect", {"scope": new_document, "max_width": 320}), None)
            assert visual["mcp_image"]["mimeType"] == "image/png" and visual["capture"]["inspect_id"]
            await provider.invoke(signed("browser_click_xy", {"scope": new_document, "x": 20, "y": 20,
                                                               "coord_space": "viewport"}), None)
            visual_effect = await provider.invoke(signed("browser_snapshot", {"scope": new_document}), None)
            assert "Verified result" in str(visual_effect)
            upload_scope = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab, "tool": "browser_upload",
                                                                           "selector": "#upload"}), None)
            metadata = await provider.invoke(signed("browser_upload_file", {"path": str(attachment)}), None)
            false_metadata = metadata | {"sha256": "0" * 64}
            with pytest.raises(PermissionError):
                await provider.invoke(signed("browser_upload", {"scope": upload_scope, "files": [false_metadata],
                                                                "selector": "#upload"}), None)
            selected = await provider.invoke(signed("browser_upload", {"scope": upload_scope, "files": [metadata],
                                                                       "selector": "#upload"}), None)
            assert selected["selected"] == 1
            for _ in range(40):
                if http.uploaded:
                    break
                await asyncio.sleep(0.05)
            assert b'filename="attachment.txt"' in http.uploaded
            assert attachment.read_bytes() in http.uploaded
            with pytest.raises(OperationUncertain):
                await provider.invoke(signed("browser_download", {"scope": new_document, "url": allowed + "/redirect",
                                                                   "filename": "redirect.txt"}), None)
            assert http.outside_hits == 0
            download = await provider.invoke(signed("browser_download", {"scope": new_document, "url": allowed + "/download",
                                                                        "filename": "proof.txt"}), None)
            receipt = download["receipt"]
            for _ in range(40):
                state = await provider.invoke(signed("browser_downloads", {"receipt": receipt}), None)
                if state["state"] == "complete":
                    break
                await asyncio.sleep(0.05)
            assert state["state"] == "complete"
            assert (download_root / "Cindro" / "proof.txt").read_bytes() == b"verified download"
            with pytest.raises(PermissionError):
                await provider.invoke(signed("browser_downloads", {"receipt": "foreign"}), None)
            assert (await provider.invoke(signed("browser_lend_end"), None))["state"] == "released"
            with pytest.raises(PermissionError):
                await provider.invoke(signed("browser_snapshot", {"scope": new_document}), None)
        finally:
            await provider.close()
            if process is not None:
                process.terminate()
                await asyncio.to_thread(process.wait, 8)
            if provider.authority.monitor is not None:
                await asyncio.to_thread(provider.authority.monitor.join, 2)

    try:
        asyncio.run(run())
    finally:
        http.shutdown()
        http.server_close()
        thread.join(2)


async def _select_profile(profile, page):
    for _ in range(80):
        try:
            port = (profile / "DevToolsActivePort").read_text().splitlines()[0]
            with urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1) as response:
                targets = json.load(response)
            target = next((row for row in targets if row.get("url") == page), None)
            if target is None:
                prepare = Request(f"http://127.0.0.1:{port}/json/new?{quote(page, safe='')}", method="PUT")
                with urlopen(prepare, timeout=1) as response:
                    target = json.load(response)
            async with connect(target["webSocketDebuggerUrl"]) as debugger:
                await debugger.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {
                    "expression": """(async () => {
                        document.querySelector("#pair")?.click();
                        await new Promise(resolve => setTimeout(resolve, 150));
                        return Boolean((await chrome.storage.local.get("profileId")).profileId);
                    })()""", "awaitPromise": True, "returnByValue": True}}))
                result = json.loads(await debugger.recv())
                if result.get("result", {}).get("result", {}).get("value") is True:
                    return
        except (OSError, IndexError, TimeoutError, KeyError):
            pass
        await asyncio.sleep(0.1)
    raise RuntimeError("Chrome did not load the local profile selection page")


def _paired_run(tmp_path, monkeypatch, access, body, source=None):
    """Launch Chrome for Testing with the staged extension and run body(provider, signed, urls)."""
    import backend_windows

    monkeypatch.setattr(bridge, "paired_channel", None)
    monkeypatch.setattr(backend_windows, "release_all", lambda: {"pending": 0})
    http = ThreadingHTTPServer(("127.0.0.1", 0), Page)
    http.outside_hits = 0
    http.uploaded = b""
    thread = threading.Thread(target=http.serve_forever, daemon=True)
    thread.start()
    allowed = f"http://127.0.0.1:{http.server_port}"
    other = f"http://localhost:{http.server_port}"

    def signed(tool, args=None):
        return {"connection_generation": "generation", "bot_id": "browser-lab", "session_id": "session", "task": "task",
                "operation_expires": int(time.time() * 1000) + 20000,
                "args": {"tool": tool, "arguments": args or {}, "environment": ENVIRONMENT, "local_permission_revision": 1,
                         "approved_directories": []}}

    async def run():
        provider = WindowsChrome(tmp_path, source or _REPO / "computer-use" / "extension", lambda: (True, 1),
                                 lambda: [allowed], desktop=FixtureDesktop(), access=lambda: access)
        process = None
        try:
            await provider.report()
            profile = tmp_path / "profile"
            process = subprocess.Popen([_CHROMIUM, "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
                "--remote-debugging-port=0", f"--user-data-dir={profile}", f"--load-extension={provider.target}",
                f"--disable-extensions-except={provider.target}", allowed],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            await _select_profile(profile, f"{provider.channel.extension_origin()}/paired.html")
            await asyncio.wait_for(bridge._ready.wait(), 35)
            await body(provider, signed, (allowed, other))
        finally:
            await provider.close()
            if process is not None:
                process.terminate()
                await asyncio.to_thread(process.wait, 8)
            if provider.authority.monitor is not None:
                await asyncio.to_thread(provider.authority.monitor.join, 2)

    try:
        asyncio.run(run())
    finally:
        http.shutdown()
        http.server_close()
        thread.join(2)


async def _first_tab(provider, signed):
    for _ in range(40):
        tabs = (await provider.invoke(signed("browser_tabs"), None))["tabs"]
        if tabs:
            return tabs[0]["id"]
        await asyncio.sleep(0.1)
    raise AssertionError("Chrome reported no lendable tab")


@pytest.mark.skipif(not _CHROMIUM, reason="Chrome for Testing required")
def test_full_access_drives_any_origin_on_real_chrome(tmp_path, monkeypatch):
    async def body(provider, signed, urls):
        allowed, other = urls
        assert bridge.hello["browserIdentity"] == "personal_chrome"
        await provider.invoke(signed("browser_lend_begin"), None)
        status = await provider.invoke(signed("browser_status"), None)
        assert status["browser_identity"] == "personal_chrome" and status["access"] == "full"
        tab = await _first_tab(provider, signed)
        document = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab}), None)
        moved = await provider.invoke(signed("browser_navigate", {"scope": document, "url": other + "/"}), None)
        assert moved["url"].startswith(other)  # no per-origin list and no navigation fence
        document = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab}), None)
        assert document["origin"] == other
        title = await provider.invoke(signed("browser_eval", {"scope": document, "js": 'document.title + "!"'}), None)
        assert title["value"] == "Paired fixture!"
        evaluated = await provider.invoke(signed("browser_cdp", {"scope": document, "method": "Runtime.evaluate",
            "params_json": json.dumps({"expression": "6 * 7", "returnByValue": True})}), None)
        assert evaluated["result"]["value"] == 42
        target = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab, "tool": "browser_click",
                                                                 "selector": "#action"}), None)
        clicked = await provider.invoke(signed("browser_click", {"scope": target, "selector": "#action",
                                                                 "trusted": True}), None)
        assert clicked["trusted"] is True
        snapshot = await provider.invoke(signed("browser_snapshot", {"scope": document}), None)
        assert "Verified result" in str(snapshot)
        with pytest.raises(PermissionError):
            await provider.invoke(signed("browser_navigate", {"scope": document, "url": "chrome://settings"}), None)
        assert (await provider.invoke(signed("browser_lend_end"), None))["state"] == "released"

    _paired_run(tmp_path, monkeypatch, "full", body)


@pytest.mark.skipif(not _CHROMIUM, reason="Chrome for Testing required")
def test_read_access_observes_without_input_on_real_chrome(tmp_path, monkeypatch):
    async def body(provider, signed, urls):
        allowed, other = urls
        await provider.invoke(signed("browser_lend_begin"), None)
        tab = await _first_tab(provider, signed)
        document = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab}), None)
        moved = await provider.invoke(signed("browser_navigate", {"scope": document, "url": other + "/"}), None)
        assert moved["url"].startswith(other)
        document = await provider.invoke(signed("browser_bind_tab", {"tab_id": tab}), None)
        assert "Test action" in str(await provider.invoke(signed("browser_snapshot", {"scope": document}), None))
        with pytest.raises(PermissionError):
            await provider.invoke(signed("browser_bind_tab", {"tab_id": tab, "tool": "browser_click",
                                                              "selector": "#action"}), None)
        for tool, args in (("browser_click", {"selector": "#action"}), ("browser_eval", {"js": "document.title"}),
                           ("browser_cdp", {"method": "Page.getLayoutMetrics"})):
            with pytest.raises(PermissionError):
                await provider.invoke(signed(tool, {"scope": document} | args), None)
        assert "Verified result" not in str(await provider.invoke(signed("browser_snapshot", {"scope": document}), None))
        assert (await provider.invoke(signed("browser_lend_end"), None))["state"] == "released"

    _paired_run(tmp_path, monkeypatch, "read", body)


async def _extensions_page(profile, expression):
    """Evaluate in chrome://extensions, as a user would act on that page."""
    port = (profile / "DevToolsActivePort").read_text().splitlines()[0]
    with urlopen(Request(f"http://127.0.0.1:{port}/json/new?chrome://extensions", method="PUT"), timeout=1) as response:
        target = json.load(response)
    for _ in range(50):
        async with connect(target["webSocketDebuggerUrl"]) as debugger:
            await debugger.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {
                "expression": expression, "awaitPromise": True, "returnByValue": True}}))
            result = json.loads(await debugger.recv()).get("result", {})
            if "exceptionDetails" not in result:
                return result.get("result", {}).get("value")
        await asyncio.sleep(0.1)
    raise RuntimeError("chrome://extensions did not respond")


@pytest.mark.skipif(not _CHROMIUM, reason="Chrome for Testing required")
def test_upgraded_extension_reloads_from_disk_on_real_chrome(tmp_path, monkeypatch):
    source = tmp_path / "bundle"
    shutil.copytree(_REPO / "computer-use" / "extension", source)

    async def body(provider, signed, urls):
        profile = tmp_path / "profile"
        # "Load unpacked" requires Developer mode; Chrome disables a reloaded
        # unpacked extension without it, so mirror the user's setup.
        await _extensions_page(profile, "chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode: true})")
        before = bridge.hello["extVersion"]
        assert before == provider.channel.version
        with (source / "paired.js").open("a", encoding="utf-8") as stream:
            stream.write("\n// Cindro upgrade fixture\n")
        async with provider.server_lock:
            await provider._stop_server()
        await provider.report()  # restages the changed bundle with a new version
        after = provider.channel.version
        assert after != before and json.loads((provider.target / "sessions.json").read_text())[0]["version"] == after
        for _ in range(300):
            if bridge.ready and bridge.hello.get("extVersion") == after:
                break
            await asyncio.sleep(0.1)
        # The old code was refused with 4426 and chrome.runtime.reload() re-read the files from disk.
        assert bridge.ready and bridge.hello["extVersion"] == after
        installed = await _extensions_page(profile, "chrome.developerPrivate.getExtensionsInfo()"
                                                    ".then(rows => rows.map(row => [row.version, row.state]))")
        assert installed == [[after, "ENABLED"]]

    _paired_run(tmp_path, monkeypatch, "sites", body, source=source)
