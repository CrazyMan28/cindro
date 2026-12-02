"""Prototype scenario `ops` — Ops controls (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="ops",
    title="Ops controls",
    dirs=('020', '018', '013', '021', '008', '024', '012'),
    blurb="Retry and reassign tasks, drain a VM so nothing is routed there, disable a skill, version and roll back a workflow, detach an app, preview a layout change, cap cumulative sends, and carry lessons to Codex.",
    steps=[
        step("Retry T-777 and reassign it to Cindro", "E06"),
        step("Drain ci-runner for maintenance; route a CI job", "E25"),
        step("Disable the ci-triage skill", "E29"),
        step("Publish v2 of “CI failed → Forge”, run it, roll back", "E39"),
        step("Rack proposes a layout change; you detach Ledger’s app", "E32"),
        step("Ledger tries 12 sends in one hour", "E08"),
        step("A Claude-only task moves to Codex with your fingerprint", "E14"),
    ],
    checks=[
        pending("Retry is bounded and reassignment recorded", "E06"),
        pending("A draining VM gets no new jobs", "E25"),
        pending("A disabled skill isn’t injected", "E29"),
        pending("Workflow versioned, run recorded, rollback restored v1", "E39"),
        pending("Layout change stays a preview; detached app keeps the agent", "E32"),
        pending("Cumulative limit stopped the 11th send", "E08"),
        pending("Lessons followed the task to Codex", "E28"),
    ],
)
