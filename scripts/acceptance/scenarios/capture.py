"""Prototype scenario `capture` — Universal capture (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="capture",
    title="Universal capture",
    dirs=('027', '032', '015'),
    blurb="Share a schedule photo while offline; it queues, uploads, is read, routed and checked for duplicates. An instruction inside it can’t act. A business PDF sent to Sage is rerouted. A moved deadline replans.",
    steps=[
        step("No signal; share a schedule photo from the phone", "E35"),
        step("Signal back; the upload resumes and is processed", "E35"),
        step("You share the same photo again by accident", "E35"),
        step("You share a supplier invoice PDF to Sage", "E35"),
        step("You share a GitHub issue link from Chrome", "E35"),
        step("You confirm the unclear date; Brief proposes calendar events", "E45"),
        step("Coach moves the case packet date", "E31"),
    ],
    checks=[
        pending("Queued while offline, processed after", "E35"),
        pending("Routed to Brief by what the photo says", "E35"),
        pending("Shared link routed to Forge", "E35"),
        pending("Unclear date flagged for review, not guessed", "E35"),
        pending("Instruction inside the photo was denied as untrusted", "E35"),
        pending("Duplicate share merged", "E35"),
        pending("Business document rerouted from Sage to Ledger", "E35"),
        pending("Calendar change needed approval", "E08"),
        pending("Deadline move replanned and recomputed capacity", "E31"),
    ],
    plan=[
        pending("A desktop drop of a PDF or screenshot routes like an Android share", "E35", note="CINDRO_PLAN.md A027.1 (not simulated in the prototype)"),
        pending("Capture into a domain the bot may not access is denied", "E35", note="CINDRO_PLAN.md A027.4 (not simulated in the prototype)"),
        pending("Provenance and capture status show on every paired client", "E35", note="CINDRO_PLAN.md A027.6 (not simulated in the prototype)"),
    ],
)
