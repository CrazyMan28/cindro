#!/usr/bin/env python3
"""Exercise real LibreOffice windows and files through signed engine MCP.

Run as a regular user with the computer-use venv interpreter, Sway, bubblewrap,
LibreOffice with GTK3, and system Python PyUNO installed. Uses a temporary home
and private headless Sway compositor. Core and physical-device tests are separate.
"""

from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from mcp.types import CallToolResult, ListToolsResult

ROOT = Path(__file__).resolve().parents[1]


def _stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


def _await_path(parent: Path, pattern: str, process: subprocess.Popen) -> Path:
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        found = next((item for item in parent.glob(pattern) if item.is_socket()), None)
        if found is not None:
            return found
        if process.poll() is not None:
            break
        time.sleep(0.05)
    raise RuntimeError(f"Process did not create its expected socket {pattern}")


def _assert_text(package: Path, member: str, expected: str):
    with zipfile.ZipFile(package) as archive:
        assert expected.encode() in archive.read(member), (package, member, expected)


def _office_sample(home: Path) -> tuple[int, int]:
    ticks = rss = 0
    profile = str(home / ".local/state/cindro-office").encode()
    for proc in Path("/proc").glob("[0-9]*"):
        try:
            argv = (proc / "cmdline").read_bytes().split(b"\0")
            if not argv[0].endswith(b"/soffice.bin") or not any(profile in arg for arg in argv[1:]):
                continue
            stat = (proc / "stat").read_text().rsplit(")", 1)[1].split()
            ticks += int(stat[11]) + int(stat[12])
            for line in (proc / "status").read_text().splitlines():
                if line.startswith("VmRSS:"):
                    rss += int(line.split()[1])
                    break
        except (OSError, IndexError):
            pass
    return ticks, rss


class EngineMcp:
    """Issue the fixture's MCP requests without opening a notification stream."""

    def __init__(self, http: httpx.Client):
        self.http = http
        self.request_id = 0
        self.url = "http://localhost/mcp"

    def request(self, method: str, params: dict | None = None, *, notification=False):
        self.request_id += 1
        message = {"jsonrpc": "2.0", "method": method}
        if not notification:
            message["id"] = self.request_id
        if params is not None:
            message["params"] = params
        with self.http.stream("POST", self.url, json=message) as response:
            response.raise_for_status()
            if session_id := response.headers.get("mcp-session-id"):
                self.http.headers["mcp-session-id"] = session_id
            if notification:
                assert response.status_code == 202
                return None
            if response.headers["content-type"].startswith("text/event-stream"):
                payload = next(json.loads(line[6:]) for line in response.iter_lines()
                               if line.startswith("data: "))
            else:
                response.read()
                payload = response.json()
            assert payload.get("id") == self.request_id and "error" not in payload, payload
            return payload["result"]

    def initialize(self):
        result = self.request("initialize", {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "cindro-office-smoke", "version": "1"},
        })
        self.http.headers["mcp-protocol-version"] = result["protocolVersion"]
        self.request("notifications/initialized", notification=True)

    def list_tools(self):
        return ListToolsResult.model_validate(self.request("tools/list"))

    def call_tool(self, name: str, arguments: dict):
        return CallToolResult.model_validate(self.request("tools/call", {
            "name": name, "arguments": arguments,
        }))


