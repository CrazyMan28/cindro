"""Prototype scenario `remote` — Remote coding from the phone (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="remote",
    title="Remote coding from the phone",
    dirs=('014', '012', '013', '020', '016'),
    blurb="Phone asks for a fix; Claude Code may only start on the laptop; its permission prompt reaches the phone; the laptop drops; follow-ups queue and land once; tests decide when it’s done; lessons and skills flow both ways.",
    steps=[
        step("From the phone: “Fix the reconnect history bug in cindro”", "E27"),
        step("Something asks to run a copy on the server instead", "E27"),
        step("Claude Code asks permission to run npm install → your phone", "E27"),
        step("You allow it from the phone", "E10"),
        step("Laptop lid closes mid-run", "E27"),
        step("You send a follow-up from the phone (and it retries)", "E05"),
        step("A server worker finishes Sage’s research meanwhile", "E06"),
        step("A duplicate dispatch event arrives", "E06"),
        step("Laptop reconnects", "E27"),
        step("Worker says done → verifier reads the test runner, twice", "E30"),
        step("Lesson recorded; skill updated from Claude Code, then from Cindro mobile", "E29"),
    ],
    checks=[
        pending("Claude Code ran only on the laptop", "E27",
                note="DECISIONS.md E00.04 amended this: the server may run only the pinned, sandboxed Claude Code 2.1.112 for Claude-subscription bots; coding sessions and the newest CLI stay on the laptop"),
        pending("Server placement was refused, not silently used", "E27",
                note="DECISIONS.md E00.04 amended this: the server may run only the pinned, sandboxed Claude Code 2.1.112 for Claude-subscription bots; coding sessions and the newest CLI stay on the laptop"),
        pending("Lessons from this repo injected; other repo and stale lesson left out", "E28"),
        pending("Claude’s permission prompt was answered from the phone", "E10"),
        pending("Follow-up queued once while offline", "E27"),
        live("Delivered exactly once after reconnect; a resend was dropped", probes.resend_dropped, epic="E05"),
        live("One session per task despite duplicate dispatches", probes.one_task_per_dispatch, epic="E06"),
        pending("Server work finished while the laptop was off", "E06"),
        pending("No evidence kept it “verifying”; passing evidence completed it", "E30"),
        pending("New lesson is retrievable for the next session; skill history shows both directions", "E29"),
    ],
    plan=[
        pending("Engineering findings never store secrets (credential guard on every write)", "E28", note="CINDRO_PLAN.md A012.5 (not simulated in the prototype)"),
        pending("Regression tests stay linked to the finding's evidence", "E28", note="CINDRO_PLAN.md A012.7 (not simulated in the prototype)"),
        pending("Skill sync handles offline catch-up, conflicts, scope isolation, disabled/rejected skills, rollback, nonportable fields and safe scripts", "E29", note="CINDRO_PLAN.md A013.3 (not simulated in the prototype)"),
    ],
    baseline=[
        live("Today: a real brain turn streams events and is persisted to history", probes.session_streams_reply, epic="E27", needs=probes.NEEDS_BRAIN),
    ],
)
