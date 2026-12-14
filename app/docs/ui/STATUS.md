# New app: what already exists (read this before starting anything)

Written 2026-12-13 after the owner caught me redoing finished work. **Rule: before any new
workflow or doc, check this list. Reuse; never regenerate.**

## Already done (do not redo)

| What | Where | Made by |
|---|---|---|
| **Feature catalog**: 178 features plus X1–X10, each with what, where and RPCs | `app/docs/FEATURES.md` | Earlier workflow |
| **Inventory**: 56 screens, 28 overlays, 20 flows, 188 features, each mapped to a place | `app/docs/looks/sim/shared/inventory.json`, `INVENTORY.md` (validators `validate-inventory.mjs`, `list-actions.mjs`) | Earlier workflow |
| **Build plan**: 8 milestones, 68 units (M0 F00–F13, M1 S01–S12, M2 P01–P09, M3 L01–L08, M4 N01–N09, M5 A01–A08, M6 V01–V04, M7 R01–R04), with a TDD loop, a review gate, and parity and removal gates | `app/docs/PLAN.md` | Earlier workflow |
| **Design**: anticipation, glossary, flows, a11y, decisions (§8–§12) | `app/docs/DESIGN.md` | Earlier workflow |
| **Architecture and protocol** | `app/docs/ARCHITECTURE.md` | Earlier workflow |
| **Ripping out QML and Compose**: already planned as PLAN.md **M7 (R01–R04)**, gated on parity (V01). **The owner waived the sign-off (2026-12-13): delete it from main when M7 comes; the old code stays on old branches.** | `app/docs/PLAN.md` §4 M7, §5 | Earlier workflow |
| **F01 scaffold**: React root, Tauri shell with `--selftest`, Android project, CI | `app/`, `.github/workflows/app-ci.yml` | Done, reviewed |
| **F02 tokens and primitives**: the app's own B+ tokens and generator (`app/design/`), theme, motion (MOTION.md §2), contrast, bundled fonts, and 13 primitives (Button, HoldButton, CommitButton, Skeleton, EmptyState, ErrorState, CopyButton, IntentChip, ReceiptPill, Toggle3, AskCindro, NextLane, HostOnlyNote) plus the gallery, with tests | `app/design`, `app/src/design`, `app/src/ui`, `app/src/gallery` | **Done (B+)**, branch `app/F02-bplus` |
| **F11 desktop bootstrap**: the launch flag parser (QCommandLineParser parity, `--help`, Qt-only flags ignored), one instance per user and per product (Linux socket + 0600 `flock`, Windows mutex + user-only pipe; wire-compatible with the Qt shell; `cindro-preview` for the Preview), commands queued until the UI calls `instance_ready`, `launch_flags` + `instance://command` (toggle carries `shown`), `--hotkey` saved to `hotkey.json`, `--selftest` printing `core=connected|unreachable` (live against jarvisd in app-contract), the link retrying until the admin key appears; live double launch and relaunch in app-rust on Linux (xvfb) and Windows | `app/src-tauri/src/desktop`, `app/src-tauri/src/lib.rs`, `app/src/native/`, branch `claude/app-f11-desktop-boot` | Done; review fixes landed. Left for other units: `--shot` (N09), `--sync-once`/`--pair-once` (N06) exit 64 until then; registering the saved hotkey (N02). Windows code is checked here only by a cross-target clippy; its live test runs in CI |
| **F03 face renderer**: the living bot face from the shared face spec. It has 7 bodies, 13 states, 7 personalities and 17 tricks. It shows Core's `face_state`; the client adds only offline, listening and talking. Loops and tricks are Web Animations on the compositor, with no per-frame React. It also has blinks, glances, pointer tracking, hover and press, and taps. It holds a still pose under reduced motion, under 22 px and when offline. The fixtures match within 1e-3 in Vitest and in the browser, and ten idle faces run at 60 fps. The live test is in F04's contract file (PLAN.md F03). Hooks for later units: `FaceHandle.play` and `blink`. The wake, glow and born animations are not F03 (PLAN.md F03, "Not in F03") | `app/src/face/`, `app/tests/e2e/face*.spec.ts`, the gallery's Face stories, face tokens in `app/design/tokens.json` | **Done**, branch `app/F03-face` (pushed as `claude/app-f03-face`) |
| **F04 Contract A link**: CoreLink with WsLink, FakeLink and TauriLink on one conformance suite; the Rust ControlConn and app-wide Link (reconnect loop, window refcount, ping handshake); config resolution; error copy; the method inventory; the live jarvisd harness and contract tests | `app/src/protocol`, `app/src-tauri/src/{config.rs,link/}`, `app/tests/contract`, branch `claude/app-f04-link` | Done, in review |
| **F06 outbox and resume**: outbox with exactly-once `request_id`, persisted with the per-session cursor (localStorage / app-data file); on every connect `session.subscribe` of the windows' union with `since_seq`, `events.since` catch-up, then the flush; seen events dropped; `session.replayed` with a count; secure calls never queued (`offline_secure`); `CoreLink.watchSessions/send/outbox/onOutbox/retrySend/discardSend`; `contractA/events.ts`; `store/connection.ts` (`waiting`, `failed`, `replayedCount`, `caughtUp` only after a connect's resume with new events). `client_message_id` = `request_id`; cursor saves debounced; retryable stops re-flushed while connected; Rust call timeouts. TS and Rust share `tests/vectors/{outbox,resume}.json`; live kill/restart and mid-turn cut (socket kept down until the turn is stored) tests pass | `app/src/protocol/{outbox,resume}.ts`, `app/src/protocol/link/localResume.ts`, `app/src/store/connection.ts`, `app/src-tauri/src/link/{outbox,resume,subscriptions}.rs`, branch `claude/app-f06-outbox` | Done, in review |
| **F07 test harnesses**: `startJarvisd({bin, mockBrain, env, logDir})` / `withJarvisd` with an allowlisted env and inert model CLIs (no real model is ever called), its own process group, cleanup when the runner dies, fast failure on a dying daemon, a port wait plus an "is it ours" ping with retries, and logs kept on failure; the shared `tests/vectors/harness.json` that the Rust starter (`contract.rs` `try_start`) reads too; a scripted OpenAI-compatible mock brain; session helpers; a full live turn (question, job, `order_propose` approval with the PIN, order active, reply); the cassette recorder (redacts secret leaves, the pair code, provider keys and base64, keeps shapes, stable `model-N` ids), the cassette daemon (per connection, matched by method and params; Core's frames in recorded order, replies re-addressed to the client's ids, so F06's resume may reorder independent calls; a stalled reply fails loudly with 1011) and one cassette recorded from live jarvisd. It is replayed byte for byte to a raw socket that sends the same frames; the WsLink replay checks results, not bytes. The nightly drift check (`cassettes:drift`, `app-nightly.yml`); `scripts/app_live_smoke.py`. Core: `JARVIS_API_BASE_URL` (loopback only) via a separate Core PR with its own ctest | `app/tests/contract/harness`, `app/tests/fake-daemon`, `app/tests/vectors/harness.json`, `scripts/app_live_smoke.py`, branch `claude/app-f07-harness` | Done, in review |
| **F08 stores, selectors, clock**: pure `ingest` reducer over Core events and RPC results (sessions, bot map, jobs, approvals, questions, calls, X5 security waits; list results replace what they cover; receipt-time liveness), the one activity ladder with "Starting", "Still working · m:ss" and a fading Done/Stopped, the shared clock, reminder dedupe, Simple/Detailed filter, Query client with event invalidation and reconnect refetch, lint rule `cindro/no-link-in-components`; live turn on jarvisd builds the same thread as `session.history` | `app/src/store/{ingest,clock,reminders,view}.ts`, `app/src/store/selectors/{activity,security}.ts`, `app/src/query/*`, `app/tools/lint-rules/no-link-in-components.js`, branch `claude/app-f08-stores` | Done, in review |
| **F09 shell**: the B+ frame per BRIEF §3 (desktop top bar 56 Home · Team · Inbox, ask bar on Ctrl+K with the Ask dialog in `?ask=`, NowPill, ConnectionPill as the offline banner, STOP as a quiet hold, the Cindro face opening the Cindro sheet in `?sheet=`; compact strip, bottom bar and floating ask bar; `/setup` without bars), layout math, TanStack routes with fallbacks and search params, deep-link mapping with origin checks, the dev-link WsLink for browser e2e, services that re-seed the list slices on every connect, pages that claim nothing before Core answers (X9) with a next step on every empty state, Esc layers with focus trap and return, MotionRoot in a LayoutGroup, the allowlisted Query cache persister. Review fixes (A1–A15, B1–B13, C1–C22) in, red/green pairs; e2e layout checks, visual baselines at all four size classes and the `@live` pill tests pass | `app/src/{shell,routes,services}`, `app/src/native/deepLinks.ts`, `app/src/query/persist.ts`, branch `claude/app-f09-shell` | Done, review fixes in |
| **S05 composer**: the e3 well (Enter sends, Shift+Enter a new line, IME safe, drafts per chat across restarts, Up recalls your last message), Send · Queue · Stop on one row ("Stopping…" until `final`), pending bubbles from the outbox to Core's echo (Sending, Sent ✓, Will send after this step, Waiting to send, Didn't send with Retry/Delete), images by paste, picker or drop with thumbnails and the can't-see-images hint, the `/` menu (Commands, Skills, Agents, Bots, Brains), the Chat · Plan · Co-worker pill, intent chips with Tab. Fake-daemon e2e (keyboard only, phone touch, motion), visual baselines, live and contract cases | `app/src/screens/chat/{Composer,SlashMenu,AttachmentChips,Message}.tsx`, `app/src/services/{composer,sender,bubbles,slash,images,holes}.ts`, `app/tests/e2e/composer*.spec.ts`, branch `claude/app-s05-composer` | Done; review fixes in, review pending |
| **F00 looks**: five clickable prototypes; the owner picked B+ | `app/docs/looks/sim/`, artifacts | Done |
| **Setup mockups** | `app/docs/reference/firstrun-mockup/` | Done |
| **Owner decisions**: B+, the four rules, the new map, motion, setup | `app/docs/ui/BRIEF.md`, `MOTION.md`, `SETUP-CHAT.md` | Done |
| **F10 lint rules, copy and glossary**: eslint-plugin-cindro (9 rules), `src/copy/glossary.json` (one source), `src/native/uiIntent.ts`. Review fixes landed: one glossary source, plurals and allowed phrases, dead-end copy, full JSX copy coverage, stricter card, faint, motion (plus timing tokens), link, id, secret-log and empty-state rules, paths from the app root, no rule on tests | `app/tools/lint-rules`, `app/src/copy`, `app/src/native/uiIntent.ts`, DESIGN §9 | Done, reviewed, fixes in |

