"""Prototype scenario `setupview` — Setup on every device (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live, local
import localchecks
import probes

SCENARIO = scenario(
    id="setupview",
    title="Setup on every device",
    dirs=('037', '003', '026', '039'),
    blurb="The Setup view plays the real install on each device: one prompt on the Proxmox host (asks before changing it), laptop install and pairing over Tailscale, phone install, QR pairing, notifications, fingerprint and default assistant, then the chat setup.",
    steps=[
        step("Open Setup → Server: the one-prompt installer runs on the R710", "E03"),
        step("Laptop tab: install, find cindro-core on the tailnet, enter the code", "E21"),
        step("Phone tab: install, scan, notifications, fingerprint, default assistant", "E21"),
        step("Windows PC tab: installer, Tailscale check, pairing, what bots may use, tray", "E22"),
        step("“Try the chat setup” opens the first-run chat on the laptop", "E21"),
    ],
    checks=[
        local("Installer asks before changing the Proxmox host", localchecks.installer_asks_before_host_change,
              epic="E03", note=localchecks.SANDBOX_NOTE),
        pending("Server joins the tailnet and signs in Codex on the server", "E03",
                note="installer steps exist and are sandbox-tested (tailscale up --advertise-tags=tag:cindro-core, "
                     "codex login --device-auth); a real tailnet + ChatGPT login on the R710 is still owed"),
        live("Installer ends with pairing codes for laptop and phone", probes.pairing_codes_for_laptop_and_phone,
             epic="E03", needs=probes.NEEDS_CINDRO_CORE,
             note="against an installed cindro-core; the installer's last step prints exactly these two RPC results"),
        pending("Laptop finds cindro-core and reaches the chat setup", "E21"),
        pending("Phone sets fingerprint approvals and the default assistant", "E21"),
        pending("Computers choose what bots may borrow (Windows and Linux)", "E04"),
        pending("Setup hands off to the chat with the bot on a fresh server (no settings screens, no apps yet)", "E21"),
    ],
)
