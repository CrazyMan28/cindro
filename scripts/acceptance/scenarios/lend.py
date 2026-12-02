"""Prototype scenario `lend` — Laptop down, bots keep going (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="lend",
    title="Laptop down, bots keep going",
    dirs=('009', '037', '025', '040'),
    blurb="Bots run on cindro-core. When the laptop is down they keep working and the device list says so; laptop work waits. When it comes back the server gets its tools again, only the ones you allow. Same for the phone. Pinned bots move to the top, never shown twice.",
    steps=[
        step("Laptop goes down; you look at your phone", "E04"),
        step("Bots keep working on the server; laptop-only work waits", "E06"),
        step("You stop lending Claude Code from the laptop", "E04"),
        step("Laptop comes back: the server gets its tools again", "E04"),
        step("Phone goes down: approvals and phone tools wait", "E04"),
        step("You pin Ledger; it moves up from the list", "E18"),
        step("You unpin Forge from its panel; it moves back down", "E18"),
    ],
    checks=[
        pending("Phone shows the laptop down while bots keep working on cindro-core", "E04"),
        pending("Server work continued; laptop-file work queued for the laptop", "E06"),
        pending("Laptop back: its tools return, minus the one you turned off", "E04"),
        pending("Queued laptop work picked up on reconnect", "E06"),
        pending("Phone down: laptop sees it, phone tools pause, approvals wait on the server", "E10"),
        pending("Pinned bots sit on top and are never listed twice", "E04"),
    ],
    baseline=[
        live("Today: device registry lists devices with last_seen (offline is visible, not assumed)", probes.devices_listed_without_keys, epic="E04"),
    ],
)
