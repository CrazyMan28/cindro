"""Prototype scenario `assistant` — Android assistant (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

import probes
from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="assistant",
    title="Android assistant",
    dirs=('026', '025', '009', '014'),
    blurb="Real voice turns through the sheet: torch runs locally, location is refused on-device, a coding task goes to the laptop, the run-on picker steers work, Stop cuts speech, the lock screen refuses risky requests.",
    steps=[
        step("Hold the side key", "E34"),
        step("“Turn on the flashlight”", "E33"),
        step("“Where am I?”", "E33"),
        step("“Fix the CI on my laptop”", "E27"),
        step("“Open the course website” → the router keeps it on the server", "E06"),
        step("“Find the PSYC slides in my laptop Downloads” → router uses the laptop’s files", "E06"),
        step("“What’s my morning?” — you tap Stop mid-answer", "E34"),
        step("“Look at my screen” → Android consent → Cancel", "E34"),
        step("Phone locks; “restart voidcraft” by voice", "E33"),
        step("Unlock; close the sheet", "E34"),
    ],
    checks=[
        pending("Sheet opened from the side key", "E34"),
        pending("Torch on via the local tool", "E33"),
        pending("Location refused on the device; nothing read", "E33"),
        pending("Coding request started Claude Code on the laptop", "E27"),
        live("Web task stayed on Cindro’s own server desktop (no picker)", probes.web_task_on_server_no_picker, epic="E06"),
        pending("Laptop files were used only because the request named them", "E06"),
        pending("Stop cut the answer short", "E34"),
        pending("Screen share asked consent; cancel captured nothing", "E34"),
        pending("Lock screen refused the risky request without creating an approval", "E33"),
    ],
    plan=[
        pending("Cindro is selectable as the Android default assistant (no silent role change)", "E34", note="CINDRO_PLAN.md A026.1 (not simulated in the prototype)"),
        pending("Asked by voice, it reports a server task's real status", "E34", note="CINDRO_PLAN.md A026.3 (not simulated in the prototype)"),
        pending("The assistant's session is the same one on desktop and phone", "E34", note="CINDRO_PLAN.md A026.4 (not simulated in the prototype)"),
        pending("Unsupported gesture falls back; mic permission handled; protected screens never captured", "E34", note="CINDRO_PLAN.md A026.8 (not simulated in the prototype)"),
        pending("Verified on the user's Galaxy S25+ hardware and Android version before claiming replacement", "E34", note="CINDRO_PLAN.md A026.9 (not simulated in the prototype)"),
    ],
)
