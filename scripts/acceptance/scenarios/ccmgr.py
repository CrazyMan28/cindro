"""Prototype scenario `ccmgr` — Claude Code sessions in Cindro (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="ccmgr",
    title="Claude Code sessions in Cindro",
    dirs=('041', '014', '040', '009'),
    blurb="Forge watches the issues your dad assigns you on family-shop and starts Claude Code CLI sessions on your laptop through its claude-sessions MCP server. No terminal window opens: you watch every session live in Forge’s panel, open one full screen, talk to it, stop it. Same on the phone.",
    steps=[
        step("Open Forge’s panel: assigned issues and the running session", "E27"),
        step("You start Claude Code for shop#41", "E27"),
        step("Claude works; the CLI streams into the panel", "E27"),
        step("Open it full screen and tell it something", "E27"),
        step("A second issue waits: two sessions is your cap", "E27"),
        step("You stop the old CI session; shop#44 starts in the free slot", "E27"),
        step("On the phone: Forge’s panel, then the live CLI full screen", "E19"),
    ],
    checks=[
        pending("Forge lists the issues your dad assigned and the running session", "E27"),
        pending("Started on Victus through the claude-sessions MCP, headless (no window)", "E27"),
        pending("The CLI streams live into the panel", "E27"),
        pending("Full screen shows the whole CLI and your message reached the session", "E27"),
        pending("Cap respected: the second issue waited instead of starting", "E27"),
        pending("Stopping a session frees the slot and the waiting issue starts", "E27"),
        pending("Phone shows the same sessions and the live CLI", "E19"),
    ],
)
