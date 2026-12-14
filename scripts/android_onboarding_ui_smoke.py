#!/usr/bin/env python3
"""Drive the real Android APK against an isolated Cindro daemon over adb reverse."""
from __future__ import annotations

import argparse
import asyncio
import json
import re
from pathlib import Path
import shutil
import subprocess
import time
import xml.etree.ElementTree as ET

from action_ui_smoke import REMINDER_BODY, REMINDER_TITLE, native_result, request_reminder, sign_reminder
from chat_widgets_smoke import mcp
from onboarding_smoke import NATIVE_CARD_FIXTURE, history, start, until
from smoke_lib import Daemon, approval_phone, control, wait_for

APP = "com.cindro.app.debug"
PROMPT = "Please create a calendar specialist"
NORMAL_MESSAGE = "Check that this message appears once"
CONNECTORS = "Show the connector settings"
NAME = "Calendar Pilot"
ORIGINAL_DUTIES = (
    "Organize meetings and check for scheduling conflicts, preserve focus blocks, "
    "and warn me when travel time makes consecutive meetings impractical."
)
ORIGINAL_PERSONALITY = (
    "Thorough and attentive. Explains changes in clear language, gives context when "
    "priorities conflict, and keeps a calm, approachable tone."
)
EDITED_DUTIES = "Protect focus time and preserve existing meetings.\nWarn me when travel time creates a conflict."
EDITED_PERSONALITY = "Write clearly and stay calm.\nExplain why a calendar conflict matters."
PREVIEW_TITLE = "Calendar at a glance"
PREVIEW_VALUE = "Two calendar events this week"


