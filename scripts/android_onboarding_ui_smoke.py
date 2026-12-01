#!/usr/bin/env python3
"""Drive the real Android APK against an isolated Cindro daemon over adb reverse."""
from __future__ import annotations

import argparse
import asyncio
import re
import subprocess
import time
import xml.etree.ElementTree as ET

from onboarding_smoke import FIXTURE, history, start, until
from smoke_lib import Daemon, approval_phone, control, finish

APP = "com.cindro.app.debug"
PROMPT = "Please create a calendar specialist"
NORMAL_MESSAGE = "Check that this message appears once"
CONNECTORS = "Show the connector settings"
NAME = "Calendar Pilot"

# Exercise the session-scoped native MCP tool in the provider subprocess.
NATIVE = r'''
        if "Please create a calendar specialist" in actual or "Show the connector settings" in actual:
            import os
            import urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            url = option.split("=", 1)[1].strip('"')
            token = os.environ["CINDRO_GATEWAY_TOKEN"]

            def mcp(method, params):
                request = urllib.request.Request(url, data=json.dumps(
                    {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                    headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=20) as reply:
                    return json.load(reply)["result"]

            mcp("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                               "clientInfo": {"name": "android-ui-smoke", "version": "1"}})
            catalog = mcp("tools/list", {})
            tool = "team__configure_connectors"
            args = {}
            if "Please create a calendar specialist" in actual:
                tool = "team__propose_specialist"
                args = {"name": "Calendar Helper", "personality": "Thorough and attentive",
                        "responsibilities": "Organize meetings and check for scheduling conflicts"}
            assert any(entry["name"] == tool for entry in catalog["tools"])
            result_card = mcp("tools/call", {"name": tool, "arguments": args})
            assert not result_card.get("isError"), result_card
            response = "Review the card when you're ready."
'''


