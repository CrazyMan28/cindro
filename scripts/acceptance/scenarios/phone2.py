"""Prototype scenario `phone2` — Phone limits & accessibility (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="phone2",
    title="Phone limits & accessibility",
    dirs=('025', '026'),
    blurb="With Cindro in the background, Android blocks camera and mic. A revoked permission returns “denied”. Accessibility control only runs when you enabled it, only in the app you scoped, and stops with one tap. The Play build doesn’t include it.",
    steps=[
        step("Cindro goes to the background; a bot asks for the camera", "E33"),
        step("Back in the foreground, but you revoked the mic in Android settings", "E33"),
        step("A bot tries accessibility before you enabled it", "E34"),
        step("You enable it for Canvas Student only", "E34"),
        step("You tap Stop", "E33"),
        step("Same request on the Play Store build", "E34"),
    ],
    checks=[
        pending("Background limit respected", "E33"),
        pending("Revoked OS permission → denied, not faked", "E33"),
        pending("No accessibility without your opt-in", "E34"),
        pending("Scoped: worked in Canvas, refused in Messages", "E34"),
        pending("One-tap stop took effect immediately", "E33"),
        pending("Play build excludes autonomous accessibility", "E34"),
    ],
    plan=[
        pending("Phone and server reconcile phone-tool state after a reconnect", "E33", note="CINDRO_PLAN.md A025.4 (not simulated in the prototype)"),
    ],
)
