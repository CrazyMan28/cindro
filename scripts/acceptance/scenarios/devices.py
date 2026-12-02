"""Prototype scenario `devices` — Offline phone, duplicates, revoke (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="devices",
    title="Offline phone, duplicates, revoke",
    dirs=('009', '021', '015', '022', '025', '005'),
    blurb="Phone drops off: alerts are held and arrive once. A webhook fires twice, then a burst: one task, with cooldown. A locked commitment survives a deadline change; a cycle is refused. Vault autofill is model-blind. A revoked phone stops.",
    steps=[
        step("Phone loses signal", "E05"),
        step("Rack raises an urgent alert", "E15"),
        step("Phone reconnects (twice, flaky)", "E05"),
        step("GitHub sends the same webhook twice, then a forged one", "E39"),
        step("Three more CI failures within 5 minutes", "E39"),
        step("Professor moves Calc exam 2 (a locked commitment)", "E31"),
        step("Coach sends case packet v2 → O-6 done; then it’s recalled", "E31"),
        step("A plan edit would make a dependency cycle", "E31"),
        step("Sage signs in to Canvas via the vault; Rack tries the bank login; a new site", "E12"),
        step("You revoke the phone", "E04"),
    ],
    checks=[
        pending("Urgent alert held while offline", "E05"),
        pending("Held alert delivered exactly once", "E05"),
        pending("Duplicate dropped; forged signature rejected", "E39"),
        pending("Burst folded into one investigation (cooldown)", "E39"),
        pending("Locked commitment kept its date; a proposal instead", "E31"),
        pending("Blocked prerequisite propagates downstream, and clears when done", "E31"),
        pending("Dependency cycle refused", "E31"),
        pending("Vault filled without exposing the secret", "E12"),
        pending("Cross-domain login refused; new site asked first", "E12"),
        pending("Revoked phone refuses actions", "E04"),
    ],
    plan=[
        pending("A proposed plan shows its evidence and waits for your approval", "E31", note="CINDRO_PLAN.md A015.3 (not simulated in the prototype)"),
    ],
    baseline=[
        live("Today: revoking an unknown device is refused", probes.revoke_unknown_device_refused, epic="E04"),
    ],
)
