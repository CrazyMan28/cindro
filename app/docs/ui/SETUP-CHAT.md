# Setup from chat: everything, any time (plan)

> **Status:** approved by the user (2026-12-13). The source is the clickable setup-chat mockup
> (`app/docs/reference/firstrun-mockup/setup-chat.html`) and the first-run animation on the plan
> page, extended by the user's ask:
>
> *"It's not just setup. Let's say I want anything in Cindro set up: phone, another provider,
> phone calling, PC access, anything. It can bring up chat cards for all of it, in the new
> style."*
>
> If context is lost, this file plus `BRIEF.md` is the full picture. Keep it up to date.

## 1. The idea

> **The user, 2026-12-13:** *"I don't want a set flow. Anything I have in mind, anything I want set
> up or done, the chat can do it. It ends when I say it does. Not a set script, not just cards.
> The AI actually has to be powerful."*

**No script.** Setup is not a fixed sequence of steps or cards. It is a conversation with a
capable AI that has real tools.
- The user says anything, in any order, at any time: "set up my phone", "add Gemini as a
  backup", "let Forge code on my laptop", "make calls work", "move everything from my old PC",
  "why can't Atlas read my calendar?", or something nobody planned for.
- Cindro works out what that needs, does the work itself with its tools, checks it really works,
  and says so in plain words.
- **It ends when the user says it ends.** There is no "step 4 of 7" and no forced order.
- The first run is just the first conversation. The example in §5 shows how one might go; it is
  not a script.

**The AI does the work; cards are only for the user's part.** Cindro configures, installs,
connects, tests and fixes things itself through Core's tools. It brings up a card only when it
needs something only the user can give:
- a sign-in in the browser;
- a secret, through a vault card;
- a QR scan or a fingerprint;
- a choice that is genuinely the user's;
- an OK for something risky, through an approval.

Everything else just happens in the conversation, with live status by the face and a proof at
the end.

Nothing needs a settings page. The Cindro sheet's tiles only show what is set up, and tapping one
starts the same conversation ("Let's fix phone calls").

## 2. How a card gets in front of you (six ways, one card)

1. **You ask.** In any chat: "set up phone calls", "add Claude as a second brain", "let Pilot use
   my PC", "I got a new laptop". As you type, an intent chip ("Set up phone calls") offers itself.
   Enter shows the card.
2. **A bot needs it mid-task.** Forge needs GitHub write access, so the GitHub card appears in
   Forge's chat with the reason ("to open the pull request"). The task waits, then carries on by
   itself once the card is done.
3. **Something breaks.** A sign-in expires, a key stops working or the phone is unreachable. A card
   appears in **Needs you** on Home and in the chat that hit the problem. It shows the exact error
   and one fix button.
4. **Ctrl+K / the ask bar.** Type "set up …" to list every card that can be set up.
5. **The Cindro sheet.** Each Connected tile (red when broken) opens the same card in a sheet.
6. **The first run** (§5).

A card is never a dead end:
- **Later** sends it to the quiet **Finish setting up** tray (a count chip, one tap to reopen).
- **Undo** on a finished card puts things back.

## 3. Anatomy of a setup card (B+ style)

- **Shape:** a paper card (light: `--p-card`, dark: `--p-card` dark) with a soft shadow.
  - The title is set in Instrument Serif, in one plain sentence ("Turn on phone calls").
  - A one-line why sits under the title, in Inter, muted.
- **The bot's face** (small) at the top left shows who is asking. Its **glow pulses only while the
  card waits for you**.
- **One main action** (an ink pill button), plus **Later** (a text button). Anything else sits under
  "More".
