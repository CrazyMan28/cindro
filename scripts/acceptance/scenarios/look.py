"""Prototype scenario `look` — Look, boot & detail (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="look",
    title="Look, boot & detail",
    dirs=('034', '035', '001'),
    blurb="The boot screen reports real state. Bot Studio shows every state. Faces reflect real bot state. Simple mode still shows what needs you. The detail setting is saved. Reduced motion is honored.",
    steps=[
        step("Replay the boot screen", "E18"),
        step("Open Bot Studio", "E18"),
        step("Simple mode on Home with things pending", "E18"),
        step("Switch to Detailed", "E18"),
        step("Forge finishes; its face changes", "E01"),
        step("Turn on reduced motion", "E01"),
    ],
    checks=[
        pending("Boot lines came from real state", "E18",
                note="boot status lines must come from real daemon state; baseline b01 checks status.get carries it"),
        pending("Bot Studio previews every state", "E18"),
        pending("Simple mode still shows what needs you, without tool noise", "E18"),
        pending("Detailed shows tool calls; the setting is saved", "E18"),
        pending("Faces show the bot’s real state", "E01"),
        pending("Reduced motion applied", "E01"),
    ],
    baseline=[
        live("Today: status.get reports the running build and live counters", probes.status_reports_real_state, epic="E18"),
    ],
)
