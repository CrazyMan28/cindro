"""Prototype scenario `install` — One-prompt server setup (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.

E03 landed the installer: c01–c04 are local checks that run the REAL installer
(packaging/cindro-core-install.sh) through scripts/installer_idempotency.sh against a sandbox
root with fake system commands; c05 is a live check against an installed cindro-core.
"""

from verifier import scenario, step, pending, live, local
import localchecks
import probes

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
        local("Asked before touching the Proxmox host", localchecks.installer_asks_before_host_change,
              epic="E03", note=localchecks.SANDBOX_NOTE + "; the fingerprint approval is E10"),
        local("Failure stopped cleanly with progress saved", localchecks.installer_failure_saves_progress,
              epic="E03", note=localchecks.SANDBOX_NOTE),
        local("Re-run resumed from the failed step", localchecks.installer_rerun_resumes,
              epic="E03", note=localchecks.SANDBOX_NOTE),
        local("Third run changed nothing (idempotent)", localchecks.installer_third_run_noop,
              epic="E03", note=localchecks.SANDBOX_NOTE),
        live("Pairing codes printed for laptop and phone", probes.pairing_codes_for_laptop_and_phone,
             epic="E03", needs=probes.NEEDS_CINDRO_CORE,
             note="run against an installed cindro-core (JARVIS_ACCEPT_CINDRO_CORE=1); cindro-pair.py printing "
                  "is unit-tested in packaging/tests; 'both pair successfully' needs the real laptop + phone (E04)"),
    ],
)