class Device:
    def __init__(self, adb, captures=None):
        self.adb = adb
        self.captures = captures
        self.last_labels = []
        self.last_xml = None
        if captures:
            captures.mkdir(parents=True, exist_ok=True)

    async def capture(self, name):
        if self.captures:
            data = await self.run("exec-out", "screencap", "-p")
            if data.startswith(b"\x89PNG\r\n\x1a\n"):
                (self.captures / f"{name}.png").write_bytes(data)

    async def run(self, *args):
        completed = await asyncio.to_thread(subprocess.run, [self.adb, *args],
                                            capture_output=True, timeout=35)
        if completed.returncode:
            details = (completed.stdout + completed.stderr).decode(errors="replace").strip()
            raise RuntimeError(f"adb {args[0]} failed: {details}")
        return completed.stdout

    async def screen(self):
        response = await self.run("shell", "uiautomator", "dump", "/sdcard/cindro-smoke.xml")
        if b"dumped to" not in response:
            return []
        xml = await self.run("exec-out", "cat", "/sdcard/cindro-smoke.xml")
        self.last_xml = xml
        nodes = list(ET.fromstring(xml).iter("node"))
        self.last_labels = [self.label(node) for node in nodes if self.label(node)]
        return nodes

    @staticmethod
    def label(node):
        return node.attrib.get("text") or node.attrib.get("content-desc", "")

    async def wait(self, label, *, scroll=False, resource=False, timeout=55):
        deadline = time.monotonic() + timeout
        # Scroll down until the list stops moving, then back up, and so on. A control that renders
        # late (an async card arriving mid-swipe) can land above the viewport; one-way swipes would
        # never bring it back.
        down = True
        previous = None
        while time.monotonic() < deadline:
            for node in await self.screen():
                if (node.attrib.get("resource-id") if resource else self.label(node)) == label:
                    return node
            if scroll:
                if previous is not None and self.last_labels == previous:
                    down = not down
                previous = list(self.last_labels)
                start, end = ("1060", "490") if down else ("490", "1060")
                await self.run("shell", "input", "swipe", "340", start, "340", end, "420")
            await asyncio.sleep(0.25)
        raise AssertionError(f"Missing Android control {label!r}. Visible labels: {self.last_labels}")

    async def tap(self, label, **options):
        await self.tap_node(await self.wait(label, **options))

    async def tap_node(self, node):
        left, top, right, bottom = map(int, re.findall(r"\d+", node.attrib["bounds"]))
        await self.run("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))

    async def wait_matching(self, description, predicate, *, timeout=25):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for node in await self.screen():
                if predicate(node):
                    return node
            await asyncio.sleep(0.25)
        raise AssertionError(f"Missing {description}. Visible labels: {self.last_labels}")

    async def type(self, field, text, *, previous=""):
        await self.tap(field, resource=True)
        if previous:
            await self.run("shell", "input", "keyevent", "123", *["67"] * len(previous))
        await self.input_text(field, text)
        await self.run("shell", "input", "keyevent", "4")

    async def input_text(self, field, text, *, prefix=""):
        # adb can finish injecting before Compose has consumed a long burst.
        # Synchronize bounded chunks with the actual EditText before dismissing
        # the IME or sending; otherwise the test submits a truncated prompt.
        for offset in range(0, len(text), 8):
            await self.run("shell", "input", "text", text[offset:offset + 8].replace(" ", "%s"))
            expected = prefix + text[:offset + 8]
            await self.wait_matching(f"complete input in {field}", lambda node:
                node.attrib.get("resource-id") == field and self.label(node) == expected)

    async def replace_description(self, field, original, updated):
        node = await self.wait(field, resource=True, scroll=True)
        assert self.label(node) == original, self.label(node)
        await self.tap_node(node)
        # The emulator's soft keyboard need not recognize injected Ctrl+A.
        # Clear both sides of the cursor using the EditText's native key handling.
        await self.run("shell", "input", "keyevent", *["67"] * len(original))   # DEL
        await self.run("shell", "input", "keyevent", *["112"] * len(original))  # FORWARD_DEL
        first, second = updated.split("\n")
        await self.input_text(field, first)
        await self.run("shell", "input", "keyevent", "66")
        await self.input_text(field, second, prefix=first + "\n")
        await self.run("shell", "input", "keyevent", "4")

    async def assert_one_message(self, text):
        await self.wait(text)
        bubbles = [node for node in await self.screen() if self.label(node) == text
                   and node.attrib.get("class") != "android.widget.EditText"]
        assert len(bubbles) == 1, (len(bubbles), self.last_labels)



async def open_settings(device, **options):
    """Settings lives in the More hub (4-tab nav): More, then its Settings row."""
    await device.tap("More", **options)
    await device.tap("Settings", scroll=True, **options)

async def verify_launcher_preview(admin, device, session_id):
    stage = "resolve the emulator's default launcher"
    try:
        resolved = await device.run(
            "shell", "cmd", "package", "resolve-activity", "--brief", "--user", "current",
            "-a", "android.intent.action.MAIN", "-c", "android.intent.category.HOME",
        )
        component = re.search(r"^([\w.]+)/[^\s]+$", resolved.decode(errors="replace"), re.MULTILINE)
        assert component, resolved.decode(errors="replace")
        launcher = component.group(1)
        print(f"Android launcher probe using {launcher}.")

        stage = "start the launcher and return to the same specialist chat"
        await device.run("shell", "input", "keyevent", "KEYCODE_HOME")
        await device.wait_matching("default launcher", lambda n: n.get("package") == launcher)
        await device.run("shell", "am", "start", "-W", "--activity-single-top", "-n",
                         f"{APP}/com.cindro.app.MainActivity")
        await device.wait(NAME)
        await device.wait("conversation-composer", resource=True)

        stage = "publish the display-only widget through the specialist's Core MCP session"
        authority = await admin.call("mcp.gateway.token", {"session_id": session_id})
        status, response = await mcp(authority, "tools/call", {
            "name": "render_widget", "arguments": {
                "id": "android-launcher-preview-smoke", "title": PREVIEW_TITLE,
                "spec": {"type": "text", "text": PREVIEW_VALUE},
            },
        })
        tool = response.get("result", {})
        assert status == 200 and not tool.get("isError"), response
        widget = json.loads(tool["content"][0]["text"])
        assert widget.get("published") is True, widget
        assert any(row["ev"].get("card_id") == widget["card_id"] and row["ev"].get("title") == PREVIEW_TITLE
                   for row in await history(admin, session_id)), widget

        stage = "review the exact read-only preview and its privacy consent"
        await device.wait(PREVIEW_VALUE, scroll=True)
        await device.tap("Pin preview", scroll=True)
        await device.wait("Pin a read-only preview?")
        await device.wait_matching(
            "home-screen privacy disclosure",
            lambda n: n.get("package") == APP and
                "Anyone who can see your home screen can read this copy." in device.label(n),
        )
        await device.wait_matching(
            "consent containing the exact preview value",
            lambda n: n.get("package") == APP and PREVIEW_VALUE in device.label(n),
        )
        await device.capture("08-widget-pin-consent")

        stage = "confirm placement in the native launcher"
        await device.tap("Save preview")
        add_labels = {"add to home screen", "add automatically", "add widget", "add"}
        add_ids = {"add_button", "button_add", "add_automatically", "add_to_home_screen", "button_positive"}

        def is_add_button(node):
            return (
                node.get("package") == launcher and node.get("clickable") == "true" and
                (device.label(node).strip().casefold() in add_labels or
                 node.get("resource-id", "").rsplit("/", 1)[-1] in add_ids)
            )

        add = await device.wait_matching("launcher Add confirmation", is_add_button, timeout=35)
        await device.capture("09-native-pin-confirmation")
        await device.tap_node(add)
        await device.wait_matching(
            "confirmation closing after Add",
            lambda n: (n.get("package") == APP and n.get("resource-id") == "conversation-composer") or
                (n.get("package") == launcher and n.get("resource-id", "").endswith(":id/workspace")),
        )

        stage = "find the bound widget on the home screen"
        await device.run("shell", "input", "keyevent", "KEYCODE_HOME")

        def shows_preview(node):
            desc = node.get("content-desc", "")
            return (
                node.get("package") in {launcher, APP} and PREVIEW_TITLE in desc and PREVIEW_VALUE in desc and
                "Open conversation in Cindro" in desc
            )

        # Automatic placement may choose the next empty page on the default
        # Pixel launcher. Search the current page before paging through it.
        tile = None
        for page in range(4):
            try:
                tile = await device.wait_matching("placed widget with its exact accessible preview", shows_preview,
                                                  timeout=12 if page == 0 else 5)
                break
            except AssertionError:
                if page == 3:
                    raise
                await device.run("shell", "input", "swipe", "600", "800", "120", "800", "350")
        assert tile is not None
        await device.capture("10-launcher-pinned-preview")

        stage = "tap the launcher widget and verify its original read-only transcript"
        await device.tap_node(tile)
        await device.wait_matching(
            "read-only transcript header in Cindro",
            lambda n: n.get("package") == APP and device.label(n) == "Past transcript",
        )
        await device.wait(PREVIEW_VALUE, scroll=True)
        assert not any(n.get("resource-id") == "conversation-composer" for n in await device.screen())
        await device.capture("11-preview-origin-transcript")
        print("Android placed the consented preview through its launcher and opened the original read-only transcript.")
    except Exception as error:
        if device.captures and device.last_xml:
            (device.captures / "launcher-preview-failure-ui.xml").write_bytes(device.last_xml)
        raise AssertionError(f"Android launcher acceptance failed while trying to {stage}: {error}") from error


async def verify_approved_reminder(admin, device, signer, session_id):
    # The disposable emulator skipped the optional notification permission step.
    await device.run("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS")

    async def listener_started():
        services = await device.run("shell", "dumpsys", "activity", "services", APP)
        return any(b"com.cindro.app.net.JarvisConnectionService" in entry and b"isForeground=true" in entry
                   for entry in services.split(b"ServiceRecord{"))

    assert await wait_for(listener_started, 12, step=0.5), "The Cindro notification listener did not start after pairing."
    await device.tap("Inbox")
    await device.tap("Action history")
    action = await request_reminder(admin, session_id)
    await device.wait("Waiting for your approval")
    await device.wait("Bot can continue · save the outcome without waking it")
    await device.capture("12-reminder-awaiting-approval")
    await device.tap("Review approval", scroll=True)
    await device.wait("Approve with fingerprint", scroll=True)
    await device.capture("13-reminder-native-approval")

    completed = await sign_reminder(admin, signer, session_id, action)
    await device.wait("Completed", scroll=True)
    assert not any(device.label(node) == "Approve with fingerprint" for node in await device.screen())
    await device.run("shell", "input", "keyevent", "4")
    await device.wait("Action history")
    await device.wait("Completed")
    await device.capture("14-reminder-completed")

    def reminder_reached_device_channel():
        for frame in signer.rpc.events:
            data = frame.get("data", {})
            if (frame.get("event") == "notify.event" and data.get("kind") == "reminder"
                    and data.get("payload", {}).get("schedule_id") == completed["result"]["id"]
                    and data.get("title") == REMINDER_TITLE and data.get("body") == REMINDER_BODY):
                return True
        return False

    assert await wait_for(reminder_reached_device_channel, 40), "Core did not deliver the scheduled reminder to paired devices."
    await device.run("shell", "cmd", "statusbar", "expand-notifications")
    try:
        await device.wait_matching("reminder title in the Android notification shade",
                                   lambda node: REMINDER_TITLE in device.label(node), timeout=55)
        await device.wait_matching("reminder body in the Android notification shade",
                                   lambda node: REMINDER_BODY in device.label(node), timeout=10)
        await device.capture("15-reminder-notification")
    except AssertionError:
        await device.capture("15-reminder-notification-missing")
        raise
    finally:
        await device.run("shell", "cmd", "statusbar", "collapse")
    print("Android showed signed approval, live action completion, and the delivered Android notification.")


async def verify_auto_permissions(admin, device, signer):
    grant_id = "G-android-ui-smoke"
    tool = "checkin.create"
    target = "schedule:exec"
    mode = await admin.call("policy.mode.set", {"mode": "Auto"})
    grant = await admin.call("grants.add", {"id": grant_id, "actor": "exec", "tool": tool, "target": target})
    assert "__error__" not in mode and grant.get("state") == "needs_approval", (mode, grant)
    listed = await admin.call("grants.list")
    assert not any(row.get("id") == grant_id for row in listed["standing"]), listed
    accepted = await signer.approve(grant["approval_id"])
    assert "__error__" not in accepted, accepted
    await until(lambda: admin.call("grants.list"),
                lambda reply: any(row.get("id") == grant_id for row in reply.get("standing", [])))

    await open_settings(device)
    await device.tap("Security & Permissions", scroll=True)
    await device.wait("Global mode · Auto-review", scroll=True)
    await device.wait("Reviewer · unconfigured", scroll=True)
    await device.tap("Overview", scroll=True)
    await device.tap("Advanced authorizations")
    await device.wait("Standing authorizations", scroll=True)
    await device.wait("Revoke", scroll=True)
    await device.capture("16-auto-mode-standing-permissions")
    await device.tap("Revoke", scroll=True)
    await device.wait("Revoke standing permission?")
    await device.tap("Revoke")
    await device.wait("No standing permissions.", scroll=True)
    listed = await admin.call("grants.list")
    assert not any(row.get("id") == grant_id for row in listed["standing"]), listed
    await device.tap("Back")
    print("Android showed the active Auto mode and judge state and revoked an exact standing permission.")


async def verify_teammate_message(admin, device, sender_session, sender_name, recipient_id, recipient_session):
    message = "Teammate update <b>literal text</b>"
    result = await native_result(admin, sender_session, "inbox_send", {
        "to": recipient_id, "body": message, "wake": "normal",
    })
    assert not result.get("approval_required"), result
    await until(lambda: admin.call("session.history", {"session_id": recipient_session}),
                lambda reply: any(row["ev"].get("role") == "teammate" and row["ev"].get("text") == message
                                  and row["ev"].get("sender_name") == sender_name for row in reply.get("events", [])))
    await device.wait(message, scroll=True)
    # The bubble's who-line reads "<name> · <time>" (redesign); match the name part.
    await device.wait_matching(f"who-line for {sender_name!r}",
                               lambda node: device.label(node).split(" · ")[0] == sender_name)
    await device.capture("17-teammate-message")
    print("Android rendered the teammate's identity and literal message in the specialist's permanent conversation.")


async def test(d, device, apk):
    admin = await control(d)
    sid = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), 90)
    signer = await approval_phone(d, admin, "CI approval device")
    pair = await admin.call("devices.pair_start")

    await device.run("shell", "settings", "put", "secure", "anr_show_background", "0")
    await device.run("shell", "wm", "size", "720x1500")
    await device.run("shell", "wm", "density", "240")
    await device.run("shell", "settings", "put", "secure", "show_ime_with_hard_keyboard", "1")
    await device.run("shell", "am", "force-stop", "com.google.android.apps.nexuslauncher")
    await device.run("install", "-r", apk)
    await device.run("reverse", "tcp:8796", f"tcp:{d.dport}")
    activity = await device.run("shell", "am", "start", "-W", "-n", f"{APP}/com.cindro.app.MainActivity")
    assert b"Status: ok" in activity, activity.decode(errors="replace")
    await device.wait("Scan pairing code")
    await device.capture("01-pairing")
    await device.tap("Enter pairing details manually")
    await device.wait("pairing-code", resource=True)
    await device.type("pairing-code", pair["code"])
    await device.tap("Pair")
    for _ in range(5):
        await device.tap("Later")
        await asyncio.sleep(0.5)
    await device.tap("Open executive setup")
    await device.wait("executive-setup-composer", resource=True)
    await device.capture("02-executive-setup")
    recording = None
    if device.captures:
        recording = subprocess.Popen([device.adb, "shell", "screenrecord", "--time-limit", "35",
                                      "--size", "720x1488", "/sdcard/cindro-onboarding-review.mp4"])
    await device.type("executive-setup-composer", PROMPT)
    await device.tap("Send")
    await device.wait("Proposed specialist", scroll=True)
    await device.capture("03-specialist-proposal")
    await device.wait("proposal-bot-name", resource=True, scroll=True)
    await device.type("proposal-bot-name", NAME, previous="Calendar Helper")
    await device.replace_description("proposal-bot-responsibilities", ORIGINAL_DUTIES, EDITED_DUTIES)
    await device.replace_description("proposal-bot-personality", ORIGINAL_PERSONALITY, EDITED_PERSONALITY)
    await device.capture("03a-specialist-multiline-edits")
    await device.tap("Request hire approval", scroll=True)

    pending = await until(lambda: signer.rpc.call("approval.pending"),
                          lambda result: any(a["session_id"] == sid for a in result["approvals"]))
    proposal = next(a for a in pending["approvals"] if a["session_id"] == sid)
    await device.tap(proposal["question"])
    await device.wait("Approve with fingerprint")
    await device.capture("04-signed-approval")
    # A separately paired test device signs the real challenge. No biometric
    # enrollment or authenticator state of the Android client is emulated.
    accepted = await signer.approve(proposal["approval_id"], session_id=sid)
    assert "__error__" not in accepted, accepted
    reviewed = await until(lambda: admin.call("onboarding.get"),
                           lambda state: any(card.get("kind") == "bot" and card.get("status") == "applied"
                                             for card in state.get("cards", {}).values()))
    bot_card = next(card for card in reviewed["cards"].values()
                    if card.get("kind") == "bot" and card.get("status") == "applied")
    assert bot_card["responsibilities"] == EDITED_DUTIES, bot_card["responsibilities"]
    assert bot_card["personality"] == EDITED_PERSONALITY, bot_card["personality"]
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
    await device.capture("05-connector-card")
    assert any(row["ev"].get("kind") == "chat_card" and row["ev"].get("card_type") == "connectors"
               for row in await history(admin, sid))
    await device.tap("Open connector settings")
    await device.wait("Google")
    await device.capture("06-connected-accounts")
    await device.run("shell", "input", "keyevent", "4")

    await device.run("shell", "input", "keyevent", "4")
    await open_settings(device)
    await device.tap("Bot desktops", scroll=True)
    await device.wait("This Core does not enforce desktop limits.")
    await device.capture("06a-desktop-limits")
    await device.run("shell", "input", "keyevent", "4")

    workspace = (await admin.call("workspace.list", {"bot": "exec"}))["roots"][0]
    workspace_file = Path(workspace["server_path"]) / "onboarding-workspace-smoke.txt"
    workspace_file.write_text("Disposable workspace document", encoding="utf-8")
    await device.tap("Files", scroll=True)
    await device.tap(workspace["name"], scroll=True)
    await device.wait(workspace_file.name)
    workspace_file.unlink()
    await device.tap("Download")
    await device.wait("This file or folder is no longer available. Try refreshing.")
    await device.capture("06b-workspace-file-unavailable")
    await device.run("shell", "input", "keyevent", "4")

    await verify_approved_reminder(admin, device, signer, sid)
    await verify_auto_permissions(admin, device, signer)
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
    await device.capture("07-specialist-conversation")
    executive = next(bot for bot in bots if bot["id"] == "exec")
    await verify_teammate_message(admin, device, sid, executive["name"], bot["id"], standing)
    if recording:
        await asyncio.to_thread(recording.wait, 40)
        if recording.returncode == 0:
            await device.run("pull", "/sdcard/cindro-onboarding-review.mp4", str(device.captures / "onboarding-review.mp4"))
    print("Android rendered the native proposal, edited and hired the bot with signed approval, "
          "opened its permanent chat, and rendered one executive user bubble.")
    await verify_launcher_preview(admin, device, standing)

    # The installed APK must post the scheduled alert into Android's own
    # notification shade, even when its conversation is off-screen.
    await device.run("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS")
    async def background_service():
        dump = await device.run("shell", "dumpsys", "activity", "services", APP)
        return {"running": b"ServiceRecord{" in dump and b"JarvisConnectionService" in dump}

    await until(background_service, lambda state: state["running"], timeout=10)
    await device.run("shell", "input", "keyevent", "KEYCODE_HOME")
    title = "Tea reminder"
    body = "Time to check the kettle."
    policy = await admin.call("policy.mode.set", {"mode": "Ask"})
    assert "__error__" not in policy, policy
    pending = await native_result(admin, sid, "schedule_reminder", {
        "name": title, "when": "in 12 seconds", "prompt": body, "tz": "America/Chicago",
    })
    assert pending.get("status") == "awaiting_approval" and pending.get("continuation") == "silent", pending
    completed = await sign_reminder(admin, signer, sid, pending)
    schedule_id = completed["result"]["id"]

    await until(lambda: admin.call("notify.list"), lambda result: any(
        n.get("kind") == "reminder" and n.get("title") == title and n.get("body") == body
        and n.get("payload", {}).get("schedule_id") == schedule_id
        for n in result.get("notifications", [])), timeout=45)
    await device.run("shell", "cmd", "statusbar", "expand-notifications")
    try:
        await device.wait_matching("background reminder title in the Android notification shade",
                                   lambda node: title in device.label(node), timeout=30)
        await device.wait_matching("background reminder body in the Android notification shade",
                                   lambda node: body in device.label(node), timeout=10)
        await device.capture("18-background-reminder-notification")
    except AssertionError:
        await device.capture("18-background-reminder-notification-missing")
        raise
    finally:
        await device.run("shell", "cmd", "statusbar", "collapse")
    print("Android's notification shade displayed the reminder after signed approval and its scheduled deadline.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--apk", required=True)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--captures", type=Path, help="write Android screenshots and a short recording here")
    args = parser.parse_args()

    async def run():
        fixture = NATIVE_CARD_FIXTURE.replace(
            "Organize meetings and check for scheduling conflicts", ORIGINAL_DUTIES,
        ).replace("Thorough and attentive", ORIGINAL_PERSONALITY)
        daemon = Daemon(args.jarvisd, "android-onboarding-", fake_codex=fixture)
        device = Device(args.adb, args.captures)
        daemon.start()
        try:
            await daemon.wait_ready()
            await test(daemon, device, args.apk)
        except Exception:
            try:
                await device.capture("failure")
                crash = await device.run("logcat", "-b", "crash", "-d", "-t", "70")
                if crash:
                    print(crash.decode(errors="replace"))
            except (RuntimeError, subprocess.TimeoutExpired):
                pass
            raise
        finally:
            daemon.stop()
            daemon.log.close()
            shutil.rmtree(daemon.home)

    asyncio.run(run())


if __name__ == "__main__":
    main()
