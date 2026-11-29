"""Prototype scenario `upgrade` — Safe upgrade & rollback (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="upgrade",
    title="Safe upgrade & rollback",
    dirs=('033',),
    blurb="A Cindro upgrade is verified, backed up, staged and smoke-tested before it goes live. A bad one never goes live; a good one can be rolled back.",
    steps=[
        step("Upgrade to 4.1.0; smoke tests fail on the staged copy", "E41"),
        step("Upgrade to 4.1.1; everything passes", "E41"),
        step("You roll back to the previous release", "E41"),
    ],
    checks=[
        pending("Failed upgrade never went live", "E41"),
        pending("Good upgrade activated after backup and smoke tests", "E41"),
        pending("Rollback restored the previous release", "E41"),
    ],
)