## What the new decisions change in PLAN.md (small edits, not a rewrite)

- **F02:** done. The token values are B+ (`looks/sim/looks/b/look.css`) and the motion values
  MOTION.md §2. The primitives stayed; only their skin changed.
- **Rule 0, exactly:** the app's look (tokens, fonts, generator) never comes from the repo-root
  `design/` folder (a unit test checks it). **The one exception** is the shared face spec
  (`design/face-spec.json`, `face-fixtures.json`). It is a Core behaviour contract shared by
  Android, QML and the app (Core's `face_state` follows it), and F03 reads it on purpose. It holds
  no colour values, fonts or UI tokens, and every face colour comes from the app's tokens, so it
  is not a look leak (DESIGN.md Rule 0).
- **The shared face spec changed in F03** (`design/face-spec.json`; every copy regenerated):
  - `stateDecor` orbits (working, using_tool) are now cartesian `[cx, cy, r]` points on a
    50-unit circle about `center` [50, 52]. They were the prototype's `[radius, deg, r]`, which
    every renderer misread, so using_tool's second satellite drew far outside the face.
  - The badges have glyphs: blocked `?`, alert `!`, approval `!`.
  - New size floors and decor edge: `timers.minDecorSizePx` 32 (busy decor only at 32 px and
    up), `details.badgeMinPx` 40 (a badge never smaller than on a 40 px face), `details.badgeGlyph`,
    and `details.edge` (a thin ink edge on decor).
  - The Android copy (`android/app/src/main/assets/face-spec.json`) and `desktop/qml/FaceSpec.js`
    were regenerated. Android `versionCode` was bumped to 109.
  - Known and left alone: QML `BotFace.qml` still rotates the orbit about (50, 50), not the
    spec's `center` [50, 52], so its orbit is 2 units off-centre. It is a small error, and QML
    is deleted in M7.
- **S12 Settings shell and P01–P09 Settings pages:** replaced by the Cindro sheet (You, Connected,
  Safety, About) and the bot page (BRIEF §3). The features stay the same; the inventory says
  where each one goes.
- **Onboarding (S-unit):** follows SETUP-CHAT.md, including §5.0.
- **F09 re-pointed the M1 units** to the frame it built: S01 extends `TopBar` (no TitleBar), S02
  adds `ActivityRail`, S07 extends the existing `NowPill` and adds `NowSheet`, S10 fills the Ask
  dialog in `AskBar.tsx` (no Lens), S11 replaces the `/setup` page (no `routes/onboarding.tsx`),
  S12 fills the Cindro sheet's four tiles (no gear, no six sections). PLAN's F09 Outcome lists
  what F09 left, with owners.
- **Everything else** in PLAN.md stands as written.

## Mistakes this session (so they are not repeated)

- I launched a workflow to write 8 new "area specs" that overlapped FEATURES.md, the inventory and
  PLAN.md. It was stopped before it wrote anything.
- I wrote `ROADMAP.md` as new phases U0–U12, duplicating PLAN.md's milestones. ROADMAP.md is now
  only a pointer to PLAN.md.
- I made the `app/U2-foundations` worktree; it has been removed.

## Next real work

PLAN.md order, from where it stopped: F01–F03 are done; F04–F09 are built and in review (F06,
F08 and F09 with their review fixes); F10 is built, reviewed and its fixes are in; next are F11's integration, F12, F13, then M1. Each
unit is TDD, with its own PR, merged when green. CI runs in the background.
