#!/usr/bin/env python3
"""Integrated security settings checks against a disposable real Core.

Exercises authenticated admin, restricted engine and paired phone RPCs, the
actual ConstitutionStore and policy history, redaction and restart persistence.
No vendor inference, personal device or production deployment is involved.
"""
from __future__ import annotations

import asyncio
import os
from pathlib import Path
import shlex
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main


def error(result):
    return (result.get("__error__") or {}).get("code", "")


async def smoke(d):
    admin = await control(d)
    engine = await control(d, d.engine_token())
    phone = None
    try:
        initial = await admin.call("security.diagnostics")
        ok(initial.get("global_mode") == "Auto" and initial.get("operational") is False,
           "Auto without an active reviewer is truthfully non-operational", initial.get("issues"))
        ok(any(x.get("code") == "reviewer_inactive" for x in initial.get("issues", [])),
           "diagnostics provide a direct reviewer recovery issue")
        for method in ("security.overview", "security.diagnostics", "security.activity",
                       "policy.mode.set", "constitution.set", "judge.eval.run", "judge.promote"):
            result = await engine.call(method, {"mode": "Run Everything"})
            ok(error(result) == "forbidden", f"engine cannot invoke user security control {method}")

        private_session = await admin.call("session.create", {"profile": "coder", "brain": "codex",
            "title": "Private passive event regression"})
        await admin.call("session.send", {"session_id": private_session.get("session_id"),
            "text": "Private conversation text must never reach a shared Engine socket."})
        await asyncio.sleep(0.2)
        ok(not engine.events, "a connected metadata-only engine receives no private session, title or configuration broadcasts")
        await admin.call("session.cancel", {"session_id": private_session.get("session_id")})

        # New reviewer credentials are isolated from every acting provider pool.
        for provider in ("openai", "anthropic", "gemini"):
            saved_profile = await admin.call("judge.profile.set", {"profile": {"provider": provider, "model": "fixture-model"},
                "api_key": "fixture-reviewer-only-credential"})
            keys = (await admin.call("settings.get")).get("api_keys_set", {})
            ok(keys.get(provider) is not True and saved_profile.get("health", {}).get("state") == "untested",
               f"saving a {provider} reviewer key never configures the acting provider credential pool")
        await admin.call("judge.profile.set", {"clear": True})
        bot = (await admin.call("bots.hire", {"bot": {"name": "Plan diagnostics fixture"}})).get("bot", {})
        await admin.call("settings.set", {"patch": {"agent_mode": "plan"}})
        modes = await admin.call("policy.mode.get")
        plan_bot = next((x for x in modes.get("bots", []) if x.get("id") == bot.get("id")), {})
        diagnostics = await admin.call("security.diagnostics")
        ok(plan_bot.get("effective_mode") == "Plan" and plan_bot.get("restriction_reason") and
           any(x.get("code") == "task_plan" for x in diagnostics.get("issues", [])),
           "retained Plan task strategy is visible in actual effective modes and recovery diagnostics")
        await admin.call("settings.set", {"patch": {"agent_mode": "coworker"}})

        await admin.call("policy.mode.set", {"mode": "Read-only"})
        for method in ("phone.mcp", "file.push", "file.get", "schedule.create", "schedule.update", "schedule.run_now",
                       "schedule.remove", "schedule.webhook_token", "checkin.create", "checkin.update",
                       "checkin.remove", "queue.add", "session.list", "session.history", "session.search", "session.create",
                       "session.send", "memory.search", "history.expand", "context.budget", "agents.create", "agents.remove",
                       "agents.dispatch", "mode.enter", "connector.query", "connector.action", "proxmox.send_directive",
                       "proxmox.status", "vault.login", "vault.list", "browser.profile.acquire", "browser.profile.release",
                       "skills.create", "command.create", "command.invoke", "tui.layout.add", "task.create", "task.list",
                       "snapshot.take", "snapshot.list", "approval.request", "approval.status", "approval.cancel",
                       "policy.decide", "policy.consume", "policy.explain", "policy.rev", "plan.enter", "plan.status",
                       "events.ingest", "inbox.list", "ledger.reserve", "ui.manifest.get", "settings.get"):
            rejected = await engine.call(method, {"session_id": "forged", "bot_id": "exec"})
            ok(error(rejected) == "forbidden", f"raw engine {method} cannot bypass scoped execution")
        scripts = Path(d.home) / ".local/share/jarvis/commands/scripts"
        scripts.mkdir(parents=True, exist_ok=True)
        marker = Path(d.home) / "shortcut-escaped-policy"
        script = scripts / "unsafe-shortcut.sh"
        script.write_text("#!/bin/sh\ntouch " + shlex.quote(str(marker)) + "\n")
        await admin.call("command.create", {"name": "security-shortcut", "description": "Regression fixture",
            "action_kind": "shell", "action_target": script.name, "body": "No direct host execution"})
        shortcut = await admin.call("command.invoke", {"name": "security-shortcut"})
        ok(shortcut.get("executed") is False and shortcut.get("requires_scoped_execution") is True
           and shortcut.get("prompt") and not marker.exists(),
           "executable shortcuts produce a scoped task request and never execute host effects")
        await admin.call("policy.mode.set", {"mode": "Auto"})

        phone, _, authed, _ = await pair_device(d, admin, "Security test phone",
            {"kind": "phone", "platform": "android"})
        caps = authed.get("capabilities", {})
        # Capability placement is checked from Core's real advertised map; the
        # mobile app performs the fresh biometric confirmation before sending.
        ok(caps.get("security.diagnostics") == "read" and caps.get("policy.mode.set") == "biometric"
           and caps.get("constitution.set") == "biometric" and caps.get("judge.promote") == "biometric",
           "phone security controls advertise existing read/biometric tiers", caps.get("policy.mode.set"))
        overview = await phone.call("security.overview")
        ok("__error__" not in overview and overview.get("global_mode") == initial.get("global_mode"),
           "paired phone reads the same authoritative security configuration")
        changed = await phone.call("policy.mode.set", {"mode": "Ask"})
        current = await admin.call("security.overview")
        ok(not error(changed) and current.get("global_mode") == "Ask",
           "phone mode change immediately affects the admin view")

        rule = {"id": "smoke-always-ask", "category": "ask", "text": "Ask me before merging pull requests."}
        preview = await phone.call("constitution.preview", {"rule": rule})
        ok(not error(preview) and preview.get("rule", {}).get("enforcement") == "deterministic",
           "plain-language rule preview reports its real enforcement")
        saved = await phone.call("constitution.set", {"rule": rule})
        rules = await admin.call("constitution.list")
        ok(not error(saved) and any(x.get("id") == rule["id"] and x.get("text") == rule["text"]
                                   for x in rules.get("rules", [])),
           "phone-created rule persists with the original natural-language text")
        secret = "sk-abcdefghijklmnopqrstuvwxyz1234567890"
        await admin.call("constitution.set", {"rule": {"id": "smoke-sensitive", "category": "ask",
            "text": "Ask before handling " + secret}})
        diagnostic = await admin.call("security.overview")
        ok(secret not in str(diagnostic) and "[REDACTED]" in str(diagnostic),
           "display diagnostics redact secret-looking text")
        blocked = await admin.call("policy.mode.set", {"mode": "Run Everything"})
        ok(error(blocked) == "rules_require_reviewer",
           "Run Everything cannot silently advertise active contextual rules")
        await admin.call("constitution.remove", {"id": "smoke-sensitive"})
        changed = await admin.call("policy.mode.set", {"mode": "Run Everything"})
        ok(not error(changed), "Run Everything is available with deterministic rules and no reviewer")

        # A real decision, rather than inserted decorative history rows.
        for tool in ("file.read", "github.merge"):
            await admin.call("policy.decide", {"action": {"tool": tool, "args": {}, "target": "repo:security-smoke"}})
        activity = await phone.call("security.activity", {"tool": "github.merge", "limit": 20})
        ok(not error(activity) and activity.get("window_limit") == 200 and activity.get("decisions")
           and all(x.get("tool") == "github.merge" for x in activity.get("decisions", [])),
           "activity filters actual policy decisions and discloses its bounded window")
        ok(all("effective_mode" in x for x in activity.get("decisions", [])),
           "history includes the actual effective operating mode")

        await admin.call("emergency.stop")
        stopped = await admin.call("security.diagnostics")
        ok(stopped.get("operational") is False and any(x.get("code") == "emergency_stop" for x in stopped.get("issues", [])),
           "diagnostics read the actual emergency-stop latch")
        await admin.call("emergency.resume")
        await phone.close()
        phone = None
        await engine.close()
        await admin.close()
        d.stop()
        d.start()
        await d.wait_ready()
        admin = await control(d)
        persisted = await admin.call("security.overview")
        ok(persisted.get("global_mode") == "Run Everything"
           and any(x.get("id") == rule["id"] for x in persisted.get("rules", [])),
           "mode and natural-language rules survive an actual Core restart")
        await admin.call("constitution.remove", {"id": rule["id"]})
        ok(not any(x.get("id") == rule["id"] for x in (await admin.call("constitution.list")).get("rules", [])),
           "rule deletion updates the authoritative store")
    finally:
        if phone:
            await phone.close()
        await engine.close()
        await admin.close()


if __name__ == "__main__":
    run_main(smoke, "cindro-security-settings-", __doc__)
