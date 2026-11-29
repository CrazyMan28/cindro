"""Prototype scenario `firstrun` — First run (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="firstrun",
    title="First run",
    dirs=('003', '009', '037', '034', '006', '017'),
    blurb="Setup happens as a chat with your bot: first you pick its look, then you name it, tell it your name, pick its personality, tell it about your life, connect accounts with your own sign-in, pair the phone and hire a team that fits. Then every bot, the main one included, codes its own workspace while you watch. Last, you set the briefing.",
    steps=[
        step("Installer finished on cindro-core; the laptop opens a chat with the bot", "E03"),
        step("First it asks what it should look like: you pick an orange cloud", "E21"),
        step("You name it “Nova” and tell it your name in the chat", "E21"),
        step("You pick its personality; it changes how it talks and moves", "E21"),
        step("Life: classes, math, mock trial, cyber, business, code", "E21"),
        step("Google’s consent screen: you untick Gmail, allow; then GitHub", "E45"),
        step("You scan the QR with the phone over Tailscale", "E04"),
        step("Nova proposes specialists from your answers; you hire them", "E13"),
        step("Every bot, Nova included, codes its own workspace live in the chat", "E32"),
        step("Morning briefing at 6:58; setup ends and Home shows the workspaces", "E15"),
    ],
    checks=[
        pending("Your name came from the chat", "E21"),
        pending("Bot kept the look, name and personality you chose (no animation picker)", "E21"),
        pending("Google connected by you, without the scope you unticked", "E45"),
        pending("GitHub connected by you", "E45"),
        pending("Phone paired", "E04"),
        pending("Team matches your answers (no Rack: you didn’t pick the Minecraft server)", "E13"),
        pending("Each bot built its own workspace while you watched (cards shown in the chat)", "E32"),
        pending("Every builder was a temporary Codex worker on cindro-core (never Claude Code on the server)", "E32",
                note="DECISIONS.md E00.04 amended this: the server may run only the pinned, sandboxed Claude Code 2.1.112 for Claude-subscription bots; coding sessions and the newest CLI stay on the laptop"),
        pending("Nova and every hired specialist published v1 after passing tests at 390px and 1280px", "E32"),
        pending("Each app was planned from the bot’s own job (no copied template)", "E32"),
        pending("Builders were retired after publishing; Rack (not hired) built nothing", "E32"),
        pending("Home shows the workspaces your team built", "E18"),
        pending("Morning briefing turned on at 6:58 from the chat", "E15"),
        pending("Laptop Home greets you by name after setup", "E18"),
        pending("No Claude Code on the server, no credentials copied", "E03",
                note="DECISIONS.md E00.04 amended this: the server may run only the pinned, sandboxed Claude Code 2.1.112 for Claude-subscription bots; coding sessions and the newest CLI stay on the laptop. E03 built the guard (packaging/cindro-core/claude-guard.sh, static:claude_guard runs it against fake versions and copied laptop credentials); proof on the real server is still owed"),
    ],
    baseline=[
        live("Today: Contract A control socket answers ping", probes.ping),
        live("Today: devices.list returns paired devices without key material", probes.devices_listed_without_keys, epic="E04"),
    ],
)
