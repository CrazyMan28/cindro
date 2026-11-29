"""Prototype scenario `verify` — Verification & recovery (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="verify",
    title="Verification & recovery",
    dirs=('016', '012', '020'),
    blurb="“Done” is a claim. The verifier reads the test runner: failing evidence blocks, a retry with lessons fixes it, an unavailable live test stays unverified, and a hopeless task escalates within budget.",
    steps=[
        step("T-212’s worker says “done”", "E30"),
        step("Verifier reads the test results", "E30"),
        step("Recovery retries with lessons", "E30"),
        step("Tests now pass on the runner; re-verify", "E30"),
        step("A plugin fix needs a live Minecraft test; the test server is down", "E30"),
        step("You accept T-801 without the live test (fingerprint)", "E30"),
        step("A flaky upload fails three times", "E30"),
    ],
    checks=[
        pending("A claim alone did not complete the task", "E30"),
        pending("Failing evidence blocked it with a failure record", "E30"),
        pending("Retry pulled the relevant lesson", "E30"),
        pending("Completed only when all evidence passed", "E30"),
        pending("Unavailable live test reported, not faked", "E30"),
        pending("Your exception completed it, still marked unverified", "E30"),
        pending("Retries bounded, then escalated to you", "E30"),
    ],
)
