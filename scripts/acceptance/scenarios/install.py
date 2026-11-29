"""Prototype scenario `install` — One-prompt server setup (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="install",
    title="One-prompt server setup",
    dirs=('037', '033', '018'),
    blurb="The installer creates the cindro-core VM only after you approve changing the Proxmox host, survives a failed step, resumes where it stopped, is safe to re-run, and ends with pairing codes.",
    steps=[
        step("You paste the setup prompt on the R710", "E03"),
        step("You approve creating the VM (fingerprint)", "E03"),
        step("Run continues; joining the tailnet times out", "E03"),
        step("You run it again: it resumes", "E03"),
        step("You run it a third time", "E03"),
    ],
    checks=[
        pending("Asked before touching the Proxmox host", "E03"),
        pending("Failure stopped cleanly with progress saved", "E03"),
        pending("Re-run resumed from the failed step", "E03"),
        pending("Third run changed nothing (idempotent)", "E03"),
        pending("Pairing codes printed for laptop and phone", "E03"),
    ],
)
