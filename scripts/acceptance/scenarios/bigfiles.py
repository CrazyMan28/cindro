"""Prototype scenario `bigfiles` — Large files & bulk deletes (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="bigfiles",
    title="Large files & bulk deletes",
    dirs=('010', '022'),
    blurb="A 2 GB video syncs in chunks and only appears when complete. A laptop change that would delete 12 files everywhere waits for your fingerprint.",
    steps=[
        step("Upload a 2 GB practice video: 3 of 10 chunks, then the laptop sleeps", "E26"),
        step("Laptop wakes; the upload finishes", "E26"),
        step("You clean a folder on the laptop: 12 files", "E26"),
        step("You approve with your fingerprint; the deletion runs", "E26"),
    ],
    checks=[
        pending("Partial upload never appeared on other devices", "E26"),
        pending("Completed upload published atomically", "E26"),
        pending("Bulk delete waited for you", "E26"),
        pending("After approval it ran, and files are recoverable from trash", "E26"),
    ],
)