def workflow(endpoint, bearer, key, home, runtime, outside, env):
    session = env["JARVIS_AGENT_SESSION"]
    grant_mode = "valid"
    replay_nonce = secrets.token_hex()

    def attach_grant(request: httpx.Request):
        if request.method != "POST" or grant_mode == "unsigned":
            return
        message = json.loads(request.content)
        if message.get("method") != "tools/call":
            return
        arguments = message["params"].get("arguments", {})
        grant = {
            "session_id": session if grant_mode != "other_session" else "other-computer",
            "tool": message["params"]["name"],
            "arguments": arguments,
            "nonce": replay_nonce if grant_mode == "replay" else secrets.token_hex(),
            "expires_ms": int(time.time() * 1000) + 10000,
        }
        data = json.dumps(grant).encode()
        request.headers["x-cindro-desktop-grant"] = (
            base64.b64encode(data).decode() + "." + base64.b64encode(key.sign(data)).decode()
        )

    transport = httpx.HTTPTransport(uds=str(endpoint))
    with httpx.Client(transport=transport, timeout=35, event_hooks={"request": [attach_grant]},
                      headers={"Authorization": "Bearer " + bearer,
                               "Accept": "application/json, text/event-stream"}) as http:
        client = EngineMcp(http)
        client.initialize()
        names = {item.name for item in client.list_tools().tools}
        required = {
            "office_status", "office_open", "excel_read_range", "excel_write_range", "excel_run",
            "word_read", "word_insert", "word_find_replace", "word_save_as", "ppt_list_slides",
            "ppt_add_slide", "ppt_set_text", "ppt_export", "sheet_paste_table", "sheet_read_selection",
            "sheet_goto", "sheet_read_range", "sheet_set_cell", "sheet_active_cell", "sheet_shortcut",
        }
        assert required <= names, required - names

        def call(name, **arguments):
            start = time.perf_counter()
            response = client.call_tool(name, arguments)
            assert not response.isError, (name, response.content)
            print(f"{name:22s} {(time.perf_counter()-start)*1000:7.0f} ms", flush=True)
            if response.structuredContent is not None:
                result = response.structuredContent
                if set(result) == {"result"} and isinstance(result["result"], str):
                    return json.loads(result["result"])
                return result
            return json.loads(response.content[0].text)

        try:
            grant_mode = "unsigned"
            assert (client.call_tool("office_status", {})).isError
            grant_mode = "other_session"
            assert (client.call_tool("office_status", {})).isError
            grant_mode = "replay"
            assert not client.call_tool("office_status", {}).isError
            assert client.call_tool("office_status", {}).isError
        finally:
            grant_mode = "valid"

        status = call("office_status")
        assert status["backend"] == "libreoffice"
        for kind in ("excel", "word", "powerpoint"):
            assert status[kind]["installed"] and not status[kind]["running"], status
        assert (client.call_tool("office_open", {"path": str(outside)})).isError

        calc_entry = Path("/usr/share/applications/libreoffice-calc.desktop")
        launched = call("app_launch", app="libreoffice-calc" if calc_entry.is_file() else "localc")
        assert launched.get("office", {}).get("app") == "excel" and launched["office"]["verified"], launched
        new = launched["office"]["document"]
        write_data = [["Item", "Qty", "Total"], ["Coffee", 3, "=C3*4"], ["Tea", 9, "=SUM(C3:C4)"]]
        assert (call("excel_write_range", start="B2", rows=write_data, book=new))["verified"]
        result = call("excel_read_range", range="B2:D4", formulas=True, book=new)
        assert result["values"] == [["Item", "Qty", "Total"], ["Coffee", 3, 12], ["Tea", 9, 12]]
        assert result["formulas"][1][2] == "=C3*4"
        assert (client.call_tool("excel_write_range", {
            "book": new, "start": "B2", "rows": [["=WEBSERVICE(\"https://example.invalid\")"]]
        })).isError
        assert (call("excel_read_range", range="B2", book=new))["values"] == [["Item"]]
        assert (call("excel_run", action="add_sheet", arg="Other", book=new))["sheet"] == "Other"
        assert (call("excel_run", action="list_sheets", book=new))["sheets"] == ["Sheet1", "Other"]
        assert (call("sheet_paste_table", ref="Other!B2", rows=[["15", "=SUM(1,2)"]]))["verified"]
        assert (call("sheet_set_cell", ref="Other!C2", value="=B2*2"))["verified"]
        assert (call("sheet_goto", ref="Other!B2:C2"))["address"] == "B2:C2"
        assert (call("sheet_read_selection"))["rows"] == [["15", "30"]]
        assert (call("sheet_read_range", ref="Other!B2:C2"))["rows"] == [["15", "30"]]
        assert (call("sheet_active_cell"))["cell"] == "B2"
        assert (call("sheet_shortcut", action="bold"))["verified"]
        assert (call("sheet_shortcut", action="jump_right"))["cell"] == "C2"
        assert (call("sheet_goto", ref="Other!B2:C3"))["verified"]
        assert (call("sheet_shortcut", action="fill_down"))["verified"]
        assert (call("sheet_read_range", ref="Other!B3:C3"))["values"] == [[15, 30]]
        assert (call("sheet_shortcut", action="undo"))["verified"]
        assert (call("sheet_read_range", ref="Other!B3:C3"))["values"] == [["", ""]]
        assert call("excel_write_range", start="E2", rows=[["=Other!B2*2"]], sheet="Sheet1", book=new)["verified"]
        assert call("excel_read_range", range="Sheet1!E2", book=new)["values"] == [[30]]
        assert (call("excel_run", action="autofit", book=new))["verified"]
        assert (call("excel_run", action="recalc", book=new))["verified"]

        xlsx, ods = home / "verified.xlsx", home / "verified.ods"
        assert (call("excel_run", action="save_as", arg=str(xlsx), book=new))["verified"]
        _assert_text(xlsx, "xl/workbook.xml", "Other")
        _assert_text(xlsx, "xl/worksheets/sheet2.xml", "B2*2")
        assert (call("excel_run", action="save_as", arg=str(ods), book=xlsx.name))["verified"]
        assert (call("excel_run", action="save", book=ods.name))["verified"]
        _assert_text(ods, "content.xml", "Coffee")
        assert (call("office_open", path=str(xlsx)))["verified"]
        assert (call("excel_read_range", range="Other!C2", book=xlsx.name))["values"] == [[30]]
        assert (call("excel_run", action="activate_sheet", arg="Other", book=xlsx.name))["verified"]
        assert (call("excel_run", action="select", arg="C2", book=xlsx.name))["address"] == "C2"
        assert (call("excel_run", action="new_workbook"))["verified"]

        assert (call("word_insert", where="end", text="Hello café!\nLibreOffice."))["verified"]
        assert (call("word_insert", where="start", text="First "))["verified"]
        assert (call("word_find_replace", find="LibreOffice", replace="Writer",
                           match_case=True, whole_word=True))["replaced"] == 1
        assert (call("word_read"))["text"] == "First Hello café!\nWriter."
        docx, odt, pdf = home / "verified.docx", home / "verified.odt", home / "writer.pdf"
        for output in (docx, odt, pdf):
            assert (call("word_save_as", path=str(output), format=output.suffix[1:]))["verified"]
        _assert_text(docx, "word/document.xml", "First Hello café!")
        _assert_text(odt, "content.xml", "Writer.")
        assert pdf.read_bytes().startswith(b"%PDF-")
        assert (call("office_open", path=str(docx)))["verified"]
        assert "Writer." in (call("word_read", doc=docx.name))["text"]

        for layout, title, body in ((2, "Title", "Content"), (1, "Two", "Subtitle"),
                                    (11, "Three", ""), (12, "", "")):
            assert (call("ppt_add_slide", title=title, body=body, layout=layout))["verified"]
        slides = (call("ppt_list_slides"))["slides"]
        assert [slide["layout"] for slide in slides] == [2, 1, 11, 12]
        assert slides[0]["shapes"][1]["text"] == "Content"
        assert (call("ppt_set_text", slide=1, shape=slides[0]["shapes"][0]["name"],
                           text="Verified"))["verified"]
        pptx, odp, pdf = home / "verified.pptx", home / "verified.odp", home / "impress.pdf"
        for output in (pptx, odp, pdf):
            assert (call("ppt_export", path=str(output), format=output.suffix[1:]))["verified"]
        _assert_text(pptx, "ppt/slides/slide1.xml", "Verified")
        _assert_text(odp, "content.xml", "Verified")
        assert pdf.read_bytes().startswith(b"%PDF-")
        assert (call("office_open", path=str(pptx)))["verified"]
        assert (call("ppt_list_slides", pres=pptx.name))["slides"][0]["shapes"][0]["text"] == "Verified"

        status = call("office_status")
        assert all(status[kind]["running"] for kind in ("excel", "word", "powerpoint"))
        applications = {item.get("app") for item in call("window_list", session_name="agent")["windows"]}
        assert {"libreoffice-calc", "libreoffice-writer", "libreoffice-impress"} <= applications, applications
        assert (runtime / ".e" / "office" / "integrity").read_text() == "engine endpoint"
        assert (Path(env["CU_CONFIG_DIR"]) / "integrity").read_text() == "engine config"

    time.sleep(0.25)
    before, _ = _office_sample(home)
    start = time.monotonic()
    time.sleep(1.0)
    after, rss = _office_sample(home)
    if rss:
        cpu = 100 * (after - before) / os.sysconf("SC_CLK_TCK") / (time.monotonic() - start)
        print(f"LibreOffice idle with three apps and open documents: {rss / 1024:.1f} MiB RSS, {cpu:.1f}% of one CPU")


