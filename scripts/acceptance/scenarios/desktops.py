"""Prototype scenario `desktops` — Every bot, its own desktop (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="desktops",
    title="Every bot, its own desktop",
    dirs=('036', '004', '017', '037'),
    blurb="Bots work side by side on their own server desktops, share tools not screens, respect profile locks and the active cap, lend their desktop to workers or use throwaway ones; you take one over from your phone.",
    steps=[
        step("Server view: every bot’s desktop on cindro-core", "E23"),
        step("Brief wants Forge’s GitHub browser profile", "E12"),
        step("You share the general profile with Brief", "E12"),
        step("Cipher’s desktop wakes at the cap", "E23"),
        step("Sage: shared browser tool, then the terminal", "E24"),
        step("Forge spawns two workers (Borrow policy)", "E23"),
        step("Policy → Throwaway; Rack spawns one; it finishes", "E23"),
        step("From the phone you take over Forge’s desktop", "E23"),
        step("Hand it back", "E23"),
        step("Forge asks to use your real laptop screen", "E23"),
    ],
    checks=[
        pending("Seven bots, seven displays, all drawn live", "E23"),
        pending("Unshared profile refused; shared one worked", "E12"),
        pending("Cap held and Cipher got a desktop", "E23"),
        pending("Shared tool allowed; ungranted tool denied", "E24"),
        pending("Borrowed desktop is locked to one worker at a time", "E23"),
        pending("Throwaway desktop created then destroyed", "E23"),
        pending("Takeover paused the bot; hand-back resumed it", "E23"),
        pending("Real screen requires approval", "E23"),
    ],
    baseline=[
        live("Today: one shared tool registry serves every session (computer-use in mcp.list)", probes.shared_tool_registry, epic="E24"),
    ],
)
