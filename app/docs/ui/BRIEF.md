# Cindro app UI v2: the brief

This is the anchor for every UI spec in `app/docs/ui/`. It records the user's decisions. Where an
older doc (DESIGN.md §1–§7, PLAN.md M1–M3, FEATURES.md "where" notes, the prototypes) disagrees,
this brief wins.

## 1. Decisions (from the user)

1. **The look is B+ "Paper plus".**
   - **Dark is the default.** Light is built to the same standard, never as an afterthought: every
     screen is designed, reviewed and screenshot-tested in both themes.
   - **From B:** warm paper surfaces, an Instrument Serif display face with Inter for UI text,
     pill buttons, soft shadows, terracotta for "needs you", blue for "live", green for "done".
   - **Live work on cards (from C):** a progress ring with the percentage, a 3-line live terminal
     tail for coding, page flips for research and other work, and a sound wave for calls.
   - **Glow only when needed (from A):** a soft pulsing glow behind a bot's face only while that
     bot is waiting on the user. Nothing else glows.
   - Values to start from are in `app/docs/looks/sim/looks/b/look.css` (`--p-*` tokens, light and
     dark).
2. **A whole new UI (Rule 0, unchanged).** Nothing visual or structural comes from the QML or
   Compose apps.
3. **The prototypes are a look reference only.** The clickable prototypes in
   `app/docs/looks/sim/` were built by mapping the old feature list onto screens one-to-one. Their
   colours, type, spacing, faces, glow and live cards are approved. Their **screen structure is
   not**: in particular the 22-page Settings sidebar, per-bot segmented controls and toggle lists
   are rejected. Their code (string templates that redraw the whole screen) is never ported.
4. **Simplify.** The user's words: the old settings "look like QML" and have "bad user interface
   and bad interactivity". Fewer places, fewer words, fewer controls, more doing by talking.
5. **Scope.** Windows, Linux and Android only. No web, no TUI, nothing for Apple.

## 2. The four rules of the new structure

1. **If you can say it, you don't need a setting.** Anything the user can ask for in chat
   ("don't call me after 9", "let Forge push to GitHub without asking", "use Claude for coding")
   is done by Cindro, which answers with a small "Done" card that has **Undo**. Settings exist
   only to see and undo what is set, and for the few things chat can't do safely (secrets,
   pairing, the recovery PIN).
2. **Things live where you use them.** Everything about a bot lives on that bot's page: its
   brain (model per role), what it may do alone, memory, skills, routines, voice, folders and
   notes. Nothing about a single bot lives in a global Settings list.