class Device:
    def __init__(self, adb):
        self.adb = adb
        self.last_labels = []

    async def run(self, *args):
        completed = await asyncio.to_thread(
            subprocess.run, [self.adb, *args], check=True, capture_output=True, timeout=35,
        )
        return completed.stdout

    async def screen(self):
        response = await self.run("shell", "uiautomator", "dump", "/sdcard/cindro-smoke.xml")
        if b"dumped to" not in response:
            return []
        xml = await self.run("exec-out", "cat", "/sdcard/cindro-smoke.xml")
        nodes = list(ET.fromstring(xml).iter("node"))
        self.last_labels = [self.label(node) for node in nodes if self.label(node)]
        return nodes

    @staticmethod
    def label(node):
        return node.attrib.get("text") or node.attrib.get("content-desc", "")

    async def wait(self, label, *, scroll=False, resource=False, timeout=55):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for node in await self.screen():
                if (node.attrib.get("resource-id") if resource else self.label(node)) == label:
                    return node
            if scroll:
                await self.run("shell", "input", "swipe", "340", "1060", "340", "490", "420")
            await asyncio.sleep(0.25)
        raise AssertionError(f"Missing Android control {label!r}. Visible labels: {self.last_labels}")

    async def tap(self, label, **options):
        node = await self.wait(label, **options)
        left, top, right, bottom = map(int, re.findall(r"\d+", node.attrib["bounds"]))
        await self.run("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))

    async def type(self, field, text, *, previous=""):
        await self.tap(field, resource=True)
        if previous:
            await self.run("shell", "input", "keyevent", "123", *["67"] * len(previous))
        await self.run("shell", "input", "text", text.replace(" ", "%s"))
        await self.run("shell", "input", "keyevent", "4")

    async def assert_one_message(self, text):
        await self.wait(text)
        bubbles = [node for node in await self.screen() if self.label(node) == text
                   and node.attrib.get("class") != "android.widget.EditText"]
        assert len(bubbles) == 1, (len(bubbles), self.last_labels)


async def test(d, device, apk):
    admin = await control(d)
    sid = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), 90)
    signer = await approval_phone(d, admin, "CI approval device")
    pair = await admin.call("devices.pair_start")

    await device.run("install", "-r", apk)
    await device.run("shell", "wm", "size", "720x1500")
    await device.run("shell", "wm", "density", "240")
    await device.run("shell", "settings", "put", "system", "show_touches", "0")
    await device.run("reverse", "tcp:8796", f"tcp:{d.dport}")
    await device.run("shell", "am", "start", "-n", f"{APP}/com.cindro.app.MainActivity")
    await device.type("pairing-code", pair["code"])
    await device.tap("Pair")
    for _ in range(5):
        await device.tap("Later")
        await asyncio.sleep(0.5)
    await device.tap("Open executive setup")
    await device.type("executive-setup-composer", PROMPT)
    await device.tap("Send")
    await device.wait("Proposed specialist", scroll=True)
    await device.type("proposal-bot-name", NAME, previous="Calendar Helper")
    await device.tap("Request hire approval", scroll=True)

    pending = await until(lambda: signer.rpc.call("approval.pending"),
                          lambda result: any(a["session_id"] == sid for a in result["approvals"]))
    proposal = next(a for a in pending["approvals"] if a["session_id"] == sid)
    await device.tap(proposal["question"])
    await device.wait("Approve with fingerprint")
    # A separately paired test device signs the real challenge. No biometric
    # enrollment or authenticator state of the Android client is emulated.
    accepted = await signer.approve(proposal["approval_id"], session_id=sid)
    assert "__error__" not in accepted, accepted
    await device.run("shell", "input", "keyevent", "4")
    await device.tap("Finish setup")

    await device.type("conversation-composer", NORMAL_MESSAGE)
    await device.tap("Send")
    await device.wait(f"Fixture fixture-a model response for {NORMAL_MESSAGE}. Prior detail: .")
    await device.assert_one_message(NORMAL_MESSAGE)
    rows = await history(admin, sid)
    assert sum(row["ev"].get("role") == "user" and row["ev"].get("text") == NORMAL_MESSAGE
               for row in rows) == 1, rows
    await device.type("conversation-composer", CONNECTORS)
    await device.tap("Send")
    await device.wait("Open connector settings")
    assert any(row["ev"].get("kind") == "chat_card" and row["ev"].get("card_type") == "connectors"
               for row in await history(admin, sid))

    await device.run("shell", "input", "keyevent", "4")
    await device.tap("Bots")
    await device.tap(NAME)
    await device.wait("conversation-composer", resource=True)
    await device.wait(NAME)
    bots = (await admin.call("bots.list"))["bots"]
    bot = next(bot for bot in bots if bot["name"] == NAME)
    standing = (await admin.call("bots.standing", {"id": bot["id"]}))["session_id"]
    assert standing and standing != sid
    greeting = "Open my calendar workspace"
    await device.type("conversation-composer", greeting)
    await device.tap("Send")
    await until(lambda: admin.call("session.history", {"session_id": standing}),
                lambda result: any(row["ev"].get("role") == "user" and row["ev"].get("text") == greeting
                                   for row in result.get("events", [])))
    print("Android rendered the native proposal, edited and hired the bot with signed approval, "
          "opened its permanent chat, and rendered one executive user bubble.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--apk", required=True)
    parser.add_argument("--adb", default="adb")
    args = parser.parse_args()

    async def run():
        fixture = FIXTURE.replace('        if "PROPOSE" in actual:', NATIVE + '        if "PROPOSE" in actual:')
        daemon = Daemon(args.jarvisd, "android-onboarding-", fake_codex=fixture)
        device = Device(args.adb)
        daemon.start()
        try:
            await daemon.wait_ready()
            await test(daemon, device, args.apk)
        finally:
            finish(daemon, False)

    asyncio.run(run())


if __name__ == "__main__":
    main()