- **Live rows** for checks. Each row has a spinner, then a ✓ or – with a short state ("Codex ·
  installed, signed in"). Rows tick off one by one (40 ms stagger).
- **Countdowns:** a progress ring around a small face. Examples: the 15:00 ChatGPT code and the
  5:00 pair code.
- **Proof** (§4): a green pill row at the bottom with the real result of a real test.
- **Done:** the card squishes into a green pill ("Signed in · ChatGPT"). The face bounces and throws
  a small particle burst in the bot's colour. If it is a first-run step, its progress dot fills.
- **Failure:** the exact error, quoted in plain words. Example: ChatGPT said "Device code sign-in
  is turned off for this account." It comes with **one** fix button ("Turn it on in ChatGPT" →
  "Try again"). Nothing is lost; the code keeps working.
- **Secrets** use a **vault card**:
  - A lock and one masked field.
  - The line "Goes straight to Cindro's vault. I never see it."
  - Save turns into a check, and the card shows "Saved to the vault · OpenAI …a3f".
  - The model is told only `OpenAI key saved (…a3f)`, and the chat shows that line as a quiet
    "What I was told" note so the user can see it.
- **Layout by platform:**
  - **Desktop:** the card rises inside the chat column, above the message box (220 ms spring).
  - **Android:** it comes up as a bottom sheet, chips scroll sideways, and there are haptics on
    done and error.
- **Themes:** dark is the default; light is equal. Both are screenshot-tested.
- **Motion values:** 120 ms taps, 220 ms cards, 420 ms big moves, a soft spring for anything that
  lands, 40 ms stagger. Reduced motion turns everything into fades.

## 4. Proof, not checkmarks

Every card ends with a real test and shows what came back:

| Card | Proof shown |
|---|---|
| A brain | "I asked ChatGPT 'Say hi in five words' and it answered 'Hi there, ready to help!'" |
| GitHub | "Your latest repos: cindro, dotfiles, homelab-notes." |
| Laptop | "Ran `whoami` on WORK-PC: work-pc\you. Windows 11, PowerShell 7.5 works." |
| Google | "You have 3 events today; next is Dentist at 3:30 PM." |
| Phone calls | A test call rings your phone: "Hi, it's Cindro. Calls work." |
| Phone app | "Approved with your fingerprint. Anything risky will ask you this way." |
| A key | "Checked the key with OpenAI: it works." |
| PC access | Each permission has a 3-second **Show me** demo (opens Notepad, types "hello", lists Documents). |

## 5. The first run: an example conversation (not a script)