3. **Problems come to you.** Anything broken, expiring or half-set-up shows up as a card where the
   user already is (Home's "Needs you", the chat that needs it, a red tile in Connected), with
   the exact error in plain words and one fix button. The user never hunts through Settings.
4. **Good defaults; extras hidden.** Each screen shows the few things most people need. Rare and
   expert options are reachable through search (Ctrl+K), chat, or a "More" fold. They are never
   shown by default.

## 3. The new map

| Place | What it is |
|---|---|
| **Home** | Today. Three parts: **Needs you** (approvals, questions, problems with a fix button); **Happening now** (live work cards); **Coming up** (routines, reminders, briefings). Plus the ask bar. |
| **Team** | The bots. Each bot has **one page**: its chat, its work, what it can do, how it thinks. This is where everything per-bot lives. Hire a bot from here. |
| **Inbox** | What came in: needs-you items, updates, messages and captures. |
| **Ask (Ctrl+K and the ask bar)** | Find or do anything from anywhere: go to any place, any bot, any chat, any memory, any setting, or just ask Cindro. This replaces menus. |
| **Task screen** | Opens from any job card to watch the work full size: Computer, Code, Browser, App, Canvas, Replay. |
| **The Cindro sheet** (replaces Settings) | Opened from the Cindro face or avatar. Four short tiles, no sidebar: **You** (name, voice, theme, quiet hours, notifications); **Connected** (accounts, tools, devices, phone, folders, remote machines, as tiles; a tile turns red when it needs fixing and opens a setup card); **Safety** (one "how much can bots do alone" slider with live example sentences, Standing OKs, the vault, recovery PIN, STOP and restore points); **About** (usage, updates, backups). |
| **Setup chat** | The first run is a chat with cards (§6). Afterwards the same cards appear in any chat when needed, and "Finish setting up" is a quiet tray. |

**Navigation:**
- Desktop: a slim top bar with Home, Team and Inbox, then the ask bar. On the right: the live
  status, the STOP button and the Cindro face (which opens the sheet).
- Android: a bottom bar with Home, Team and Inbox, and the ask bar floating above it.
- No hamburger menus. No Settings tab.

## 4. Interaction rules (the part prototypes cannot show)

- **Motion shows where things go.** A tapped face grows into its bot page, a job card opens into
  the task screen, an approval card turns into a "Sent" pill, and a sheet rises from the control
  that opened it. Shared-element transitions use springs, run at 60 fps and are never decorative
  only. Reduced motion turns them into fades.
- **Instant.** Every press responds within 100 ms. Safe changes (pins, notes, reorders, prefs)
  are optimistic with an honest rollback. Security changes are never optimistic; they show
  "Waiting for your phone". Loading shows content-shaped outlines after 150 ms, never spinners.
- **Undo, not "are you sure?".** Every reversible action gives a 6-second Undo toast.
  Confirmation stays only for what can't be undone (forget a device, delete a memory for good,
  restore a restore point), and it says exactly "This will: …".
- **Gestures.** Hold to approve (600 ms ring). On Android: swipe a card right for OK and left
  for "Not now", drag to reorder, pull down to refresh, and a long-press for the quick menu.
  Haptics on Android for approve, deny, done and error.
- **Keyboard first on desktop.**
  - Ctrl+K reaches everything; every action has a shortcut, listed by `?`.
  - Arrow keys move through lists, Enter opens and Esc closes the top layer. Esc never stops
    work.
  - Ctrl+. stops the current turn.
- **One main action per card.** Up to about ten things to touch per screen. Plain words only
  (the DESIGN.md §9 glossary).
- **Live.**
  - Faces show the real state (the `truthfulStates` ladder).
  - The activity line by each face says what the bot is doing right now.
  - Live cards update in place, never by reloading.
- **No dead ends.** Every empty, error or offline state has a next step.

## 5. How the UI gets built (gates)

