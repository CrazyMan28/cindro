"""Prototype scenario `sessions` — Claude sessions: expiry & reconnect (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="sessions",
    title="Claude sessions: expiry & reconnect",
    dirs=('014', '009', '016'),
    blurb="Claude Code sign-in expires: the task blocks instead of moving to the server. While the laptop sleeps, one session finishes, one fails, one is interrupted; on reconnect each is reported for what it really is.",
    steps=[
        step("Claude Code sign-in expires on the laptop", "E27"),
        step("You sign in again on the laptop; it starts", "E27"),
        step("Laptop sleeps; one finishes, one fails, one is interrupted", "E27"),
        step("Laptop wakes; Cindro reconciles", "E27"),
    ],
    checks=[
        pending("Expired sign-in blocked the task; nothing moved to the server", "E27"),
        pending("Completed-while-offline goes to verification, not “done”", "E30"),
        pending("Failed-while-offline is reported as failed", "E27"),
        pending("Interrupted is resumable, not failed", "E27"),
    ],
)
