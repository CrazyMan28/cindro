"""Prototype scenario `panel` — One panel per bot (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="panel",
    title="One panel per bot",
    dirs=('040', '001', '036', '008', '035'),
    blurb="Each bot is a chat plus one simple panel: its face, suggestions, its computer and its app, tasks and library. Press the computer or the app to open it big. Same panel on the phone as a sheet.",
    steps=[
        step("Open Forge’s chat; its panel sits beside it", "E18"),
        step("Press its computer: Forge’s desktop opens big", "E23"),
        step("Switch to its app in the big view, then close", "E32"),
        step("Library tab lists its files, memory and skills", "E18"),
        step("On the phone, open Sage’s panel from the chat and tap a suggestion", "E19"),
    ],
    checks=[
        pending("Panel shows the bot, suggestions, its computer and its app", "E18"),
        pending("Pressing the computer opens its own desktop on cindro-core, big", "E23"),
        pending("The app opens big with real drill-down tiles, and closes cleanly", "E32"),
        pending("Library shows its folder, memory and skills", "E18"),
        pending("Phone opens the same panel as a sheet; a suggestion becomes a message to that bot", "E19"),
    ],
)
