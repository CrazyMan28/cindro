"""Prototype scenario `policy` — Modes, scopes & emergency stop (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="policy",
    title="Modes, scopes & emergency stop",
    dirs=('019', '022', '006', '020'),
    blurb="The same edit under Read-only, Ask and Auto. A broken policy service or identity fails closed. Workers get parent grant ∩ task scope and a spawn cap. Emergency stop actually cancels work.",
    steps=[
        step("Read-only: Forge edits its worktree", "E08"),
        step("Ask: same edit", "E08"),
        step("Auto: same edit", "E08"),
        step("Policy service goes down; even a read", "E08"),
        step("A call arrives with a forged identity", "E44"),
        step("Sage spawns a research worker asking for browser + GitHub", "E13"),
        step("Sage tries to spawn 3 more", "E13"),
        step("You stop only Rack", "E11"),
        step("Domain stop: you stop “lab” only", "E11"),
        step("You press “Stop all” in Settings → Security", "E11"),
    ],
    checks=[
        pending("Read-only denied the edit", "E08"),
        pending("Ask mode asked", "E08"),
        pending("Auto allowed the routine edit", "E08"),
        pending("Broken policy service failed closed", "E08"),
        live("Forged identity denied", probes.forged_identity_denied, epic="E44"),
        pending("Worker scope is parent grant ∩ task scope", "E13"),
        pending("Spawn cap held (3 max)", "E13"),
        pending("Per-bot stop hit Rack only", "E11"),
        pending("Domain and tool stops hit only their targets", "E11"),
        pending("Emergency stop cancelled tasks, sessions and desktops", "E11"),
    ],
    baseline=[
        live("Today: policy.list/policy.test decide in the daemon", probes.policy_decides, epic="E08"),
        live("Today: emergency.status reports the stop latch from daemon state (no model)",
             probes.emergency_status_reported, epic="E07"),
        live("Today: emergency.stop refuses turns, holds queued work and schedules, and survives a restart",
             probes.emergency_stop_survives_restart, epic="E07", needs=probes.NEEDS_RESTART),
    ],
)
