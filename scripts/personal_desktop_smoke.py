#!/usr/bin/env python3
"""Real isolated Sway/Chromium/bridge/MCP acceptance against disposable Core.

The default provider is explicitly a protocol fixture. --real-codex uses the
installed authenticated provider on the host; credentials never enter a bot
desktop. Paired clients and P-256 approval keys are disposable protocol clients,
not installed Windows/Android devices. DOM fixtures are injected into the real
example.com tab through an exactly approved browser_eval action.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler

from PIL import Image, ImageStat

from desktop_relay_smoke import binary_rpc, read_frame
from onboarding_smoke import FIXTURE, start, until
from smoke_lib import (Daemon, FAKE_CODEX_ECHO, approval_phone, control, find_jarvisd,
                       finish, ok, pair_device, wait_for)

ROOT = Path(__file__).resolve().parents[1]
PROMPT = ("Use only your own isolated personal computer for this authorized acceptance task. "
          "The approved website is https://example.com/. You may inspect its DOM, interact "
          "with fixture forms, perform safe visual mouse and keyboard input, download its "
          "public HTML, inspect that file and create acceptance markers only in your own "
          "home/downloads/scratch. You may open your own Chromium and foot terminal. "
          "Never use another bot's computer or any paired user's physical computer. "
          "For now reply Ready; the test operator will exercise the tool calls.")
MODEL_PROMPT = PROMPT.rsplit("For now", 1)[0] + """
Complete this real acceptance workflow yourself using the built-in computer_use
tools, not provider host shell tools. Open your own Chromium, navigate to
https://example.com/, and inspect its actual DOM. Use browser_eval to replace
only that tab's body with a simple harmless test form containing input#name,
select#choice with values one/two, button#apply, and a large blue background.
Use browser_type, browser_select and browser_click to fill and apply that form;
set the select to two and the button's click handler to change its text to Applied.
Read back the actual state. Install an input listener on input#name that sets
window.cindroNativeInput=true only when event.isTrusted is true. Then perform
real desktop mouse_click, key_press and type_text on that visible input,
replace its value with exactly CINDRO_VISUAL_MODEL, and verify the value.
Keep that form, select value two, and Applied button visible until completion.
Download https://example.com/ as model-acceptance.html using browser_download,
then verify completion with browser_downloads. Launch foot via app_launch.
Execute a safe terminal operation INSIDE YOUR SANDBOX: create
~/model-acceptance.txt containing CINDRO_MODEL_TERMINAL_OK and inspect the
downloaded HTML there (bg_start plus bg_status/bg_logs is permitted).
Share an actual desktop screenshot inline with share_desktop_screenshot.
Finish by reporting independently checked results and any actual errors.
The test operator may sign exact sensitive fixture actions through Core's
normal durable Action Manager. Never attempt to approve your own actions,
read host credentials, use another computer, or claim an unexecuted result.
"""


async def mcp(auth, method, params=None):
    def request():
        message = Request(auth["url"], method="POST", headers={
            "Authorization": "Bearer " + auth["token"], "Content-Type": "application/json"},
            data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}).encode())
        try:
            with build_opener(ProxyHandler({})).open(message, timeout=130) as response:
                return response.status, json.load(response)
        except HTTPError as exc:
            return exc.code, json.load(exc)
    return await asyncio.to_thread(request)


def structured(content):
    for item in content:
        if item.get("type") == "text":
            try:
                return json.loads(item["text"])
            except (ValueError, TypeError):
                pass
    return None


def image_from(content):
    image = next(item for item in content if item.get("type") == "image")
    raw = base64.b64decode(image["data"], validate=True)
    with Image.open(io.BytesIO(raw)) as picture:
        picture.load()
        assert picture.width > 100 and picture.height > 100
        return picture.convert("RGB").copy(), raw


class Acceptance:
    def __init__(self, lab, args):
        self.lab, self.args = lab, args
        self.admin = self.phone = None
        self.approvals = 0
        self.evidence = {"provider": "authenticated Codex" if args.real_codex else "Codex protocol fixture",
                         "clients": "disposable paired protocol clients", "checks": [], "tools": {}, "benchmarks": [],
                         "isolation_bypassed": False, "kernel_resource_limits_verified": False,
                         "resource_environment": "Explicit unmanaged Cloud lab; production requires delegated cgroups"}

    def checked(self, label, detail=None):
        ok(True, label, detail or "")
        self.evidence["checks"].append({"check": label, "detail": detail})

    async def rpc(self, method, params=None, **kwargs):
        result = await self.admin.call(method, params, **kwargs)
        assert "__error__" not in result, (method, result)
        return result

    async def catalog(self, sid):
        auth = await self.rpc("mcp.gateway.token", {"session_id": sid})
        status, result = await mcp(auth, "tools/list")
        assert status == 200 and "result" in result, result
        return auth, {item["name"]: item for item in result["result"]["tools"]}

    async def tool(self, auth, name, arguments=None, *, expect_error=False):
        status, response = await mcp(auth, "tools/call", {
            "name": "computer_use__" + name, "arguments": arguments or {}})
        assert status == 200, (name, response)
        result = response.get("result", {})
        if expect_error:
            assert result.get("isError") or "error" in response, (name, response)
            return result
        assert not result.get("isError") and "content" in result, (name, response)
        value = structured(result["content"])
        if isinstance(value, dict) and value.get("action_id"):
            if value.get("approval_required"):
                assert self.phone is not None
                approved = await self.phone.approve(value["approval_id"])
                assert "__error__" not in approved, approved
                self.approvals += 1

            async def completed():
                action = (await self.rpc("action.get", {"action_id": value["action_id"]}))["action"]
                return action if action["status"] in {"completed", "failed", "canceled", "denied", "expired"} else None

            action = await wait_for(completed, 60)
            assert action and action["status"] == "completed", action
            scoped_status, scoped_reply = await mcp(auth, "tools/call", {
                "name": "native__action_get", "arguments": {"action_id": value["action_id"]}})
            assert scoped_status == 200 and not scoped_reply.get("result", {}).get("isError"), scoped_reply
            scoped = structured(scoped_reply["result"]["content"])["action"]
            assert "result" in scoped, scoped
            result = scoped["result"]
            if "content" not in result:
                # Durable process actions report verified terminal job state,
                # rather than pretending the launch receipt is completion.
                result = {"content": [{"type": "text", "text": json.dumps(result)}]}
            value = structured(result["content"])
        assert not (isinstance(value, dict) and value.get("error")), (name, value)
        return result["content"]

    async def value(self, auth, name, arguments=None):
        return structured(await self.tool(auth, name, arguments))

    async def ready(self, sid):
        async def available():
            info = await self.admin.call("agent_desktop.info", {"session_id": sid})
            if info.get("state") == "failed":
                raise AssertionError(info)
            return info if info.get("up") else None
        info = await wait_for(available, 75)
        assert info and info.get("isolated"), info
        assert not any(key in info for key in ("bearer", "port", "mcp_url", "swaysock", "video_frame")), info
        return info

    async def establish(self, bot="exec", prompt=PROMPT, wait_final=True):
        self.seed_lab_trust(bot)
        sid = (await self.rpc("bots.standing", {"id": bot}))["session_id"]
        await self.rpc("session.subscribe", {"session_ids": [sid]})
        auth, before = await self.catalog(sid)
        asleep = await self.admin.call("agent_desktop.info", {"session_id": sid})
        assert not asleep.get("up"), asleep
        provisioned_at = time.monotonic()
        sent = await self.rpc("session.send", {"session_id": sid, "text": prompt})
        assert sent.get("accepted"), sent
        ping_at = time.monotonic()
        assert (await self.rpc("ping")).get("pong") is True
        latency = time.monotonic() - ping_at
        assert latency < 2, f"Desktop startup blocked unrelated daemon RPC for {latency:.2f}s"
        self.checked("Unrelated daemon RPC remains responsive during desktop provisioning", {"ping_ms": round(latency * 1000)})
        if wait_final:
            observed = await self.value(auth, "session_info")
            assert any(session.get("kind") == "agent" and session.get("outputs")
                       for session in observed.get("sessions", [])), observed
        info = await self.ready(sid)
        self.evidence.setdefault("wake_latency_ms", {})[bot] = round(1000 * (time.monotonic() - provisioned_at))
        # Wait for the fixture/model turn to release desktop input before the
        # operator calls tools in that same permanent conversation.
        if wait_final:
            await wait_for(lambda: any(event["ev"].get("kind") == "final"
                                       for event in self.admin.session_events(sid)), 180)
        auth, after = await self.catalog(sid)
        expected = {"computer_use__browser_navigate", "computer_use__browser_snapshot",
                    "computer_use__mouse_click", "computer_use__key_press", "computer_use__app_launch"}
        assert expected <= after.keys(), sorted(after)
        self.evidence["tools"][bot] = {"before": len(before), "after": len(after),
                                      **self.tool_inventory(after)}
        self.checked("Permanent conversation wakes a verified isolated desktop", {"bot": bot, "desk_id": info["desk_id"]})
        return sid, auth, info

    def seed_lab_trust(self, bot):
        # The Cloud lab's outbound TLS inspection uses a public local CA.
        # Import it only into this disposable computer's normal NSS store;
        # Chromium certificate validation and its OS sandbox stay enabled.
        certificates = sorted(Path("/usr/local/share/ca-certificates").glob("*.crt"))
        if not certificates or not os.environ.get("HTTPS_PROXY"):
            return
        certutil = shutil.which("certutil")
        if not certutil:
            raise AssertionError("The proxied lab requires certutil for its disposable Chromium trust store")
        home = Path(self.lab.home, ".local/share/jarvis/desktops", bot, "state/personal/home")
        for relative in (".pki/nssdb", ".local/share/pki/nssdb"):
            database = home / relative
            database.mkdir(parents=True, exist_ok=True, mode=0o700)
            if not (database / "cert9.db").exists():
                subprocess.run([certutil, "-N", "-d", "sql:" + str(database), "--empty-password"], check=True, capture_output=True)
            for certificate in certificates:
                subprocess.run([certutil, "-A", "-d", "sql:" + str(database), "-n", certificate.stem,
                                "-t", "C,,", "-i", str(certificate)], check=True, capture_output=True)
        self.evidence["lab_public_ca_trust"] = [path.name for path in certificates]

    async def fixture(self, auth, label, color):
        status = await self.value(auth, "browser_status")
        assert status["connected"], status
        self.checked("Visible Chromium connects its actual Computer Use Bridge", status.get("hello", {}).get("version"))
        if self.args.benchmarks and label == "CINDRO_BOT_A":
            await self.benchmark("browser_idle")
        await self.value(auth, "browser_navigate", {"url": "https://example.com/"})
        snapshot = await self.value(auth, "browser_snapshot")
        assert "Example Domain" in json.dumps(snapshot), snapshot
        html = (f'<h1>{label}</h1><label>Name <input id="name"></label>'
                '<select id="choice"><option value="one">One</option><option value="two">Two</option></select>'
                '<button id="apply" onclick="this.textContent=\'Applied\'">Apply</button>'
                '<input type="password" id="private"><input type="file" id="upload">'
                '<div style="height:1800px">Scroll fixture</div>')
        js = ("document.body.innerHTML=" + json.dumps(html) + ";"
              "document.body.style.cssText=" + json.dumps(f"background:{color};color:white;font:24px sans-serif;padding:30px") + ";"
              "document.cookie='cindro_acceptance=persistent;max-age=3600;path=/;SameSite=Lax';"
              "'fixture-ready'")
        await self.value(auth, "browser_eval", {"js": js})
        await self.value(auth, "browser_type", {"selector": "#name", "text": "DOM accepted", "clear": True})
        await self.value(auth, "browser_select", {"selector": "#choice", "value": "two"})
        await self.value(auth, "browser_click", {"selector": "#apply"})
        result = await self.value(auth, "browser_eval", {"js": "({name:document.querySelector('#name').value,choice:document.querySelector('#choice').value,button:document.querySelector('#apply').textContent})"})
        assert result["value"] == {"name": "DOM accepted", "choice": "two", "button": "Applied"}, result
        self.checked("Actual browser DOM form controls change and are independently read back", label)
        return await self.value(auth, "browser_eval", {"js": "(()=>{let r=document.querySelector('#name').getBoundingClientRect();return {x:Math.round(screenX-(-r.x)-(-r.width/2)),y:Math.round(screenY-(-outerHeight)-innerHeight-(-r.y)-(-r.height/2))}})()"})

    async def run(self):
        self.admin = await control(self.lab)
        await self.rpc("policy.mode.set", {"mode": "Auto"})
        await start(self.admin, self.args.real_codex)
        await until(lambda: self.rpc("onboarding.get"), lambda state: not state.get("busy"), timeout=180)
        await self.rpc("onboarding.finish")
        await self.rpc("settings.set", {"patch": {"let_jarvis_use_computer": True}})
        self.phone = await approval_phone(self.lab, self.admin, "Desktop acceptance protocol phone")
        if self.args.model_workflow:
            sid, auth, info = await self.establish(prompt=MODEL_PROMPT, wait_final=False)
            await self.model_workflow(sid, auth)
            return
        sid, auth, info = await self.establish()
        if self.args.benchmarks:
            await self.benchmark("desktop_idle")
        if self.args.startup_only:
            self.checked("Actual Sway compositor and computer engine answer readiness")
            return
        target = (await self.fixture(auth, "CINDRO_BOT_A", "rgb(20,60,180)"))["value"]
        await self.value(auth, "mouse_click", {"x": target["x"], "y": target["y"], "coord_space": "desktop", "which": "agent"})
        await self.value(auth, "key_press", {"combo": "ctrl+a"})
        await self.value(auth, "type_text", {"text": "Visual accepted"})
        typed = await self.value(auth, "browser_eval", {"js": "document.querySelector('#name').value"})
        assert typed["value"] == "Visual accepted", typed
        self.checked("Real desktop mouse and Wayland keyboard change the visible browser input")
        if self.args.benchmarks:
            async def activity():
                for _ in range(10):
                    await self.value(auth, "browser_snapshot")
                    await self.value(auth, "browser_scroll", {"direction": "down", "amount": 200})
                    await asyncio.sleep(.5)
            await asyncio.gather(self.benchmark("browser_active"), activity())
        before_image, _ = image_from(await self.tool(auth, "inspect_desktop", {"max_width": 640}))
        mean_a = ImageStat.Stat(before_image).mean
        assert mean_a[2] - mean_a[0] > 30, mean_a
        self.checked("Desktop screenshot contains the visible fixture, not a blank background", mean_a)
        shared = await self.value(auth, "share_desktop_screenshot", {"caption": "Actual personal computer acceptance"})
        assert shared.get("published") and shared.get("file_id"), shared
        self.checked("Actual desktop screenshot is published inline", shared["file_id"])
        download = await self.value(auth, "browser_download", {"url": "https://example.com/", "filename": "acceptance-example.html"})
        download_id = download.get("id") or download.get("downloadId")
        assert download_id is not None, download

        async def downloaded():
            value = await self.value(auth, "browser_downloads", {"download_id": download_id})
            return value if "complete" in json.dumps(value) else None
        completed_download = await wait_for(downloaded, 30)
        assert completed_download, download
        self.checked("Chromium completes a permitted real download", completed_download)
        launch = await self.value(auth, "app_launch", {"app": "foot"})
        assert launch and not launch.get("error"), launch
        self.checked("A second authorized graphical application opens", launch)
        # Safe command executes through the real focused terminal inside Sway.
        downloaded_file = Path(self.lab.home, ".local/share/jarvis/desktops/exec/downloads/personal/acceptance-example.html")
        assert b"Example Domain" in downloaded_file.read_bytes(), "Chromium reported a download without saving the expected bytes"
        command = ("grep -q 'Example Domain' " + shlex.quote(str(downloaded_file)) +
                   " && printf 'persistent-marker' > ~/acceptance-marker.txt")
        await self.value(auth, "type_text", {"text": command})
        await self.value(auth, "key_press", {"combo": "enter"})
        marker = Path(self.lab.home, ".local/share/jarvis/desktops/exec/state/personal/home/acceptance-marker.txt")
        assert await wait_for(marker.exists, 5), "The terminal did not execute the safe file inspection"
        assert marker.read_text() == "persistent-marker"
        windows = await self.value(auth, "window_list", {"session_name": "agent"})
        assert any("foot" in json.dumps(window).lower() for window in windows["windows"]), windows
        self.checked("Safe terminal input executes inside the bot computer")
        await self.background_actions(sid, auth)
        await self.rpc("desktop.takeover.begin", {"session_id": sid})
        await self.tool(auth, "inspect_desktop", {"max_width": 320}, expect_error=True)
        await self.rpc("desktop.input", {"session_id": sid, "event": {"kind": "type", "text": "printf 'HUMAN_CONTROL_OK\\n'"}})
        await self.rpc("desktop.input", {"session_id": sid, "event": {"kind": "key", "key": "Return"}})
        await self.rpc("desktop.takeover.end", {"session_id": sid})
        await self.tool(auth, "inspect_desktop", {"max_width": 320})
        self.checked("Paired-user takeover blocks model inspection and handback restores tools")
        # A second standing identity runs concurrently. Distinct visible colors
        # prove routing, rather than accepting any decodable background JPEG.
        hired = await self.rpc("bots.hire", {"bot": {"name": "Desktop acceptance second"},
            "agent_def": {"description": "Disposable desktop acceptance", "profile": "coworker"}})
        second_id = hired["bot"]["id"]
        second_sid, second_auth, second_info = await self.establish(second_id)
        assert second_info["desk_id"] != info["desk_id"]
        await self.fixture(second_auth, "CINDRO_BOT_B", "rgb(180,30,20)")
        second_image, _ = image_from(await self.tool(second_auth, "inspect_desktop", {"max_width": 640}))
        mean_b = ImageStat.Stat(second_image).mean
        assert mean_b[0] - mean_b[2] > 30 and abs(mean_b[0] - mean_a[0]) > 40, (mean_a, mean_b)
        first_windows = await self.value(auth, "window_list", {"session_name": "agent"})
        browser_window = next(window for window in first_windows["windows"]
                              if "chromium" in json.dumps(window).lower())
        await self.value(auth, "window_activate", {"window_id": browser_window["id"]})
        self.checked("Two standing bots have separate visible desktops and Chromium sessions")
        if self.args.benchmarks:
            await self.benchmark("two_desktops")
        await self.streams(sid, second_sid)
        await self.persistence(sid, second_sid)
        await self.seven_catalogs()
        self.evidence["sensitive_action_approvals"] = self.approvals

    @staticmethod
    def tool_inventory(catalog):
        computer = sorted(name for name in catalog if name.startswith("computer_use__"))
        native = sorted(name for name in catalog if not name.startswith("computer_use__"))
        counts = {"browser": sum(name.startswith("computer_use__browser_") for name in computer),
                  "worker": sum(name.startswith("computer_use__agent_") for name in computer),
                  "background": sum(name.startswith("computer_use__bg_") for name in computer)}
        counts["other_computer"] = len(computer) - sum(counts.values())
        counts["native"] = len(native)
        return {"computer": computer, "native": native, "counts": counts}

    async def seven_catalogs(self):
        # Catalog discovery must work for sleeping identities; there is no need
        # to keep seven graphical workloads running just to advertise tools.
        await self.rpc("settings.set", {"patch": {"let_jarvis_use_computer": False}})
        bots = (await self.rpc("bots.list"))["bots"]
        while len(bots) < 7:
            await self.rpc("bots.hire", {"bot": {"name": f"Desktop acceptance identity {len(bots) + 1}"},
                "agent_def": {"description": "Disposable persistent desktop catalog acceptance", "profile": "coworker"}})
            bots = (await self.rpc("bots.list"))["bots"]
        for bot in bots[:7]:
            sid = (await self.rpc("bots.standing", {"id": bot["id"]}))["session_id"]
            _, catalog = await self.catalog(sid)
            assert "computer_use__browser_navigate" in catalog and "computer_use__app_launch" in catalog
            self.evidence["tools"][bot["id"]] = {**self.evidence["tools"].get(bot["id"], {}),
                "total": len(catalog), **self.tool_inventory(catalog)}
        desktops = (await self.rpc("desktop.list"))["desktops"]
        budget = await self.rpc("desktop.budget.get")
        assert len(desktops) >= 7 and sum(bool(item.get("up")) for item in desktops) <= budget["active_cap"]
        self.checked("Seven persistent identities discover built-in tools within the active desktop cap",
                     {"identities": len(desktops), "awake": sum(bool(item.get("up")) for item in desktops), "active_cap": budget["active_cap"]})

    async def streams(self, first_sid, second_sid):
        from nacl.signing import SigningKey
        from remote_client_smoke import client_connect
        pair = await self.rpc("devices.pair_start", {"role": "client"})
        client, _ = await client_connect(self.lab.device_url(), SigningKey.generate(), pair["code"])
        call = await binary_rpc(client)
        watches = []
        try:
            for sid in (first_sid, second_sid):
                before = time.monotonic()
                watch = await call("desktop.watch", {"session_id": sid, "mode": "thumb", "fps": 1, "width": 320})
                watches.append(watch["watch_id"])
                width, height = await read_frame(client.ws, watch["watch_id"], timeout=6,
                                                dominant_channel=2 if sid == first_sid else 0)
                assert width <= 320 and height > 0
                self.checked("Paired client receives the selected bot's first usable frame",
                             {"desk_id": watch.get("desk_id"), "first_frame_ms": round(1000 * (time.monotonic() - before))})
            # Switching back must receive A's pixels, not B's cached thumbnail.
            await read_frame(client.ws, watches[0], timeout=6, dominant_channel=2)
            self.checked("Switching bot streams preserves each bot's actual image identity")
            if self.args.benchmarks:
                await self.benchmark("two_streams")
                live = await call("desktop.watch", {"session_id": first_sid, "mode": "live", "fps": 4, "width": 960})
                watches.append(live["watch_id"])
                assert live["fps"] == 4 and live["width"] == 960
                await read_frame(client.ws, live["watch_id"], timeout=6, dominant_channel=2)

                async def consume():
                    deadline = time.monotonic() + 10
                    while time.monotonic() < deadline:
                        await read_frame(client.ws, live["watch_id"], timeout=3, dominant_channel=2)

                await asyncio.gather(self.benchmark("live_stream_4fps_960px"), consume())
        finally:
            for watch in watches:
                await call("desktop.unwatch", {"watch_id": watch})
            await client.close()

    async def background_actions(self, sid, auth):
        old = {item["action_id"] for item in (await self.rpc("action.list", {"session_id": sid}))["actions"]}
        pending = asyncio.create_task(self.value(auth, "bg_start", {
            "command": "sleep 4; printf 'CINDRO_BG_DONE\\n'", "name": "Durable desktop acceptance"}))

        async def executing():
            items = (await self.rpc("action.list", {"session_id": sid}))["actions"]
            return next((item for item in items if item["action_id"] not in old and
                         item.get("tool") == "computer_use__bg_start" and item["status"] == "executing"), None)

        live = await wait_for(executing, 3)
        assert live, "Core did not retain the actual background operation as executing"
        result = await pending
        assert result.get("exit_code") == 0 and result.get("state") == "done", result
        assert "CINDRO_BG_DONE" in json.dumps(result), result
        self.checked("Durable computer action remains executing until the real process exits", live["action_id"])

        counter = Path(self.lab.home, ".local/share/jarvis/desktops/exec/state/personal/home/acceptance-bg-counter")
        program = ("from pathlib import Path\nimport time\np=Path.home()/'acceptance-bg-counter'\n"
                   "for i in range(300):\n p.write_text(str(i)); time.sleep(.1)\n"
                   "(Path.home()/'must-not-exist').write_text('unexpected')\n")
        status, reply = await mcp(auth, "tools/call", {"name": "computer_use__bg_start", "arguments": {
            "command": "python3 -c " + shlex.quote(program), "name": "Cancelable desktop acceptance"}})
        assert status == 200 and not reply["result"].get("isError"), reply
        receipt = structured(reply["result"]["content"])
        assert receipt.get("action_id"), receipt
        if receipt.get("approval_required"):
            approved = await self.phone.approve(receipt["approval_id"], session_id=sid)
            assert "__error__" not in approved, approved

        async def running():
            row = (await self.rpc("action.get", {"action_id": receipt["action_id"]}))["action"]
            return row if row["status"] == "executing" else None

        assert await wait_for(running, 5), "Cancelable process did not actually start"
        assert await wait_for(counter.exists, 3)
        await self.rpc("desktop.takeover.begin", {"session_id": sid})
        paused = counter.read_text()
        await asyncio.sleep(.4)
        assert counter.read_text() == paused, "Bot background input continued while the user held control"
        await self.rpc("desktop.takeover.end", {"session_id": sid})
        assert await wait_for(lambda: counter.read_text() != paused, 3), "Paused computer work did not resume on handback"
        self.checked("User takeover pauses actual background work and handback resumes it")
        await self.rpc("action.cancel", {"action_id": receipt["action_id"]})

        async def canceled():
            row = (await self.rpc("action.get", {"action_id": receipt["action_id"]}))["action"]
            return row if row["status"] == "canceled" else None

        assert await wait_for(canceled, 15), "Process namespace cancellation was not confirmed"
        stopped = counter.read_text()
        await asyncio.sleep(.3)
        assert counter.read_text() == stopped, "Canceled background descendants still execute"
        forbidden = Path(self.lab.home, ".local/share/jarvis/desktops/exec/state/personal/home/must-not-exist")
        assert not forbidden.exists()
        self.checked("Action cancellation waits for confirmed isolated process termination")

    async def benchmark(self, phase):
        from desktop_footprint import collect, process_stat
        supervisors = []
        compositors = []
        for entry in Path("/proc").iterdir():
            if not entry.name.isdecimal():
                continue
            try:
                argv = (entry / "cmdline").read_bytes().split(b"\0")
                if b"--config" not in argv or not any(arg.endswith(b"desktop-sandbox.py") for arg in argv):
                    continue
                config_file = Path(os.fsdecode(argv[argv.index(b"--config") + 1]))
                if not config_file.is_relative_to(self.lab.home):
                    continue
                supervisors.append(int(entry.name))
                if config_file.name.startswith("sandbox-desk-"):
                    compositors.append(int(entry.name))
            except (OSError, ValueError, IndexError):
                continue
        assert compositors and len(supervisors) >= 2, "The actual desktop supervisor process tree is missing"
        compositor = compositors[0]
        engines = [pid for pid in supervisors if pid != compositor]
        core_before = process_stat(self.lab.proc.pid)
        sample = await asyncio.to_thread(collect, compositor, engines, [compositor], phase, 10, 1)
        core_after = process_stat(self.lab.proc.pid)
        sample["core_cpu_ms"] = round(1000 * (core_after.cpu_ticks - core_before.cpu_ticks) / os.sysconf("SC_CLK_TCK"), 2)
        sample["core_rss_mib_before_after"] = [round(value / 1024 ** 2, 2) for value in (core_before.rss_bytes, core_after.rss_bytes)]
        sample["environment"] = "Cloud Linux lab; per-desktop cgroup limits unavailable; not R710 hardware"
        self.evidence["benchmarks"].append(sample)
        self.checked("Measured actual personal desktop process trees", {"phase": phase, "rss_mib": sample["rss_mib"], "cpu_cores": sample["cpu_cores"]})

    async def persistence(self, sid, second_sid):
        auth, _ = await self.catalog(sid)
        phone = self.phone
        await phone.rpc.close()
        await self.admin.close()
        self.admin = None
        # All paired clients are now disconnected; the daemon remains alive.
        assert self.lab.proc.poll() is None
        tabs = await self.value(auth, "browser_tabs")
        assert tabs, "The bot browser became unavailable when the user apps disconnected"
        await self.tool(auth, "inspect_desktop", {"max_width": 320})
        self.checked("Personal browser and computer tools continue with all paired clients disconnected")
        await asyncio.to_thread(self.lab.stop)
        self.lab.start()
        await self.lab.wait_ready()
        self.admin = await control(self.lab)
        rpc, device_id, _, _ = await pair_device(self.lab, self.admin, "Desktop acceptance protocol phone",
                                                {"kind": "phone", "platform": "android"}, sk=phone.sk)
        assert device_id == phone.device_id
        phone.rpc = rpc
        self.phone = phone
        await self.rpc("session.subscribe", {"session_ids": [sid]})
        sent = await self.rpc("session.send", {"session_id": sid, "text": PROMPT})
        assert sent.get("accepted")
        await self.ready(sid)
        assert await wait_for(lambda: any(item["ev"].get("kind") == "final"
                                         for item in self.admin.session_events(sid)), 60)
        auth, _ = await self.catalog(sid)
        await self.value(auth, "browser_navigate", {"url": "https://example.com/"})
        cookie = await self.value(auth, "browser_eval", {"js": "document.cookie"})
        assert "cindro_acceptance=persistent" in cookie.get("value", ""), cookie
        owner = Path(self.lab.home, ".local/share/jarvis/desktops/exec")
        assert (owner / "state/personal/home/acceptance-marker.txt").read_text() == "persistent-marker"
        assert b"Example Domain" in (owner / "downloads/personal/acceptance-example.html").read_bytes()
        history = await self.rpc("session.history", {"session_id": sid, "compact": True})
        assert any(item["ev"].get("kind") == "attachment" for item in history["events"])
        self.checked("Core restart preserves browser cookies, downloads, working files and inline screenshot history")

    async def model_workflow(self, sid, auth):
        approved = set()
        deadline = time.monotonic() + 1200
        allowed = {"computer_use__browser_eval", "computer_use__bg_start", "computer_use__app_launch",
                   "computer_use__key_press", "computer_use__type_text"}
        last_activity, previous_events = time.monotonic(), 0
        needed = {"computer_use__browser_navigate", "computer_use__browser_snapshot",
                  "computer_use__browser_type", "computer_use__browser_click", "computer_use__browser_select",
                  "computer_use__mouse_click", "computer_use__key_press", "computer_use__type_text",
                  "computer_use__browser_download", "computer_use__app_launch", "computer_use__share_desktop_screenshot"}

        def tool_names(events):
            completed = set()
            for item in events:
                if item.get("kind") != "tool_result" or item.get("ok") is not True or "computer_use__" not in item.get("name", ""):
                    continue
                try:
                    result = json.loads(item["output"])
                except (ValueError, TypeError, KeyError):
                    continue
                if not isinstance(result, dict) or result.get("isError") or result.get("error"):
                    continue
                payload = structured(result.get("content", []))
                if isinstance(payload, dict) and payload.get("error"):
                    continue
                completed.add("computer_use__" + item["name"].split("computer_use__", 1)[1])
            return completed

        while time.monotonic() < deadline:
            actions = await self.rpc("action.list", {"session_id": sid})
            for action in actions.get("actions", []):
                approval = action.get("approval_id")
                if action.get("status") != "awaiting_approval" or not approval or approval in approved:
                    continue
                tool = action.get("tool") or action.get("tool_name") or action.get("operation")
                # Disposable fixture signer handles only explicitly authorized
                # desktop fixture actions; no connector/host/authority grants.
                assert tool in allowed, ("Unexpected sensitive model operation", tool)
                reply = await self.phone.approve(approval, session_id=sid)
                assert "__error__" not in reply, reply
                approved.add(approval)
                print("Signed exact model fixture action:", tool, flush=True)
            events = [entry["ev"] for entry in self.admin.session_events(sid)]
            if len(events) != previous_events:
                last_activity, previous_events = time.monotonic(), len(events)
            pending = any(action.get("status") in {"awaiting_approval", "queued", "running", "executing"}
                          for action in actions.get("actions", []))
            if any(item.get("kind") == "final" for item in events) and not pending:
                if needed <= tool_names(events) or time.monotonic() - last_activity > 30:
                    break
            await asyncio.sleep(.5)
        else:
            raise AssertionError("Authenticated model workflow exceeded its acceptance deadline")
        used = tool_names(events)
        missing = needed - used
        self.evidence["model_tools_used"] = sorted(used)
        self.evidence["model_sensitive_approvals"] = len(approved)
        self.evidence["model_final"] = [item.get("text", "") for item in events if item.get("kind") == "final"]
        assert not missing, ("Model did not complete the required actual tool workflow", sorted(missing), self.evidence["model_final"])
        observed = await self.value(auth, "browser_eval", {"js": "({name:document.querySelector('#name')?.value,choice:document.querySelector('#choice')?.value,button:document.querySelector('#apply')?.textContent,native:window.cindroNativeInput===true})"})
        assert observed.get("value") == {"name": "CINDRO_VISUAL_MODEL", "choice": "two", "button": "Applied", "native": True}, observed
        self.evidence["model_observed_dom"] = observed["value"]
        owner = Path(self.lab.home, ".local/share/jarvis/desktops/exec")
        marker = owner / "state/personal/home/model-acceptance.txt"
        assert marker.read_text().strip() == "CINDRO_MODEL_TERMINAL_OK", "The model's sandbox terminal marker does not exist"
        download = owner / "downloads/personal/model-acceptance.html"
        assert b"Example Domain" in download.read_bytes(), "The model did not complete the actual permitted download"
        assert any(item.get("kind") == "attachment" and item.get("file_id") for item in events), "The model did not attach actual desktop pixels"
        self.checked("Authenticated Codex completed its actual computer-use tool workflow", sorted(used))

    async def close(self):
        if self.phone:
            await self.phone.rpc.close()
        if self.admin:
            await self.admin.close()


def make_lab(args):
    pass_keys = ("PATH", "LD_LIBRARY_PATH", "QT_PLUGIN_PATH", "CINDRO_DESKTOP_RUNTIME_ASSETS")
    environment = {key: os.environ[key] for key in pass_keys if key in os.environ}
    environment.update(CINDRO_DESKTOP_ALLOW_UNMANAGED_LAB="1",
                       CINDRO_DESKTOP_HOST_PROXY=os.environ.get("CINDRO_DESKTOP_HOST_PROXY", os.environ.get("HTTPS_PROXY", "")),
                       JARVIS_ROLE="server", JARVIS_ENGINE_DIR=str(ROOT / "computer-use"),
                       UV_PROJECT_ENVIRONMENT=str(ROOT / "computer-use" / ".venv"), UV_NO_SYNC="1")
    fixture = FIXTURE.replace('assert data.get("sandbox") == "read-only", data',
                             'assert data.get("sandbox") in ("read-only", "workspace-write"), data')
    codex = FAKE_CODEX_ECHO.rsplit("exit 0", 1)[0] + 'exec python3 "$HOME/bin/codex_app_server.py" "$@"\n'
    lab = Daemon(str(Path(args.jarvisd).resolve()), "cindro-personal-", fake_codex=codex, extra_env=environment)
    Path(lab.home, "bin", "codex_app_server.py").write_text(fixture)
    runtime = Path(lab.home, "run")
    runtime.mkdir(mode=0o700)
    lab.extra_env["XDG_RUNTIME_DIR"] = str(runtime)
    lab.extra_env["PATH"] = str(Path(lab.home, "bin")) + ":" + environment.get("PATH", os.environ["PATH"])
    if args.real_codex:
        Path(lab.home, "bin", "codex").unlink()
        lab.extra_env["CODEX_HOME"] = os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy",
                    "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"):
            if key in os.environ:
                lab.extra_env[key] = os.environ[key]
    return lab


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", default=find_jarvisd(None))
    parser.add_argument("--startup-only", action="store_true")
    parser.add_argument("--real-codex", action="store_true")
    parser.add_argument("--model-workflow", action="store_true")
    parser.add_argument("--benchmarks", action="store_true")
    parser.add_argument("--keep", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if not args.jarvisd:
        parser.error("a built jarvisd is required")
    if args.model_workflow and not args.real_codex:
        parser.error("--model-workflow requires --real-codex")
    lab = make_lab(args)
    acceptance = Acceptance(lab, args)

    async def main():
        lab.start()
        try:
            await lab.wait_ready()
            await acceptance.run()
        finally:
            await acceptance.close()

    print("Disposable acceptance data:", lab.home, flush=True)
    try:
        asyncio.run(main())
    except Exception as error:
        import traceback
        traceback.print_exc()
        ok(False, f"Personal desktop acceptance: {type(error).__name__}: {error}")
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(acceptance.evidence, indent=2) + "\n")
    raise SystemExit(finish(lab, args.keep))
