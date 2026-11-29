"""Prototype scenario `april` — Busy April morning (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="april",
    title="Busy April morning",
    dirs=('002', '009', '015', '029', '007'),
    blurb="Laptop is off. The server’s scheduler fires the briefing at 6:58 on its own, specialists talk to each other, a calendar fix is held for you, and non-urgent coding noise waits.",
    steps=[
        step("Laptop is closed and offline; overnight, Forge fixed CI on #212; it’s 6:56", "E04"),
        step("6:57 — scheduler ticks (nothing due)", "E15"),
        step("6:58 — briefing fires on cindro-core", "E15"),
        step("6:59 — scheduler ticks again", "E15"),
        step("Brief messages Sage directly about the conflict", "E13"),
        step("Brief tries to move the study block itself", "E08"),
        step("Forge has a non-urgent PR review", "E17"),
        step("You open your phone", "E19"),
    ],
    checks=[
        pending("Laptop was offline the whole time", "E04"),
        pending("Briefing fired exactly once at 6:58", "E15"),
        pending("Briefing reached the phone once", "E15"),
        pending("Bot-to-bot messages landed in both inboxes", "E13"),
        pending("Calendar edit was held for you, not applied", "E08"),
        pending("Non-urgent coding ping deferred in School mode", "E17"),
        pending("Briefing was built from live state (essay due, CI now green)", "E15"),
        pending("Phone screen shows the same briefing", "E19"),
    ],
    baseline=[
        live("Today: the daemon scheduler is readable over Contract A (schedule.list)", probes.schedules_listed, epic="E15"),
        live("Today: a new session fans out session.opened to every subscribed client", probes.session_opened_fanout, epic="E05"),
    ],
)