Each area is first built in the real app (React, the real components) with sample data, recorded
as a short video at desktop and phone sizes in dark and light, and sent to the user. On
2026-12-13 the user said to build the whole UI without stopping ("do all of UI, don't stop until
all done, merge own PR when green"). The videos are still sent as each area lands. The user
reviews them as they come, and doesn't block the next area.

The order of areas:
1. The frame and Home.
2. The bot page.
3. Chat.
4. Inbox.
5. The Cindro sheet.
6. Setup.

Two extra Plan-review blockers apply to every unit:
- **It reads as a list of toggles or the old settings sidebar.** This fails.
- **It looks like the QML app.** This fails.

## 6. The setup chat (everything the user approved)

**There is no set flow and no script.** Setup is a conversation with a capable AI that has real
tools. Anything the user has in mind, in any order and at any time, gets set up or done from chat:
another brain, the phone, phone calls, PC access, accounts, devices, voice, routines, safety,
keys, or anything else. The AI does the work itself and shows a card only for the user's part
(a sign-in, a secret, a QR scan, a choice, an OK). It ends when the user says it ends. Secrets
never reach the model, and risky changes still need the user's OK. The full plan is in
**`SETUP-CHAT.md`**. Motion, interaction and seamlessness are in **`MOTION.md`**, and the order of
all phases is in **`ROADMAP.md`**.

The list below is the approved content of a first conversation (look, cards and moments). It is
an example, not a fixed order.

1. **Wake.**
   - The screen starts black. A point of light breathes twice, swells into Cindro's face, and the
     eyes open from a thin line and blink once.
   - Particles in the bot's colour fly out, a soft glow settles, and "Cindro" fades in.
   - Any key or tap skips it. Reduced motion is a fade.
   - The face then glides into the chat header and shrinks as the chat fades in around it.
2. **It is already working before you type** (SETUP-CHAT §5.0). Core checks the PC at first
   start. About 0.5 s after the chat appears, if there is no brain, the first card is the brain
   card, filled with what was found. The moment a brain passes its test, the AI starts on its
   own: "I found this… what do you need me for?" It asks the name when it fits.
3. **Detect what's already there.** Codex, Claude Code, a ChatGPT sign-in, Tailscale, gh and keys
   in the environment are found, and one **"Use them"** card covers them all. If nothing is
   installed, the first card is a sign-in: Claude Code, ChatGPT/Codex, a local model, or an API
   key.
4. **"What do you want me for?"** chips (Coding, Email & calendar, Phone calls, My PC, Research,
   Everything) decide which cards follow.
5. **Pick a brain.** One card with big tiles. On Android it is a bottom sheet.
6. **ChatGPT device-code sign-in.**
   - The code appears one character at a time, with one "Copy and open" button.
   - A ring around a small face counts down the 15 minutes.
   - The exact error, in plain words, comes with one fix button.
   - Success squishes the card into a green "Signed in" pill, and the face bounces and bursts.
7. **Proof, not checkmarks.** Every card ends with a real test (a test message, a test call, a
   test approval).
8. **Vault cards.** A lock, one masked field, and "Goes straight to Cindro's vault. I never see
   it." Save turns into a check. The model only ever hears "saved (…a3f)".
9. **Paste guard.** A key pasted into the message box becomes a vault card and never reaches the
   model.
10. **Phone joins the same chat by QR mid-setup.** Then: "Try approving this with your
    fingerprint."
11. **Permissions as a preview.** "Here's what I can do on your PC": toggles, each with a
    3-second demo.
12. **Voice and chattiness picker** with a live preview, played while other cards work.
13. **"Moving from another PC?"** restores everything from the user's Core in one step.
14. **Bots are born at the end.** They are proposed from what the user said, their faces form,
    and then they do a first real task.
15. **A glance at what's set up** (Brain, Accounts, Devices, Phone, Bots) fills from Core's
    proofs, not from a to-do order. Tap one to talk about it.
16. **Skip anything.** "Later" puts a step in a quiet **Finish setting up** tray. "Skip all that,
    let's just talk" works.
17. **Anticipation.** The next card's checks run while the user reads, and the ChatGPT code is
    fetched on hover.
18. **No dead ends.** A failure is a card with the exact error and one fix button (build it,
    paste box, retry).
19. **Talk during setup.** The user can ask anything mid-setup ("Codex or Claude?"). The AI does
    the work with real tools. A step counts as done only when Core's proof passes, never because
    the model says so.
20. **Setup never ends.** The same cards appear in any chat when a bot needs something ("set up my
    phone" brings the pair card back). The Connected tiles open these same cards.
21. **"You're set"** summary: items check off in turn, with "Do it now" for anything skipped. The
    chips become "Show me around" and "Start a task".
22. **Cindro is a personal app for one user.** There is no licence or starter-model talk.

Still open for the user to decide:
- Whether found sign-ins are used automatically.
- What is required versus optional.
- A playful versus a calm tone.
- The vault card's key suffix ("Saved to the vault · OpenAI …a3f"). S11 shows no suffix: the app
  would have to keep part of the key to show one, so it needs Core to report it (for example
  `settings.get api_keys_set{openai: "…a3f"}`). Until the user decides or Core reports it, the
  card says "Saved to the vault · {brain}". Brain keys never reach the model, so the "What I was
  told" note does not apply to them.
