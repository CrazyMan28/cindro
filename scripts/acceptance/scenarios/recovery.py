"""Prototype scenario `recovery` — Crash, restore, quota (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="recovery",
    title="Crash, restore, quota",
    dirs=('033', '028', '020', '022', '023'),
    blurb="jarvisd dies across the briefing time. The watchdog restarts it, leases resume work without re-running, the missed briefing fires once. A crash loop gives up and alerts. Backup restores in isolation. Quotas and caps hold.",
    steps=[
        step("6:57 — jarvisd crashes", "E07"),
        step("6:58–7:00 pass while it’s down", "E07"),
        step("While it’s down you approve on the phone and send a chat", "E05"),
        step("Watchdog restarts it (no model involved)", "E07"),
        step("Later: a crash loop", "E07"),
        step("Restore last night’s backup into an isolated VM", "E41"),
        step("Backup with a memory correction; a later change; restore; a corrupt copy", "E41"),
        step("Disk fills to 97%", "E07"),
        step("An approval held through a long outage", "E10"),
        step("Codex quota runs out", "E14"),
        step("Rate limit resets", "E14"),
        step("Usage telemetry goes unavailable", "E14"),
        step("Two more coding tasks (cap: 2 Claude sessions)", "E14"),
        step("Try to make Claude Code Sage’s brain; switch Sage to the Anthropic API; moving a Claude-only task to Codex asks", "E14"),
    ],
    checks=[
        pending("Nothing fired while the server was down", "E06"),
        pending("Clients didn’t pretend: approval and chat were held on the device", "E05"),
        pending("Held items were delivered once after restart", "E05"),
        live("Watchdog brought it back", probes.watchdog_brings_daemon_back, needs=probes.NEEDS_WATCHDOG),
        pending("Missed briefing fired exactly once after restart", "E15"),
        pending("Work resumed from leases without re-running", "E06"),
        pending("No external action replayed (the held approval ran exactly once)", "E10"),
        pending("Crash loop: bounded retries with backoff, then an alert", "E07",
                note="built in E07.03; proven by packaging/tests/test_watchdog.py (watchdog state, not daemon "
                     "state) -- a live check needs a disposable host where jarvisd can be made to crash-loop"),
        pending("Restore kept your memory correction and app versions, not the later change; RPO/RTO measured", "E41"),
        pending("Corrupt backup copy failed its integrity check", "E41"),
        pending("Disk exhaustion degraded safely and alerted you", "E07",
                note="the watchdog alerts at CINDRO_WATCHDOG_DISK_PCT (E07.03); safe degradation is E41.05"),
        pending("An approval held past its expiry did not run", "E10"),
        pending("Restore preserved identities, rules and tasks with live actions off", "E41"),
        pending("Quota: interactive reserved, background deferred, security unaffected", "E14"),
        pending("Deferred work resumed after the reset", "E14"),
        pending("Unknown usage → background held back", "E14"),
        pending("Claude concurrency cap queued the extra task", "E14"),
        pending("Brains stay on the server: Claude Code refused as a brain; switch kept identity; moving a Claude-only task asked", "E14",
                note="DECISIONS.md E00.04 amended this: the server may run only the pinned, sandboxed Claude Code 2.1.112 for Claude-subscription bots; coding sessions and the newest CLI stay on the laptop"),
    ],
    baseline=[
        live("Today: the audit log is hash-chained and verifies", probes.audit_chain_verifies, epic="E07"),
    ],
    plan=[
        pending("No credential is exposed in backups, restore logs or the restored host", "E41", note="CINDRO_PLAN.md A033.2 (not simulated in the prototype)"),
    ],
)
