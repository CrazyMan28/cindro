"""Prototype scenario `modes` — Modes & quiet hours (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="modes",
    title="Modes & quiet hours",
    dirs=('029', '002'),
    blurb="Competition mode moves prep up and holds dev pings while CI keeps running. Quiet hours hold non-urgent alerts. A manual Family override expires on its own. Leaving a mode gives one digest.",
    steps=[
        step("Switch to Competition mode from the phone", "E17"),
        step("Forge: three updates", "E15"),
        step("CI work keeps running", "E17"),
        step("Brief’s scrimmage reminder", "E15"),
        step("An urgent security alert", "E15"),
        step("Back to Development mode", "E17"),
        step("11:30pm: a non-urgent Sage note", "E17"),
        step("5:40pm: Family until 7:00pm", "E17"),
        step("7:00pm: override expires", "E17"),
        step("Saturday: a school study session overlaps a family event", "E17"),
        step("5 minutes later the calendar says School again → anti-flap holds", "E17"),
    ],
    checks=[
        pending("Dev updates were held during Competition", "E17"),
        pending("CI was not blocked by the mode", "E17"),
        pending("Competition and urgent alerts came through", "E15"),
        pending("Leaving the mode produced one digest of 3", "E15"),
        pending("Quiet hours held the late note", "E17"),
        pending("Family override expired back to Development", "E17"),
        pending("Overlap resolved by your priority order (Family over School)", "E17"),
        pending("No rapid flip-flop (hysteresis)", "E17"),
        pending("Modes never touched permissions or rules", "E17"),
    ],
    plan=[
        pending("Mode changes sync across devices and recover after offline", "E17", note="CINDRO_PLAN.md A029.2 (not simulated in the prototype)"),
    ],
)
