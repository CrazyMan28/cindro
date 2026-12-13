# The UI v2 roadmap: every phase until done

Owner's order, 2026-12-13:
1. Do the whole UI, every phase and milestone. It is built, tested, live-tested, then its PR is
   merged when green.
2. Only after that, the setup chat.
3. Don't stop until everything is done, works, and feels like something we need and want.

Each phase is its own PR to `main`, merged by me when CI is green (the owner allowed this). Each
phase also sends videos as it lands.

**Working rule (owner, 2026-12-13):** never stop at a PR to watch CI. Open the PR, let CI run
in the background (events wake me), and keep building the next phase. A red check is fixed when
it arrives.

Read first: `BRIEF.md` (look and map), `MOTION.md` (animation, interaction, seamlessness),
`SETUP-CHAT.md` (setup).

## UI

| # | Phase | What "done" means |
|---|---|---|
| U0 | **The plan** | BRIEF, MOTION, SETUP-CHAT and this roadmap committed; PR #853 merged. |
| U1 | **Area specs** | One spec per area in `app/docs/ui/0X-*.md` (foundations, Home+Ask+Inbox, Team and bot page, chat, Cindro sheet, setup and connect, native surfaces, task screen+voice+calls). All 188 features placed, each with states, motion moments, keys and gestures, words, and tests. A coverage check (none missing). PLAN.md M1–M3 and DESIGN.md §0–§7 rewritten to match. |
| U2 | **Foundations** | B+ tokens (dark and light) replace the F02 placeholder tokens. The `motion.ts` system from MOTION §2, the canvas FX layer (glow, particles), and the frame probe. Primitives rebuilt on B+: button, pill, card, sheet, toast with Undo, hold-to-approve, skeleton, face (truthful states), live ring, terminal tail, wave, and the Ask palette shell. The gallery shows all of them in both themes. |
| U3 | **Data layer** | The daemon client (Contract A WebSocket), the stores, a persisted snapshot, `since` catch-up, a fake daemon for tests, the live-test harness. |
| U4 | **Frame and Home** | The top bar and the Android bottom bar; the ask bar and Ctrl+K; STOP; the Cindro face. Home: Needs you, Happening now, Coming up. Live cards and the approve flow. |
| U5 | **Team and the bot page** | Team, hire a bot, the bot page (chat entry, work, what it can do, how it thinks, memory, skills, routines, voice, folders), and face → page motion. |
| U6 | **Chat** | Streaming, tool rows in plain words, cards in chat, the composer (paste guard, drafts, cut-in), approvals, Done + Undo, attachments, copy. |
| U7 | **Inbox** | Needs-you, updates, messages and captures. Swipe actions and the triage keys. |
| U8 | **The Cindro sheet** | You, Connected (tiles that turn red and open setup cards), Safety (one slider, Standing OKs, vault, PIN, STOP, restore points), About. |
| U9 | **Task screen, voice and calls** | Task screen tabs (Computer, Code, Browser, App, Canvas, Replay) with card → screen motion; the voice overlay; the calls screen and live call card. |
| U10 | **Native surfaces** | Windows/Linux: tray, notifications, global ask hotkey, window chrome. Android: notifications, share target, quick tile, biometric approve, haptics. Tauri builds for all three. |
| U11 | **Polish and ship** | Full feel pass (MOTION §6 on every area), both themes, reduced motion, low-power mode, a11y (axe), performance budgets, all videos, live test on real jarvisd. The release build is merged. |

| U12 | **Rip out the old UI** | Only after U11 is merged, the new app covers every feature (the coverage check from U1 passes against the real app), and the owner has run it on their Windows PC and Android phone. Then one PR deletes the QML desktop app (`desktop/`: `cindro-sidebar`, `Bridge`, `qml/`) and the Compose UI in `android/`, switches `packaging/` (install.sh, AppImage, bootstrap) and the CI and release workflows to the Tauri app, and updates AGENTS.md, CLAUDE.md and README. The daemon, `core/` and `computer-use/` stay. `windows/` is checked first: what it uses from the old UI moves to the new app, but nothing in `core/`, `daemon/` or `computer-use/` changes for it. |

## Then the setup chat

| # | Phase | What "done" means |
|---|---|---|
| S1 | **Core: setup power for the AI** | Detectors at Core start (V2); the setup map and proofs (V1, V5); `setup.state`/`setup.changed`; cards as a tool whose results go back to the AI; the discovery tool; guard rails (vault-only secrets, approvals). Live test: an AI given "set up phone calls" does it. |
| S2 | **Core: before and after a brain** | SETUP-CHAT §5.0: the brainless bootstrap (brain card at about 0.5 s, held messages, built-in answers); a Core-started AI turn when a brain passes its test, and on events; background setup jobs with activity lines; cut-in. |
| S3 | **App: the card system** | Card anatomy (SETUP-CHAT §3) in B+ with every motion moment; the vault card and paste guard; the Finish setting up tray; the glance at what's set up. |
| S4 | **App: the first run** | The wake, the brain card, sign-ins (ChatGPT code with ring, Claude Code, local, key), the AI taking over, chips, bots born, "You're set". On all three platforms. |
| S5 | **Every card** | SETUP-CHAT §6.1–§6.14, each with its proof and a live test. |
| S6 | **Feel and ship** | The full feel pass, videos and a live run from a fresh PC and from a PC that already has things. Merged. |