This is how a first conversation **might** go, taken from the approved mockup. The AI chooses
what to say and do from what the user says and what it finds. The user can go anywhere at any
moment ("actually, set up my phone first", "skip all that, let's just talk", "can you also make
it call me every morning?"). Nothing below is a fixed order. Only the look, the motion and the
card designs are fixed.

### 5.0 It is already working before you type (owner-approved, 2026-12-13; overrides the order below)

The owner's words: "first .5 sec after, first card in setup is a provider if not set up, then the
AI starts working right away: I found this, what do you need me for? ... how the AI works even
when the user is not typing."

**A. Core looks around before the chat is on screen.**
- Core runs its detectors when it first starts (install or first boot), not when the chat opens:
  - Codex and its ChatGPT sign-in; Claude Code and its sign-in;
  - Ollama and which model fits the GPU;
  - Tailscale and the machines on it (for example WORK-PC);
  - `gh` and its sign-in; API keys already in the environment.
- By the time the wake animation ends (2–4 s), the results are in.

**B. About 0.5 s after the chat appears, the first card is the brain card, if there is no brain.**
- There is no AI yet, so Core itself shows it, not the model. It does not wait for the name or
  for any typing.
- The card is already filled from step A: a tile that was found says so ("Claude Code · found,
  signed out"), and the local tile already knows Ollama and the model that fits.
- Hovering or focusing the ChatGPT tile starts fetching the code, so it shows at once.
- Found but broken: the exact error and one fix button, for example "Codex is installed but
  signed out · Sign in".
- Typing before there is a brain:
  - The paste guard still works; it lives in the app.
  - Common questions get Core's short built-in answers.
  - Anything else is kept and answered by the AI later: "I'll answer that the moment I have a
    brain. Pick one above, it takes a minute."
- If a brain was found and works, there is no brain card at all. Core runs the five-word test,
  shows it as proof, and the AI starts at once (step C).

**C. The moment a brain passes its test, the AI starts working, without waiting for the user.**
- Core starts the AI's first turn itself (no user message). The AI gets:
  - the findings from step A;
  - anything the user typed so far;
  - all the setup tools and the discovery tool.
- It opens with what it found and what it already did, then one question. For example:
  - "I found Codex signed in, GitHub connected and WORK-PC on your Tailscale. I checked GitHub
    (your 3 latest repos are cindro, …) and WORK-PC answers. What do you need me for?"
  - Then the "What do you want me for?" chips.
- It asks for the name inside that conversation, when it fits, not as a gate.
- The status line next to the face says what it is really doing ("Checking GitHub", "Testing
  WORK-PC"), from real tool calls only. Nothing is made up.

**D. It keeps working while you read or don't type.**
- The AI runs safe checks in the background as its own work: read-only checks, tests and
  pre-fetches. This is talker and worker jobs, so the chat never blocks.
  - While you read card 2, card 3's checks are already running.
  - The voice preview plays while a slow card works, so there is no dead time.
- Results land in the chat as they finish:
  - Done rows: "GitHub works · 3 repos". Anything that changed something has Undo.
  - Cards only for the user's part, waiting with the glow.
- Anything that changes settings, costs money, or sends something outside asks first, with a card
  or an approval. Secrets only ever go through vault cards.
- Typing cuts in at once. The AI answers you, and the background work keeps going or is dropped
  if you changed direction.
- "Stop", "just talk" or "skip all that" stops the background work. Setup ends when you say so.
- If the AI goes quiet for 30 s while work runs, the line reads "Still working · 0:45", not an
  invented step.

**E. Core pieces this needs.**
- Detectors at Core start, with cached results: V2.
- A brainless bootstrap. Core shows the brain card, holds queued messages, and has a small set
  of built-in answers.
- A Core-started AI turn, fired by events: a brain passes its test, a detector finishes, a card
  is done, or the user has been idle while work is pending.
- Background setup jobs with live `activity` lines for the status line: B2.
- Cut-in when the user types: C1.
- The same fallback later: if every brain fails, Core shows "I can't think right now: your
  ChatGPT sign-in expired" with one fix button.

1. **Wake.**
   - The screen starts black. A point of light breathes twice, then swells into Cindro's face.
   - The eyes open from a thin line and blink. Particles fly out, a soft glow settles and "Cindro"
     fades in.
   - Any tap or key skips it. Reduced motion is a fade.
   - The face then glides into the chat header and shrinks as the chat fades in around it.
2. **"Hey, I'm Cindro. What should I call you?"** It is typed at reading speed. You answer with a
   name field (Enter works) or by typing in the box.
3. **"Nice to meet you, Sam. Give me a second, I'm looking around this PC."**
4. **Checking what's already here.** Live rows for Codex, Claude Code, Tailscale and GitHub
   (Core's detectors).
   - **Things found:** "Codex and Claude Code are both signed in, GitHub is connected, and this PC
     is on your Tailscale. Want me to use all that?" Choose **Use them** or **Let me pick**. Use
     them runs a quick brain test as proof.
   - **Fresh PC:** "This PC is fresh, so let's start with the one thing I need: a brain."
5. **Brain card**, with four tiles:
   - **Claude Code:** sign in with your Claude plan.
   - **ChatGPT / Codex:** sign in with a code.
   - **Local model:** runs on this PC, free. It finds Ollama and a model that fits the GPU.
   - **API key:** OpenAI, Anthropic, Mistral or Gemini, through a vault card.
6. **ChatGPT sign-in.**
   - The code appears one character at a time, with one button, **Copy and open**, and a 15:00
     ring.
   - The status line reads "Waiting for you in ChatGPT".
   - If it fails, it shows the exact error and the fix.
   - Success gives the green "Signed in · ChatGPT" pill, a face bounce and burst, and the brain test
     as proof.
7. **"What do you want me for?"** Chips: Coding, Email & calendar, Phone calls, My PC, Research,
   Everything.
   - The reply sets expectations: "Got it. That's 4 quick cards, about two minutes."
   - Research works out of the box. Only the cards you need follow.
8. **The cards that follow, by what you picked:**
   - **Coding:**
     - GitHub: if already signed in, it just checks it.
     - Laptop:
       - If WORK-PC is seen on your Tailscale, "Use WORK-PC" runs 4 checks: connected, Codex
         installed, coding sharing on, this bot has access.
       - Otherwise: "Send link to my laptop" or "Use this PC".
   - **Email & calendar:** Connect Google ("I always ask before sending").
   - **Phone calls:** a vault card for the line key, then a test call.
   - **My PC:** "What I can do on this PC". Toggles with a **Show me** 3-second demo each. Running
     PowerShell always asks first.
   - **Always:** "While that settles, pick how I sound." Voice (Nova, Ember, Sage, each with a live
     spoken sample) and chattiness (Short, Balanced, Chatty).
   - **Always:** the phone (§6.3).
9. **Bots are born.** "From what you told me, want me to make these bots? Each gets its own chat."
   - Proposed bots (for example Forge for code, Atlas for inbox and calendar, Echo for calls, Pilot
     for this PC, Scout for research) can each be unticked.
   - **Make them:** faces form one by one with a burst and join the side rail.
   - Then a **first job**. Forge, for example: "Check my repos for open pull requests" → "Found 2
     open pull requests in cindro. One has failing checks."
10. **"You're set, Sam."** Rows check off in turn (done, partly done or later), each later one with
    **Do it now**. Chips: **Show me around** (a 4-stop tour) and **Start a task**.

All through the first run (and any later setup conversation):
- **A glance at what's set up** (Brain, Accounts, Devices, Phone, Bots) fills in as things really
  work. It is a picture of what is done, not a to-do order. Tap one to talk about it.
- **The status line by the face** always says what is happening ("Looking around this PC",
  "Waiting for you in ChatGPT", "Making your bots").
- **Talk any time.** Ask "What's the difference between Codex and Claude?" and you get a real
  answer while the card waits. The model can only **show** cards; it can never finish a step
  itself.
- **"Skip all that, let's just talk"** works. Everything left goes to Finish setting up.
- **Paste guard.** A key pasted into the message box is caught before sending ("Caught a key before
  it was sent. It never reached me.") and becomes a vault card. Later throws it away.
- **Anticipation.** The next card's checks run while you read, and the ChatGPT code is fetched when
  you hover the tile.
- **"Moving from another PC?"** One card restores everything from your Core.
- **Same on Windows, Linux and Android.** Only the layout differs.

## 6. The card catalog (everything you can set up from chat)

Each entry lists:
- **Say:** example asks.
- **Card:** what the card shows.
- **Proof:** the real test.
- **Core:** the RPCs (verified against the daemon source by the unit that builds it; names marked
  *(verify)* still need checking).

### 6.1 Brains and providers
- **Say:** "add Claude as another brain", "use Gemini", "use my own OpenAI key", "use a local
  model", "use Claude for coding and ChatGPT for chat", "what happens if ChatGPT is down?"
- **Cards:**
  - Sign in to ChatGPT / Codex (device code), Claude Code (browser + code), a local model (find
    Ollama, pick a model), or an API key (vault card: OpenAI, Anthropic, Mistral, Gemini,
    OpenRouter, custom base URL).
  - **Brain per bot and role**: one card with Chat, Work and Phone, each "Use default" or a pick,
    with a live test.
  - A **fallback order**.
  - **Limits and usage** for each sign-in.
- **Proof:** "Say hi in five words" through that exact model.
- **Core:** `auth.chatgpt.login`, `auth.claude.login` + `auth.claude.code`, `vault.add`,
  `onboarding.select_model`, `profile.set`, `profile.test` → `profile.test.result`,
  `models.capabilities`.

### 6.2 Accounts and tools
- **Say:** "connect my Google", "connect GitHub", "let Atlas read my calendar", "add a tool server",
  "install the Notion add-on".
- **Cards:**
  - Google: OAuth through the browser, with scope ticks (read on, write off) and per-bot access.
  - GitHub: app or token.
  - Canvas.
  - Tool connections (add → test → on).
  - Add-ons from the catalog.
- **Proof:** the next calendar event, the latest repos, a tool's test call.
- **Core:** `connector.google.oauth.begin` / `.finish`, `connector.github.token.set` /
  `connector.github.app.set`, `connector.canvas.set`, `connector.grant`, `connector.list`,
  `mcp.add` / `mcp.test`, `plugins.catalog`.

### 6.3 The phone app
- **Say:** "set up my phone", "pair my phone", "I got a new phone".
- **Card (desktop):**
  - A QR code, the 6-digit code and a 5:00 ring.
  - The phone opens **this same chat**. The card shows "Same chat, now on your phone" and ticks the
    phone's steps live: notifications, keep awake, fingerprint approvals, recovery PIN, and what
    bots may use on the phone.
  - Then: "Try approving this with your fingerprint" (a harmless test notification).
- **Card (Android):** the camera scanner, or "Type it instead", then the same steps as cards.
- **Proof:** "Approved with your fingerprint."
- **Core:** `devices.pair_start{role:phone}`, `devices.changed`, `device.approval_key.register`,
  `recovery_pin.set`.

### 6.4 Phone calls and texts
- **Say:** "turn on phone calls", "let Echo make calls", "call me at 9 with my day", "screen my
  calls", "let bots text from my phone", "change the call voice".
- **Cards:**
  - Phone line key (vault card), number verify and caller ID.
  - Who answers, and a per-bot line.
  - Call voice (sample playback and speed).
  - Screening on/off.
  - Texts: the SIM permission on the phone.
  - Relay puck under More.
  - Quiet hours for calls.
- **Proof:** a test call rings your phone ("Hi, it's Cindro. Calls work."), or a test text.
- **Core:** `vault.add`, `phone.setup`, `phone.calls.settings` get/set, `phone.policy.list`, Twilio
  verify *(verify the exact method)*.

### 6.5 This PC (access)
- **Say:** "let bots use my PC", "can Pilot click for me?", "stop bots from running PowerShell",
  "lock Cindro when I'm away".
- **Cards:**
  - **"What I can do on this PC":** open apps and windows, type and click, read files in
    Documents, run PowerShell (asks first), watch the screen while working. Each is a toggle with
    a 3-second **Show me** demo.
  - The access level.
  - Windows sharing (the device provider).
  - Chrome connect (the extension).
  - The lock app (with phone unlock).
  - Consent prompts.
- **Proof:** the demo actually runs, for example Notepad opens and "hello" is typed.
- **Core:** `policy.mode.set` (may need your phone: "Waiting for your phone"), Windows engine
  sharing *(verify)*, `extension.pair_start` (host only).

### 6.6 Laptop, coding agents and other computers
- **Say:** "I got a new laptop", "code on my laptop", "install Claude Code on WORK-PC", "add my
  build box", "connect my Proxmox".
- **Cards:**
  - **Laptop:** "Send link to my laptop" (it installs itself and joins) or "Use this PC". A live
    checklist: connected · coding agent installed · sharing on · not paused · this bot has access.
    Each row has an in-place fix.
  - **Coding agents:** rows for Claude Code, Codex and Cursor ("Installed & signed in ✓" / "Sign
    in" / "Install"), with install progress lines.
  - **Add a computer:** a QR or code with a 5:00 ring.
  - **What the computer lends.**
  - **Remote machines:** pair, then a test command.
  - **Proxmox.**
- **Proof:** `whoami` on that machine, plus its OS and shell.
- **Core:** `devices.pair_start{role:client}`, `coding.install` *(verify)*, `workspace.folder.set`,
  `outpost.*`, `devices.overview`.

### 6.7 Folders and files
- **Say:** "give Forge my code folder", "sync Atlas's folder to my laptop".
- **Card:** a folder picker per bot and device, with the sync state and conflicts.
- **Proof:** a round-trip file appears on both sides.
- **Core:** `workspace.folder.set{bot,host,os,path}`, `workspace.sync_status`.

### 6.8 Bots
- **Say:** "make me a bot for my homelab", "make Forge orange", "give Atlas a calmer voice", "what
  can Scout do?"
- **Cards:**
  - **Hire a bot:** a proposal with a mini face, name, colour, job and brain. **Make it** forms
    the face with a burst.
  - **Look and personality:** a live preview cycling idle, thinking and happy.
  - **What this bot may do alone.**
- **Proof:** the bot says hi in its own chat.
- **Core:** `bots.propose` → `bots.hire`, `bots.identity.set`, `bots.voice.set`.

### 6.9 Voice
- **Say:** "change your voice", "talk less", "clone my voice for calls", "turn on Hey Cindro".
- **Card:** voices with a live spoken sample, chattiness (Short, Balanced, Chatty), voice clone
  (record → preview), wake word (Android).
- **Proof:** it speaks a line in the chosen voice.
- **Core:** `voice.list_voices`, `voice.preview_clone`, `bots.voice.set`.

### 6.10 Routines, briefings and reminders
- **Say:** "brief me at 8 every weekday", "remind me to stretch every hour", "check my PRs every
  morning".
- **Card:** the time (wheel), the days and time zone, which bot does it, and **Run now** as proof.
- **Core:** `onboarding.answer` (briefing), schedule create *(verify)*, `proactive.changed`.

### 6.11 Safety
- **Say:** "let bots do more on their own", "always let Forge push to my repos", "what can bots do
  without asking?", "set a recovery PIN".
- **Cards:**
  - **One slider**, "How much can bots do alone?", with live example sentences ("Forge would ask
    before: pushing code").
  - A **Standing OK** (exact text, revocable).
  - House rules.
  - Recovery PIN.
  - Restore points.

  Loosening always needs your phone.
- **Proof:** an example action shown as "would ask" or "would just do".
- **Core:** `policy.mode.set`, `recovery_pin.set`, standing OKs *(verify)*,
  `security.configuration_applied`.

### 6.12 Vault
- **Say:** "save my OpenAI key", "replace the Twilio key", or just paste a key (paste guard).
- **Card:** the vault card. Only the last 3 characters are ever shown again.
- **Core:** `vault.add`. The value is never in the store, logs, outbox or cassettes.

### 6.13 You
- **Say:** "call me Sam", "dark mode", "don't bother me after 9", "focus mode until 3".
- **Card:** a small inline "Done" card with **Undo**. No form is needed.
- **Core:** `ui.prefs.set`, `settings.set`, modes *(verify)*.

### 6.14 Moving and updates
- **Say:** "I'm moving to a new PC", "update Cindro", "go back to yesterday's settings".
- **Cards:** **Moving from another PC?** restores everything from your Core in one step. Update
  check and apply (host only). Restore point (with "This will: …").
- **Core:** `update.check` / `update.apply`, restore *(verify)*.

## 7. What Core gives the AI (power, with guard rails)

The AI is the one doing setup, so it needs real power. Core gives it that, and keeps the few
things that must stay safe.

- **Real tools for everything in §6.** Every RPC the app can call to set something up is also
  available to Cindro as a tool. Examples:
  - sign-ins (start the ChatGPT code, start Claude);
  - accounts (Google, GitHub);
  - tool connections and add-ons;
  - devices, pairing and lending;
  - phone and call settings;
  - voices;
  - bots (propose, hire, identity, brain per role);
  - routines and briefings;
  - folders;
  - permissions (through approvals).

  Plus:
  - running commands on this PC or the laptop, to install Codex or Claude Code, check versions
    and run tests;
  - **reading the current state of anything**.

  The AI decides the order and what to do; Core does not script it.
- **Discovery.** A "what's set up and what's possible" tool returns the live state of every area,
  with detectors: Codex, Claude Code, a ChatGPT sign-in, Tailscale, gh, keys in the environment,
  Ollama, the phone, laptops, accounts, sign-ins that are about to expire. The AI uses it to make
  suggestions and to answer "what can you do?".
- **Cards are a tool too.** The AI can show a card for the user's part (sign-in, vault, QR,
  choice, fingerprint test, approval). The card's result comes back to the AI as a tool result, so
  the conversation just carries on.
- **"Done" means proven.** What the glance and the Connected tiles show as set up comes from Core's
  own checks (a sign-in finished, a test call answered, a test approval signed), not from the AI
  saying so. If the AI thinks something works and Core's check says no, the AI is told and fixes
  it.
- **The guard rails stay:**
  - **Secrets never reach the model.** The vault stores the value, and the transcript gets only
    `<name> saved (…abc)`. The paste guard runs in the app before sending, and Core redacts as a
    second line of defence.
  - **Risky changes need the user.** Loosening permissions, letting bots run commands without
    asking, and paying for things all go through approvals ("Waiting for your phone").
  - **The user can stop anything** (STOP, or just "stop").
- **`setup.state` and `setup.changed`.** The live picture of what's set up, the same on every
  surface. The glance, the Connected tiles and the "Finish setting up" list (things the user said
  "later" to) all read from it.
- **Anticipation.** While the user reads, Core pre-runs checks the AI is likely to need next.

The new pieces (the setup tools for the AI, discovery, `setup.state` and `setup.changed`, cards as
a tool with results) need Core units: tasks V1, V2, V5 and V18 in the todo list.

## 8. Build order

1. **Core:**
   - Setup tools for the AI covering everything in §6.
   - Discovery and detectors.
   - Cards as a tool whose result goes back to the AI.
   - Proof checks, and `setup.state` / `setup.changed`.
   - Tests: a live test where the AI, given only "set up phone calls", does the work and shows only
     the cards it needs (V1, V2, V5, V18).
2. **App:** the card system in B+ style (the shared card shell, live rows, ring, proof pill, vault
   card, paste guard, intent chips, Finish setting up tray, progress dots). Strict TDD: Vitest
   for state, Playwright for flows, and a live test against real jarvisd. The vault value is
   checked absent from the DOM, store and outbox.
3. **The first run** (§5) on Windows, Linux and Android, with videos.
4. **Every card in §6**, each with its proof and its failure path, reachable from chat, Ctrl+K and
   the Connected tiles.

## 9. Still open (the user decides)

- Whether found sign-ins are used automatically or only after "Use them".
- What is required and what is optional (today only a brain is required).
- A playful or a calm tone.
- The vault card's key suffix ("Saved to the vault · OpenAI …a3f"). S11 shows no suffix: the app
  would have to keep part of the key to show one, so it needs Core to report it (for example
  `settings.get api_keys_set{openai: "…a3f"}`). Until the user decides or Core reports it, the
  card says "Saved to the vault · {brain}". Brain keys never reach the model, so the "What I was
  told" note does not apply to them.

## 10. Standing rule

When the user approves something (a design, a flow, an idea), write it into a plan `.md` in the
repo **before** building it, so it survives a lost context. This file is one of those. The rule
is also in `AGENTS.md`.
