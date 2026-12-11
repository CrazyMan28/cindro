#!/usr/bin/env python3
"""Production Android APK + disposable real Core security settings acceptance.

The optional --container executes Core in an existing build container and relays
only host-loopback test connections over docker exec stdio. No Core listen
addresses, container publishing, personal devices or production state change.
The separate approval phone is an explicit test fixture; reviewer inference is
not configured. This does not attest hardware signing or release-key continuity.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import sys
import time

from android_onboarding_ui_smoke import Device, APP
from smoke_lib import Daemon, approval_phone, control, wait_for

REPO = Path(__file__).resolve().parents[1]
RELAY = """import socket,os,select,sys
s=socket.create_connection(('127.0.0.1',int(sys.argv[1])))
while True:
 r,_,_=select.select([s,0],[],[])
 if s in r:
  data=s.recv(65536)
  if not data:break
  os.write(1,data)
 if 0 in r:
  data=os.read(0,65536)
  if not data:break
  s.sendall(data)
"""


class ContainerCore(Daemon):
    def __init__(self, binary, container):
        parent = REPO / "build/mobile-security-tests"
        parent.mkdir(parents=True, exist_ok=True)
        super().__init__(binary, "core-", home_parent=parent)
        self.container = container
        self.proxies = []

    def docker(self): return ["docker", "exec", "-i", "--user", f"{os.getuid()}:{os.getgid()}", self.container]

    def start(self):
        environment = [f"{key}={value}" for key, value in self.env().items()]
        command = self.docker() + ["env", *environment, "sh", "-c", 'echo $$ > "$HOME/core.pid"; exec "$1"', "core", self.binary]
        self.proc = subprocess.Popen(command, stdout=self.log, stderr=subprocess.STDOUT)

    def stop(self):
        pidfile = Path(self.home) / "core.pid"
        if self.proc and self.proc.poll() is None and pidfile.exists():
            pid = pidfile.read_text().strip()
            if pid.isdecimal(): subprocess.run(self.docker() + ["kill", "-TERM", pid], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
            try: self.proc.wait(15)
            except subprocess.TimeoutExpired:
                subprocess.run(self.docker() + ["kill", "-KILL", pid], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
                self.proc.wait(5)

    async def relay(self, reader, writer, port):
        process = await asyncio.create_subprocess_exec(*self.docker(), "python3", "-u", "-c", RELAY, str(port),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        async def pump(source, sink):
            try:
                while data := await source.read(65536): sink.write(data); await sink.drain()
            except (ConnectionError, BrokenPipeError): pass
        tasks = [asyncio.create_task(pump(reader, process.stdin)), asyncio.create_task(pump(process.stdout, writer))]
        try: await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks: task.cancel()
            process.stdin.close(); writer.close()
            try: await asyncio.wait_for(process.wait(), 5)
            except asyncio.TimeoutError: process.kill(); await process.wait()

    async def open_proxies(self):
        for port in (self.cport, self.dport):
            self.proxies.append(await asyncio.start_server(lambda r, w, port=port: self.relay(r, w, port), "127.0.0.1", port))

    async def close_proxies(self):
        for server in self.proxies: server.close(); await server.wait_closed()


class SlowDevice(Device):
    def __init__(self, adb, captures, serial):
        super().__init__(adb, captures)
        self.serial = serial

    async def run(self, *args):
        timeout = 240 if args and args[0] in ("install", "uninstall") else 120
        result = await asyncio.to_thread(subprocess.run, [self.adb, "-s", self.serial, *args], capture_output=True, timeout=timeout)
        if result.returncode: raise RuntimeError(f"adb {args[0]} failed: {(result.stdout + result.stderr).decode(errors='replace')}")
        return result.stdout

    async def capture(self, name):
        data = await self.run("exec-out", "screencap", "-p")
        assert data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24, "Android did not return a PNG screenshot"
        width, height = struct.unpack(">II", data[16:24])
        assert width > 0 and height > 0, "Android display is not ready"
        (self.captures / f"{name}.png").write_bytes(data)
        print(f"Captured {name} ({width}x{height})", flush=True)


async def keyboard(device, label, value):
    await device.tap(label, scroll=True)
    for offset in range(0, len(value), 8):
        await device.run("shell", "input", "text", value[offset:offset + 8].replace(" ", "%s"))
        expected = value[:offset + 8]
        await device.wait_matching("complete rule text", lambda node:
            node.attrib.get("class") == "android.widget.EditText" and device.label(node) == expected, timeout=120)
    await device.run("shell", "input", "keyevent", "4")


async def tap_enabled(device, label, *, scroll=False, timeout=120):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        matches = [node for node in await device.screen() if device.label(node) == label]
        ready = next((node for node in matches if node.attrib.get("enabled") == "true"), None)
        if ready is not None:
            await device.tap_node(ready)
            return
        # A preview can expand after Save first appears. Recover its current
        # visible position instead of waiting on a previously found node.
        if not matches and scroll:
            await device.run("shell", "input", "swipe", "340", "1060", "340", "490", "420")
        await asyncio.sleep(0.25)
    raise AssertionError(f"Missing enabled Android control {label!r}. Visible labels: {device.last_labels}")


async def scroll_to_top(device):
    for _ in range(4):
        await device.run("shell", "input", "swipe", "350", "350", "350", "1300", "200")


async def wait_after_recreation(device, label, *, scroll=False, timeout=120):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        nodes = await device.screen()
        labels = {device.label(node) for node in nodes}
        # The existing permission introduction was deferred with Later. Android
        # can show its notification permission prompt on the retained-data
        # relaunch or display/font recreation. Decline only this exact prompt
        # on the disposable emulator before requiring the original UI control.
        if "Allow Cindro to send you notifications?" in labels:
            decline = next((node for node in nodes if device.label(node) == "Don’t allow"
                            and node.attrib.get("enabled") == "true"), None)
            if decline is not None:
                await device.tap_node(decline)
                print("Declined the exact emulator notification prompt during app recreation", flush=True)
        else:
            control = next((node for node in nodes if device.label(node) == label
                            and node.attrib.get("enabled") == "true"), None)
            if control is not None:
                return control
            if scroll:
                await device.run("shell", "input", "swipe", "340", "1060", "340", "490", "420")
        await asyncio.sleep(0.25)
    raise AssertionError(f"Missing Android control {label!r} after app recreation. Visible labels: {device.last_labels}")


async def section(device, current, selected):
    await scroll_to_top(device)
    await device.tap(current)
    await device.tap(selected)


async def test(core, device, apk, captures, reset_app=False):
    admin = await control(core)
    signer = await approval_phone(core, admin, "Isolated mobile UI approval fixture")
    try:
        pair = await admin.call("devices.pair_start")
        await device.run("shell", "wm", "size", "720x1500")
        await device.run("shell", "wm", "density", "240")
        await device.run("shell", "settings", "put", "system", "font_scale", "1.0")
        await device.run("install", "-r", apk)
        if reset_app:
            # Explicitly requested only for a disposable test emulator. Later
            # same-key reinstall deliberately preserves the paired app data.
            await device.run("shell", "pm", "clear", APP)
        print("Installed production debug APK on the disposable emulator", flush=True)
        await device.run("reverse", "tcp:8796", f"tcp:{core.dport}")
        await device.run("shell", "am", "start", "-W", "-n", f"{APP}/com.cindro.app.MainActivity")
        await device.wait("Scan pairing code", timeout=180)
        await device.tap("Enter pairing details manually")
        await device.type("pairing-code", pair["code"])
        await device.tap("Pair")
        # Complete the pre-existing phone permission introduction without
        # changing OS permissions or implementing conversational onboarding.
        for _ in range(5):
            await device.tap("Later", timeout=120)
            await asyncio.sleep(0.5)
        await device.tap("Open executive setup", timeout=120)
        await device.run("shell", "input", "keyevent", "4")
        await device.tap("More", timeout=120)
        await device.tap("Settings", scroll=True)
        await device.tap("Security & Permissions", scroll=True)
        await device.wait("Global mode · Auto-review", scroll=True, timeout=120)
        await device.wait("Security configuration needs attention", scroll=True)
        await device.capture("android-overview-auto-inactive")

        await device.tap("Ask", scroll=True)
        state = await wait_for(lambda: mode_is(admin, "Ask"), 30)
        assert state, "The Android mode selection did not change Core"
        await device.wait("Global mode · Ask", scroll=True)
        await device.capture("android-overview-ask")
        await section(device, "Overview", "Rules")
        await device.tap("Add always ask rule", scroll=True)
        await keyboard(device, "Describe the rule", "Ask me before merging pull requests.")
        await device.tap("Preview interpretation", scroll=True)
        await tap_enabled(device, "Save rule", scroll=True)
        # ADB confirms input injection before Compose's coroutine and the Core
        # write finish. Require the exact persisted rule, as for mode changes.
        saved = await wait_for(lambda: rule_is(admin, "Ask me before merging pull requests.", "ask"), 30)
        assert saved, "Core did not persist the exact Android rule text and category after Save"
        await device.wait("Ask me before merging pull requests.", scroll=True)
        await device.capture("android-natural-language-rule")

        # These are real Core decisions. They are inspection probes, never
        # dispatches of an unapproved merge or writes to a real repository.
        decision = await admin.call("policy.decide", {"action": {"tool": "github.merge", "target": "repo:mobile-smoke", "args": {}}})
        assert "__error__" not in decision, decision
        await section(device, "Rules", "Activity")
        # Activity is an explicit snapshot. Reload after the external Core probe
        # before asserting its exact decision row in the Android UI.
        await tap_enabled(device, "Refresh runtime configuration", scroll=True)
        await scroll_to_top(device)
        await device.wait("Ask · github.merge", scroll=True)
        await device.capture("android-real-security-activity")

        # Persistence comes from Core, not a locally cached preference.
        await admin.call("policy.mode.set", {"mode": "Read-only"})
        await admin.close()
        core.stop(); core.start(); await core.wait_ready()
        admin = await control(core)
        assert (await admin.call("security.overview"))["global_mode"] == "Read-only"
        await device.run("shell", "am", "force-stop", APP)
        await device.run("install", "-r", apk)  # same-key local reinstall; not a release-signing assertion
        await device.run("shell", "am", "start", "-W", "-n", f"{APP}/com.cindro.app.MainActivity")
        await device.tap_node(await wait_after_recreation(device, "More"))
        await device.tap("Settings", scroll=True)
        await device.tap("Security & Permissions", scroll=True)
        await device.wait("Global mode · Read-only", scroll=True, timeout=120)
        await device.capture("android-persisted-after-core-and-app-restart")
        await device.run("shell", "settings", "put", "system", "font_scale", "1.5")
        await device.run("shell", "wm", "size", "540x1200")
        # Display/font changes can recreate the Activity. Require the persisted
        # Core state again instead of capturing a splash or intermediate frame.
        await wait_after_recreation(device, "Global mode · Read-only", scroll=True, timeout=120)
        await device.capture("android-narrow-large-text")
        result = {"result": "pass", "checks": ["APK installation", "real Core mode mutation", "truthful inactive reviewer diagnostics", "natural-language preview and persisted rule", "actual policy decision history", "Core restart persistence", "same-key app reinstall preserves pairing", "narrow window and large text rendering"], "limitations": ["No physical biometric/Secure Enclave hardware", "No vendor inference", "Same-key debug reinstall does not establish published-release signing continuity"]}
        (captures / "android-security-results.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result), flush=True)
    finally:
        await signer.rpc.close()
        await admin.close()


async def rule_is(admin, text, category):
    result = await admin.call("constitution.list")
    assert "__error__" not in result, result
    return next((rule for rule in result["rules"]
                 if rule.get("text") == text and rule.get("category") == category), None)


async def mode_is(admin, value):
    current = await admin.call("security.overview")
    assert "__error__" not in current, current
    return current if current.get("global_mode") == value else None


async def main(args):
    args.captures.mkdir(parents=True, exist_ok=True)
    core = ContainerCore(args.jarvisd, args.container) if args.container else Daemon(args.jarvisd, "mobile-security-")
    device = SlowDevice(args.adb, args.captures, args.serial)
    try:
        if args.container: await core.open_proxies()
        core.start(); await core.wait_ready(timeout=90)
        await test(core, device, args.apk, args.captures, args.reset_app)
    except Exception:
        try: await device.capture("android-failure")
        except Exception: pass
        raise
    finally:
        core.stop()
        if args.container: await core.close_proxies()
        core.log.close()
        if args.keep_home: print("Disposable test home retained at " + core.home)
        else: shutil.rmtree(core.home)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--container", help="existing build container with the repository mounted at the same path")
    parser.add_argument("--apk", required=True)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial", default="emulator-5554", help="disposable Android emulator serial; physical devices are not supported")
    parser.add_argument("--captures", type=Path, default=REPO / "docs/security-overhaul/evidence/mobile-web")
    parser.add_argument("--keep-home", action="store_true")
    parser.add_argument("--reset-app", action="store_true", help="clear only this debug app's state on the disposable test emulator before pairing")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial): parser.error("This acceptance test only supports a disposable emulator serial")
    asyncio.run(main(args))
