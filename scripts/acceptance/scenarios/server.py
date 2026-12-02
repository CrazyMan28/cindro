"""Prototype scenario `server` — Server-first: one brain (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="server",
    title="Server-first: one brain",
    dirs=('009', '036', '037', '004', '010', '014'),
    blurb="Everything runs on cindro-core. Laptop and phone just connect and stream. The router puts work on each bot’s own server desktop, borrows the laptop’s files only when a task needs them, and touches your real screen only if you ask in words and approve.",
    steps=[
        step("Laptop chat: “Sage, open the Canvas course page”", "E06"),
        step("Phone chat: “Find the PSYC slides in my laptop Downloads”", "E06"),
        step("Laptop goes offline; same request again", "E06"),
        step("“Open my essay outline from my laptop School folder” (laptop still off)", "E26"),
        step("Phone loses signal too; the server keeps working alone", "E23"),
        step("Phone reconnects and opens Home", "E05"),
        step("You stop lending laptop files; the laptop comes back", "E04"),
        step("“Use my real screen to check the tray bug”", "E06"),
        step("You set real-screen use to Never; Forge asks again", "E04"),
    ],
    checks=[
        pending("Web work ran on Sage’s own desktop on the server", "E23"),
        live("Laptop files borrowed only because the task named them", probes.laptop_files_only_when_named, epic="E06"),
        pending("Laptop offline: a real queued task was created, nothing faked", "E06"),
        pending("That queued task ran once the laptop reconnected", "E06"),
        pending("Laptop offline: synced folder served from the server copy", "E26"),
        pending("With both clients gone the server kept every desktop and job running", "E23"),
        pending("Phone came back to the same state", "E05"),
        pending("Turning off lending is enforced", "E04"),
        live("Real screen only when asked in words, and it asks you", probes.real_screen_only_in_words, epic="E06"),
        pending("“Never” for the real screen is enforced", "E04"),
        pending("Clients have no run-target picker and show they stream from cindro-core", "E43",
                note="clients connecting to a remote cindro-core needs E43 (Contract A is loopback-only today)"),
        pending("Claude Code never started on the server", "E03",
                note="DECISIONS.md E00.04 amended this: the server may run only the pinned, sandboxed Claude Code 2.1.112 for Claude-subscription bots; coding sessions and the newest CLI stay on the laptop. E03 built the guard (packaging/cindro-core/claude-guard.sh, static:claude_guard runs it against fake versions and copied laptop credentials); proof on the real server is still owed"),
    ],
    baseline=[
        live("Today: session.create emits session.opened on the creating socket", probes.session_opened_fanout, epic="E05"),
        live("Today: the session is in session.list (server owns session state)", probes.session_listed),
        live("Today: windowed session.history answers for the session (replay source for reconnects)", probes.session_history_windowed, epic="E05"),
        live("Today: history for an unknown session is refused, not invented", probes.history_unknown_session_refused),
    ],
)