def main():
    for binary in ("sway", "swaymsg", "bwrap", "libreoffice", "dbus-daemon"):
        if not shutil.which(binary):
            raise RuntimeError(f"Required test dependency is missing: {binary}")
    subprocess.run(["/usr/bin/python3", "-I", "-c", "import uno"], check=True)
    with tempfile.TemporaryDirectory(prefix="cindro-office-", dir="/tmp") as temp:
        root = Path(temp)
        home, runtime, config = root / "home", root / "run", root / "config"
        for directory in (home, runtime, config):
            directory.mkdir(mode=0o700)
        outside = root / "outside.txt"
        outside.write_text("outside the personal document roots")
        endpoint_dir = runtime / ".e" / "office"
        endpoint_dir.mkdir(mode=0o700, parents=True)
        endpoint = endpoint_dir / "s"
        (endpoint_dir / "integrity").write_text("engine endpoint")
        (config / "integrity").write_text("engine config")

        config_sway = root / "sway.conf"
        config_sway.write_text("output HEADLESS-1 resolution 1280x720\nxwayland disable\ndefault_border none\n")
        env = dict(os.environ)
        env.pop("PYTHONPATH", None)
        env.pop("DISPLAY", None)
        env.pop("WAYLAND_DISPLAY", None)
        env.pop("SWAYSOCK", None)
        env.update(
            HOME=str(home), XDG_RUNTIME_DIR=str(runtime), CU_CONFIG_DIR=str(config),
            WLR_BACKENDS="headless", WLR_LIBINPUT_NO_DEVICES="1", WLR_RENDERER="pixman",
            WLR_HEADLESS_OUTPUTS="1", CINDRO_ISOLATED_DESKTOP="1",
            JARVIS_AGENT_RUNTIME_DIR=str(runtime), JARVIS_AGENT_SESSION="office-smoke",
        )
        key = Ed25519PrivateKey.generate()
        bearer = secrets.token_hex()
        env.update(COMPUTER_USE_BEARER=bearer, COMPUTER_USE_UDS=str(endpoint), COMPUTER_USE_PORT="19098",
                   CINDRO_DESKTOP_VERIFY_KEY=base64.b64encode(key.public_key().public_bytes_raw()).decode())
        env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={runtime / '.dbus'}"
        with (root / "sway.log").open("w+") as sway_log, (root / "engine.log").open("w+") as engine_log:
            bus = subprocess.Popen(["dbus-daemon", "--session", "--nofork",
                                    "--address=" + env["DBUS_SESSION_BUS_ADDRESS"]],
                                   env=env, stdout=sway_log, stderr=sway_log)
            _await_path(runtime, ".dbus", bus)
            sway = subprocess.Popen(["sway", "--config", str(config_sway)], env=env,
                                    stdout=sway_log, stderr=sway_log)
            try:
                wayland = _await_path(runtime, "wayland-*", sway).name
                sway_ipc = str(_await_path(runtime, "sway-ipc*.sock", sway))
                env.update(WAYLAND_DISPLAY=wayland, SWAYSOCK=sway_ipc,
                           JARVIS_AGENT_WAYLAND_DISPLAY=wayland, JARVIS_AGENT_SWAYSOCK=sway_ipc)
                check = (
                    "import os\n"
                    "from computer_use_mcp.tools_office import _isolate\n"
                    "argv = _isolate(['/usr/bin/test', '!', '-e', "
                    "os.environ['CU_CONFIG_DIR'] + '/integrity', '-a', '!', '-e', "
                    "os.path.dirname(os.environ['COMPUTER_USE_UDS']) + '/integrity'])\n"
                    "os.execv(argv[0], argv)\n"
                )
                subprocess.run([sys.executable, "-c", check], cwd=ROOT / "computer-use",
                               env=env, check=True, timeout=5)
                engine = subprocess.Popen([sys.executable, "-m", "computer_use_mcp.server"], env=env,
                                          cwd=ROOT / "computer-use", stdout=engine_log, stderr=engine_log)
                try:
                    _await_path(endpoint_dir, "s", engine)
                    workflow(endpoint, bearer, key, home, runtime, outside, env)
                finally:
                    _stop(engine)
            except Exception:
                for source in (sway_log, engine_log):
                    source.seek(0)
                    sys.stderr.write(source.read()[-7000:])
                raise
            finally:
                _stop(sway)
                _stop(bus)
    print("Verified 20 signed Office and Calc tools, target rejection and real application output files.")


if __name__ == "__main__":
    main()
