# Cindro app: build plan

This plan builds the new React 19 + Tauri 2 app (Windows, Linux, Android) to full parity with FEATURES.md, then removes the QML desktop UI and the Compose Android UI. Each unit is written under **strict TDD**, **live-tested against a real `jarvisd`**, and **code-reviewed** before merge.

> **Rule 0: a whole new app.** The React app is a completely new UI. Its style, layout, animation, GUI and interactions are designed new, from FEATURES.md and the approved first-run flow only. Nothing visual is taken from the QML or Compose apps: not their screens, not their layout, not their motion and not their look. In particular, **the app's look (tokens, fonts, generator) never comes from the repo-root `design/` folder**: not `design/tokens.json` (the QML/Compose palette, type and radii), its fonts or its generator. It has its own design system in `app/design/` (tokens, type, motion) that generates `app/src/design/tokens.{css,ts}`. **The one exception** is the shared face spec (`design/face-spec.json`, `face-fixtures.json`): a Core behaviour contract shared by Android, QML and this app (Core's `face_state` follows its `truthfulStates`), which F03 reads on purpose. It is not a look leak: it holds no colour values, fonts, type or UI tokens, only the bot's identity and behaviour, and every colour the face draws comes from the app's own tokens or the bot's colour (DESIGN.md Rule 0 has the full reasoning). The look is chosen by the user from three complete options (unit F00) before any screen is built. A unit that looks like the QML app fails the Plan review.

- Scope: FEATURES.md (178 items).
- Design: DESIGN.md.
- Architecture and test stack: ARCHITECTURE.md.
- Branch flow (AGENTS.md): units merge into `feat/react-app`, then `dev → qa → PR qa → main`. The user merges to `main`. Nothing is pushed directly to `main`.

## Contents

1. Milestones and waves
2. How a unit is built (TDD loop)
3. Review gate (every unit)
4. Work list (all units)
5. Parity gate and removal gate
6. Risks and spikes

---

## 1. Milestones and waves

| Milestone | Goal | Units | Can start when |
|---|---|---|---|
| **M0 Foundation** | The user's pick of the look, scaffold, tokens, faces, protocol (A, C, AgentPhone), outbox, harnesses, stores, shell, lint | F00–F13 (14) | Now (F01 first; F00 before any visual unit; then F02–F13 per the dependency table) |
| **M1 Core screens** | Connect, Home, Bots, Chat, composer, cards, Now, panel, Inbox, Ask, onboarding, Settings shell | S01–S12 (12) | F04, F06, F08, F09 merged (S units list exact deps) |
| **M2 Settings and libraries** | Every Settings section and the library screens | P01–P09 (9) | S12 merged |
| **M3 Stage, live and comms** | Computer, Code, Browser, App, Canvas, Replay, voice, calls, overlays, manifest pages | L01–L08 (8) | S04 + F12 (L01), others per table |
| **M4 Desktop natives** | Rust shell integrations for Windows and Linux | N01–N09 (9) | F01, F11; parallel with M1–M3 |
| **M5 Android natives** | Kotlin plugins | A01–A08 (8) | F01, F05; parallel with M1–M3 |
| **M6 Parity and hardening** | FEATURES.md audit, live acceptance suite, perf/a11y/visual baselines, beta | V01–V04 (4) | All of M1–M5 merged |
| **M7 Removal** | Delete the QML desktop UI, the Windows Qt shell UI and the Compose UI; switch packaging and CI | R01–R04 (4) | V01 says 178/178 and the user signs off |

**Total: 8 milestones, 68 units.**

Suggested waves for parallel agents. Each wave runs its units concurrently; a unit only waits on its listed deps.

| Wave | Units |
|---|---|
| W1 | F01 |
| W2 | F00 (the user picks), then F02, F03 (visual); F04, F05, F10, F11 (no look) |
| W3 | F06, F07, F08, F09, F12, F13, N01, N02, A01 |
| W4 | S01–S12, N03–N09, A02–A08 (deps permitting) |
| W5 | P01–P09, L01–L08 |
| W6 | V01–V04 |
| W7 | R01–R04 |

---

## 2. How a unit is built (TDD loop, mandatory)

1. **Claim** the unit. Create the branch `app/<unit-id>-<slug>` from `feat/react-app`.
2. **Red.** Write the tests listed under *Tests first*: unit and component (Vitest), contract cases (live jarvisd) for any new method, a Playwright spec against the fake daemon, a `@live` spec when the flow touches Core, Rust or Kotlin tests for native code, and the screenshot spec. Commit as `test(<unit>): …`. These tests **must fail** at this point (CI on the commit shows red).
3. **Green.** Implement the smallest code that passes. Copy goes in `copy/`, tokens only (no raw numbers), cards pure, effects in services.
4. **Record.** If the protocol surface changed, re-record cassettes from the live harness (`bun run cassettes:record <unit>`). Commit the redacted cassettes.
5. **Live.** Run the unit's *Live test* (below) and paste its output into the PR.
6. **Verify.** `bun run verify` locally: lint, typecheck, unit, contract, e2e:fake, e2e:live, visual, cargo, plus android when the unit touches it.
7. **PR** to `feat/react-app`, with a checklist of the FEATURES.md items covered (ticked only by the V01 audit, not by the author).
8. **Review gate** (§3). Merge only when all four reviewers pass and CI is green.

**Definition of done (applies to every unit, on top of the unit's own list):**

- The tests were written first and are now green.
- Coverage holds (`protocol/`, `store/`, `cards/` ≥ 90% lines; overall ≥ 80%).
- No lint waivers.
- Screenshots reviewed in dark and light at compact and expanded.
- Reduced motion verified.
- Every new empty or error state has an action.
- No banned glossary words.
- The live test is green.
- The FEATURES.md items listed are demonstrably covered.

---

## 3. Review gate (every unit)

Four independent reviewer passes run on the PR diff (subagents or humans). Each produces findings. Any blocking finding sends the unit back to step 2 or 3, and the reviewer re-checks the fix.

| Reviewer | Checks | Blocks on |
|---|---|---|
| **Correctness** | Protocol use matches `docs/ARCHITECTURE.md` and the daemon source (method names, params, error codes, event shapes). State transitions are right. Ids are correlated, not ordered. The outbox is exactly-once. Edge cases: offline, reconnect mid-turn, stale approvals, deferred replies, host-only on remote roles. Tests really assert the behaviour (no snapshot-only tests) and were committed before the implementation. | Any wrong behaviour, missing edge case, or test that does not fail without the code |
| **Red team** | Secret leakage (logs, store, outbox, cassettes, `--log-ui`, devtools). Admin token kept out of JS. Approval proofs only native. TierGate bypass. Optimistic security mutations. XSS through markdown, QR SVG or bot apps. Sandbox escapes from ST.App. Tauri capability over-grant. Deep-link spoofing. Path traversal in folder sync and file offers. Spawned-process argument injection. | Any exploitable path or a secret in any sink |
| **Quality** | Readability, component purity, token use, glossary and plain words, one primary per card, a11y (axe, keyboard, screen-reader labels), motion per ui/MOTION.md (DESIGN.md §7 defers to it), reduced motion, performance budgets, no dead code, no duplication with existing primitives | Sloppy or inaccessible UI, jargon, raw values, budget regressions |
| **Plan** | The unit delivers exactly its FEATURES.md items and DESIGN.md surfaces. No scope creep. No QML or Compose screen code, layout, motion or look was read or used as a basis, and no value comes from `design/tokens.json` (Rule 0). The unit matches the look the user picked in F00. Platforms: Windows, Linux and Android only (no web, TUI or Apple). The core and daemon are untouched except for listed Core gaps. Decisions match DESIGN.md §12. | Missing items, scope drift, a forbidden source used, or it looks like the QML app |


### 3.1 Phase loop (standing rule, set by the user)

Every phase (F, S, L, N, A, V and setup S1–S6) runs this loop, with no pauses:

1. **Strict TDD.** Write build notes here first. Then make a red commit (`test(<unit>): …`) that fails, then a green commit. No code lands without a failing test first.
2. **Build it myself.** Don't use ultracode or Workflow runs. Use subagents only for the reviewers and fixers below.
3. **When a phase is done,** push it and start background reviewer subagents straight away:
   - (1) **code review**;
   - (2) **plan correctness** (this PLAN, BRIEF, DESIGN and FEATURES);
   - (3) **UI polish**, for any phase that changes UI (with screenshots of every state, dark and light).
4. **Start the next phase at once**, in a new worktree stacked on the last one. Never wait for reviews or CI.
5. **When the reviews come back,** spawn a **fixer subagent** in that phase's own worktree. It fixes every finding with strict TDD and pushes to that phase's branch, while I keep building the current phase. When it reports, verify its work, then merge its fixes up into the stacked branches.
6. **CI runs in the background** (the automerge watcher). Never stop to watch it. Merge my own PRs as soon as they're green, with `merge_method=merge` for stacked branches. Never push straight to `main`, and never tag or @-mention anyone.
7. **Send videos and screenshots to the user only when a piece is done** (after its fixes), not mid-build.

---

## 4. Work list

Each unit has its id, the FEATURES.md items it covers, its files, the tests to write first, its live test and its unit-specific definition of done. All paths are under `app/` unless noted.

### M0 Foundation

**F01 Scaffold and CI skeleton**
- Features: none directly (enables all).
- Files: `package.json`, `bunfig.toml`, `tsconfig.json`, `vite.config.ts`, `vitest.workspace.ts`, `playwright.config.ts`, `eslint.config.js`, `stylelint.config.js`, `src/main.tsx`, `src-tauri/{Cargo.toml,tauri.conf.json,src/main.rs,src/lib.rs,capabilities/main.json}`, `.github/workflows/app-ci.yml` (lint, unit, rust jobs).
- Tests first: a Vitest smoke (`app.test.tsx` renders the root); a Playwright smoke (the app loads with no console errors); `cargo test` with an empty lib test; a CI-red proof commit.
- Live test: `cargo tauri dev` launches a window on Linux. `cargo tauri build --debug` produces a binary that runs `--selftest` and exits 0.
- DoD: `bun run verify` exists and runs every layer (empty projects allowed). The binary is named `cindro-sidebar`. Android `cargo tauri android init` builds a debug APK.

**F00 Pick the look (three options)**
- Features: Rule 0; the base for every visual unit.
- Work: three complete, different options, each designed new from FEATURES.md and the approved first-run flow, never from the QML or Compose apps. Each option differs in style, layout, navigation, animation and interaction, not only colour. Each is shown as real screens: Home with bots, a chat with an approval card, at desktop (1440 px) and phone (390 px) size, as screenshots plus a short motion video.
- The user picks one (or mixes). DESIGN.md §1–§7 are then rewritten to that option, and its tokens go in `app/design/tokens.json`.
- DoD: the user's pick is recorded in DESIGN.md §0 and ui/BRIEF.md. **Done 2026-12-13:** five prototypes were shown (`looks/sim/`) and the owner picked **B+ "Paper plus"**, dark by default. F02 is rebuilt on the app's own B+ tokens (the first F02 build used `design/tokens.json` and is replaced).

**F02 Design tokens and primitives**
- B+ and MOTION.md (2026-12-13): colours, type, radii and space come from the B+ look (ui/BRIEF.md, `looks/sim/looks/b/look.css`), motion from ui/MOTION.md §2; DESIGN.md §4, §5 and §7 point to them.
- Features: P.design-tokens; base for P.no-dead-ends.
- Files: `app/design/tokens.json` (the app's own tokens from the F00 pick; never `design/tokens.json`), `app/design/gen_tokens.ts` (`--check`), springs, `skeletonDelay` 150, `skeletonMin` 300, `doneHold` 6000, elevation, `src/design/{tokens.css,tokens.ts,theme.css.ts,motion.ts}`, `src/ui/{Button,CommitButton,HoldButton,Toggle3,EmptyState,ErrorState,Skeleton,NextLane,CopyButton,ReceiptPill,HostOnlyNote,IntentChip,AskCindro}`, fonts.
- Tests first: the generator's output matches `app/design/tokens.json`; `--check` fails on drift; a test that no generated value is read from `design/tokens.json`; a component test per primitive (roles, required `action` type test via `tsd`/`expectTypeOf`, the Toggle3 third state, the HoldButton 600 ms with fake timers, the Skeleton 150/300 timing); contrast unit test (`mut` and `faint` ratios per surface from tokens); visual stories.
- Live test: none (pure UI). The visual baseline is approved.
- DoD: no raw hex, durations or sizes outside generated files (lint and the raw-values test pass). Light and dark both pass the contrast test; DESIGN §11's figures are generated (`tools/contrast-report.ts`).

**F03 Face renderer**
- Features: P.bot-faces, C.bot-face-widget (shared math).
- Files:
  - `src/face/spec.ts`: typed view of the shared `design/face-spec.json`, the Rule 0 exception.
  - `src/face/faceMath.ts`: sampler, `keyframesFor`, `composeTransform`, `pickExpression` and `bodyShape`.
  - `src/face/faceState.ts`: `truthfulState` mirrors Core's ladder for tests and FakeCore only; `clientFaceState` and `faceLabel`.
  - `src/face/personality.ts`: tempo, idle tricks, tap tricks, and the blink and glance plans.
  - `src/face/Face.tsx`: the component, plus `FaceHandle` (`play`, `blink`).
  - `src/face/face.css.ts`.
  - Tests next to each file: `*.test.ts(x)`, plus `spec.test.ts` for decor geometry.
  - `tests/e2e/face.spec.ts` and `tests/e2e/face.visual.spec.ts`, with baselines.
  - The gallery's Face sections in `src/gallery/Gallery.tsx`.
  - Face colour tokens in `app/design/tokens.json`: `faceLight`, `faceBlush`, `faceOutline`, `faceShadow`, `font.weightBold`.
  - Shared spec changes in `design/face-spec.json`, with `desktop/qml/FaceSpec.js` and Android `assets/face-spec.json` regenerated. See STATUS.md.
- Tests first: fixture parity with `design/face-fixtures.json` (every fixture within 1e-3, in Vitest and again in the browser); the `truthfulStates` ladder table test (first match wins; Core's 30 s happy and 1 s surprised windows; the client adds only offline, listening, talking); reduced-motion renders a static pose; the a11y label includes name, state word and activity.
- Live test: `tests/contract/connect.contract.test.ts`, case "every face state Core reports is one the face can draw (F03 live)". It runs against a real jarvisd with `bun run test:contract` and checks two things. Every bot in `bots.list` reports a `face.state` that is one of face-spec `states`, and there is at least one bot. `devices.overview` `server.face_state` is one of them too. The case uses F04's `WsLink` and jarvisd harness, so it lives in F04's contract file and runs once F04 is merged.
- DoD: 60 fps idle loop for 10 faces (Playwright: at least 110 frames in 2 s and at most 2 frames over 20 ms). No per-frame React renders (loops and tricks are Web Animations; pointer tracking writes a style in a frame callback).
- Not in F03 (built once, by these units, as layers around `Face`, never inside it):
  - **The wake** (a point of light swells into the face, particles, glow settles): S01 (`src/screens/wake/*`, P.boot-sequence), on the one canvas layer of MOTION.md §2. The setup chat (SETUP-CHAT §5 step 1) reuses S01's wake; it does not rebuild it.
  - **The needs-you glow**: the same canvas layer, not F03. It is first needed by the units that show a waiting bot (S03 faces row, S07 Now). Whichever comes first builds it once; the rest reuse it. Built in S03 as `src/ui/NeedsYouGlow.tsx`: a layer behind the face that fades in, breathes (`breathe`, transform and opacity only) and settles out over `glowSettle`, a still terracotta ring under reduced motion. It is a motion + CSS layer, not the canvas: one glow per waiting face needs no particle loop. S07 reuses it.
  - **Bots are born** (faces form one by one with a burst, then fly into the Team rail): the setup chat's first run (SETUP-CHAT §5 step 9, its §8 step 3), on top of S11's onboarding.
  - F03 gives these units `FaceHandle.play(trick)` and `FaceHandle.blink()`, plus `data-bot-id` on the svg for shared-element moves.
- Follow-up from S03 (review): in light, the floor shadow under faces smaller than 40 px (Team's 32 px row faces) reads as a smudge; hide the floor below 40 px.

**F04 Contract A link core (TS + Rust ControlConn)**
- Features: X1–X4, A.connection-status (protocol part), N.daemon-connect-local (protocol part).
- Files: `src/protocol/link/{CoreLink.ts,WsLink.ts,FakeLink.ts,TauriLink.ts}`, `src/protocol/contractA/{registry.ts,frames.ts,errors.ts,methods/core.ts}`, `src/protocol/{requestId.ts,timeouts.ts,redact.ts,backoff.ts}`, `src-tauri/src/link/{mod.rs,control.rs,manager.rs,tauri_cmds.rs,backoff.rs,frames.rs}`, `src-tauri/src/config.rs`, `src-tauri/build.rs` and `capabilities/main.json` (the link commands), `tests/contract/{link-conformance.ts,fakeDaemon.ts,fakeTauri.ts,harness/jarvisd.ts}`, `src-tauri/tests/{link.rs,link_state.rs,capabilities.rs,contract.rs}`, `tests/vectors/*.json`, `tools/method-inventory.ts`. (`contractA/events.ts` moved to F06.)
- Tests first: correlation by id with out-of-order and deferred replies; timeouts per family; `request_id` replay and `in_progress`; backoff 1→30 s with jitter and never reopening while connecting; the error table to copy and fix; redaction; Rust config resolution (`JARVIS_CONFIG_DIR`, `$HOME`, Windows `%USERPROFILE%`, `config.toml` port, admin token, fallback); the conformance suite shared by WsLink, FakeLink and TauriLink.
- Live test: `tests/contract/connect.contract.test.ts` against built jarvisd: admin connect, `ping`, `status.get`, the engine token gets `forbidden`, a malformed frame gets `bad_request` with id 0, `request_id` replay.
- DoD: the admin token never appears in JS (a test asserts that TauriLink's connect takes no token argument). Method inventory tooling is in place.

**F05 Contract C device link (Rust DeviceConn + TS TierGate)**
- Features: C.qr-pairing (protocol), C.reconnect-auth, C.capability-tiers, C.heartbeat-liveness (protocol), C.remote-desktop-client-role (protocol), C.launcher-preview-widget (grant verification).
- Files: `src-tauri/src/link/{device.rs,handshake.rs,heartbeat.rs,backoff.rs (device backoff),device_conn.rs (the DeviceConn supervisor),device_cmds.rs (Tauri commands device_pair/connect/call/close)}`, `control.rs` (`from_stream`, `close_detail`, `CloseReason::Policy`), `src-tauri/src/identity.rs`, `src/protocol/contractC/{capabilities.ts,tierGate.ts,launcherGrant.ts,handshake.ts}`, WsLink device mode (`src/protocol/link/WsLink.ts`), `tests/vectors/handshake.json`.
- Tests first: handshake vectors (server_sig over `"cindro-server-auth-v1"+nonce+challenge`, the fp from `sha256(server_pk)[0:16]`, `device_id` from the pubkey); terminal close reasons with no retry; fp mismatch → blocked (desktop) or warn (phone); backoff 500 ms·2^n capped at 15 s; TierGate (biometric methods call `confirm`, stop-class never does); launcher grant verify and wipe on terminal close.
- Live test: `tests/contract/device.contract.test.ts` and `cargo test --features contract --test contract`: mint `devices.pair_start{role:client}` over control → pair over :8796 → reconnect with challenge → capabilities map present → heartbeat (with `JARVIS_DEVICE_HEARTBEAT_MS=1000`) → `devices.revoke` → terminal close. Run the same with `role:phone`. A client calling `auth.approve` gets `forbidden`. Pairing pins the QR fp; heartbeat caps show in `devices.list`; a normal reconnect is granted launcher previews (both roles); a pin of a different key is `fp_mismatch` for a client and a warning without a grant for a phone; a wrong signature is `bad_signature`; the kill switch wipes the grant but the device reconnects; the supervised DeviceConn stays connected with a 1 s heartbeat; WsLink device mode runs the same for a client and a phone (`not_confirmed`).
- DoD: the seed lives in the OS keychain on desktop. The phone role is exercised end-to-end with a test key.

**F06 Outbox, resume and subscriptions**
- Features: C.offline-outbox, N.offline-outbox, X6, P.offline-state (data part).
- Files: `src-tauri/src/link/{outbox.rs,subscriptions.rs}`, `src/store/connection.ts`, `src/protocol/resume.ts`, `src/protocol/contractA/events.ts` (from F04).
- Tests first: an outbox persisted across restart; flush order after the replay marker; exactly-once with `request_id`; secure calls refused when offline; per-window subscription union → one `session.subscribe{mode:replace,since_seq}`; `last_seq` persistence; paging `events.since` with `has_more`.
- Live test: send three messages while jarvisd is stopped, restart jarvisd, and assert each appears exactly once in `session.history`. Kill the socket mid-stream and assert the replay fills the gap (seq continuity).
- DoD: "Caught up · N new" data is available (`replayedCount`) for the UI.
- Outcome: built as ARCHITECTURE 4.4 "F06 design". The same behaviour runs in TS (`src/protocol/{outbox,resume}.ts`, `link/localResume.ts`, driven by BaseLink for WsLink and FakeLink) and in Rust (`link/{outbox,resume,subscriptions}.rs` in the manager; commands `link_send`, `link_watch`, `link_outbox`, `link_outbox_retry`, `link_outbox_discard`; `link://outbox`), both pinned by `tests/vectors/{outbox,resume}.json`. One conformance suite (`tests/contract/outbox-conformance.ts`, 21 cases) runs on FakeLink, WsLink and TauriLink; TauriLink's run goes over `fakeTauri`, which drives the TS engine (LocalResume) the way Rust would, so it checks TauriLink's IPC side, not the Rust code. The Rust code has its own tests against a scripted Core: `tests/outbox.rs` (the shared vectors, ids, the file on disk, an unreadable file moved aside, rename retries) and `tests/link_outbox.rs` (connect order subscribe → catch-up → flush, the flush waits for the replay, the window union and its 15 ms coalescing, no hold for an empty watch, seen events dropped and the cursor resumed after a drop, connect-time-only replay counts, send at once with `client_message_id` = `request_id`, secure sends with `time_zone` and never queued, a refused send failed then retried with the same id, a drop mid-send and `in_progress` resent with the same id, a re-flush while connected, call timeouts, debounced cursor saves written on close, an old connection's pump never un-resuming a new one, and the file outliving the link). Review fixes: `client_message_id` equals `request_id` (Core's device channel keeps it only then); secure sends carry `time_zone`; `desktop_busy` is retryable; "Caught up" only after a connect's resume with new events; debounced cursor saves; re-flush with backoff while connected; Rust call timeouts and per-connection resume; TauriLink re-sends its union after a close, never sends `link_watch` while closed, and chains them. The live tests passed against jarvisd: three sends while it is killed arrive once each after `restart()`, and a proxy kept down mid-turn until `session.history` (over a second link) shows `final` heals on reconnect, `session.replayed` counting exactly the missed events and the live seqs equal to the stored ones. Also built: `contractA/events.ts`, `store/connection.ts`, `offline_secure` copy, harness `kill()`/`restart()` (process-group signals, no fd leak, HOME kept on a failed restart), a proxy with `cut()` and `down()`/`up()`, mock-brain `delayMs`, and an order-tolerant cassette replay that reports a stalled reply with 1011 (a link's resume calls run beside the caller's; `api-chat-turn.json` re-recorded with them). Limits: the TS device link (client/phone) only flushes its outbox, and the Rust device link (`device_cmds.rs` / DeviceConn) has no outbox yet; N03 (desktop client role) and A03 (the phone's connection service) own both, with subscribe and catch-up. `browserStore` is built but not wired: S01 (Connect, which creates the link; F09 only shows its state) wires the link's store, and two browser tabs on one key would overwrite each other's file. `approval.status` (FEATURES N.offline-outbox "refresh pending cards") is deferred to S06, the approval-cards unit. A watched session with no cursor (no `seen`) is followed live but not replayed; the chat screen passes the seqs it loaded. Per-session cursors are never pruned. Live events carry no gseq, so a catch-up after a drop can re-emit global events already seen live (consumers treat them idempotently).

**F07 Test harnesses: live jarvisd, mock brain, fake daemon, cassettes**
- Features: enables every live test.
- Files: extends `tests/contract/harness/jarvisd.ts` from F04 and folds in the Rust harness in `src-tauri/tests/contract.rs`; adds `tests/contract/harness/{mockBrain.ts,ports.ts}`, `tests/fake-daemon/{server.ts,recorder.ts,cassettes/}`, `scripts/app_live_smoke.py` (repo root).
- Tests first: the harness self-test (start, ping, teardown, logs on failure); the mock brain streams a scripted turn, verified via `session.send` → `final`; recorder redaction (no tokens or b64 in cassettes); the fake daemon replays a cassette to `WsLink` (Core's frames as recorded; since F06 order-tolerant, with replies re-addressed to the client's ids, so not byte for byte).
- Live test: a full scripted turn including a `start_job` tool call, an `ask_user` question and an approval-triggering command against real jarvisd.
- DoD: the `config.toml` port keys and ApiBrain custom-base-URL support are verified in Core source. If ApiBrain cannot be pointed at the mock, a separate Core PR adds a test-only scripted brain (env-gated, with its own ctest). This is the only Core change in M0.
- Outcome: Core's api sessions had no base-URL override, so the Core PR `claude/core-api-base-url-test-hook` adds `JARVIS_API_BASE_URL` (loopback http(s) only, `ApiBrain::loopbackBaseUrlOverride`, ctest `api_base_url_hook_test`, smoke `scripts/api_base_url_hook_smoke.py`) instead of a separate scripted brain.
  - The `config.toml` port keys are verified in Core source: `Config::load` reads `[ports] control`/`device` (and the flat `control_port`/`device_port`); the harness writes the `[ports]` form.
  - The approval-triggering step of the live turn is **`order_propose`** (a `standing_order` approval, allowed with the recovery PIN, then the order is active). A command approval is raised by a job worker's tool call, and workers never reach the mock brain (they run on `worker.default`, a CLI brain), so a scripted command approval is not possible from the app side.
  - Workers are kept off any real model: the harness's env is an allowlist (no keys, tokens, proxies or model-CLI settings) and stub `claude`/`codex` come first on PATH, so the `start_job` worker fails at once; the test asserts only that the job exists (`jobs.list {session_id}`).
  - Cassettes replay per connection, matched by method and params with the client's own ids; redaction keeps every shape and maps each real model id to a stable `model-N`.
  - Drift: `tests/fake-daemon/drift.ts` (`bun run cassettes:drift`) and the nightly `app-cassette-drift` job (`.github/workflows/app-nightly.yml`) re-record and fail on structural drift (calls, event names, key sets, value types).
  - The Rust harness is folded in where Rust allows: `src-tauri/tests/contract.rs` `try_start` follows the same steps (env allowlist, inert CLIs, `JARVIS_DEVICE_HEARTBEAT_MS=1000`, fast failure with the log, port wait) from the shared `tests/vectors/harness.json`; it keeps its own code (Rust cannot run the TS starter). `bun run verify` runs it as `test:contract:rust`, and `scripts/app_live_smoke.py` runs it with the TS suite (manually, before a PR).
  - Playwright is not wired to the fake or live daemons in F07: F09 (the shell, whose ConnectionPill is the first screen that connects) adds the `@live` specs (`tests/e2e/shell.live.spec.ts`). A fake-daemon e2e spec needs a cassette of the app's own connect (its seed calls; the cassette daemon closes a connection on any call it has no recording for, and never makes up data), so it comes with the first screen that drives a recorded turn: S04.

**F08 Stores, selectors and the shared clock**
- Features: P.activity-status-line (selector), P.simple-detailed (filter), X5 (needs_approval state), N.scheduled-reminders (dedupe store).
- Files: `src/store/*.ts`, `src/store/selectors/activity.ts`, `src/store/clock.ts`, `src/query/{client.ts,keys.ts,invalidation.ts}`.
- Tests first: one event-in/state-out test per slice from cassette fixtures; the `selectActivity` ladder table (each rung, the 30 s "Still working", needs-OK beating everything); the clock (one rAF, hidden-tab interval); event → query invalidation map; needs_approval → pending state → applied on `security.configuration_applied`; reminder dedupe (128 per fp).
- Live test: feed a recorded live session through `ingest` and compare to the stored-state snapshot from `session.history`.
- DoD: no component calls the network directly (lint rule `no-link-in-components`).
- Outcome: one pure reducer, `store/ingest.ts` `ingest(state, {type:"event"|"rpc", at})`, where `at` is this app's receipt time (`Date.now()`). Slices: `sessions`, `sessionBots`, `jobs`, `approvals`, `questions`, `calls` and `security`, plus F06's `store/connection.ts`; the other ARCHITECTURE §5.1 slices come with their units (see there).
  - **One clock.** Every liveness time (a session's `lastEventAt`, `turnStartedAt`, `finishedAt`, `stoppedAt`; a job's `seenAt` and `since`; an approval's `expiresAt`; a call's `seenAt`) is a receipt time, so a skewed Core cannot fake silence. Core's `ts` stays on messages for display only. `browserClock().now` is `Date.now()`.
  - **sessions:** messages deduped by seq (Core numbers a session's events from 0, so "nothing seen" is -1); turn, thinking, tool and streaming text. Core's `tool_call` carries `call_id`, `name`, `args`, `server` only, so the tool keeps its name, receipt time and, for `start_job`, `args.title`. `final{cancelled:true}` (Stop) stamps `stoppedAt`; a plain final stamps `finishedAt` only when the turn had no error. `session.history` replays only rows past the live cursor on top of the live turn; older rows add messages by seq (the live copy wins on a duplicate, since compact history caps fields; unsequenced messages keep their place; linear time); on an equal cursor the live turn stands; when the history has caught up and `session.state` is not `running`/`starting`, the turn is over (a daemon that died mid-turn leaves no final). History rows never stamp Done or Stopped.
  - **List results are authoritative for what they cover** (Core drops records without an event: `reapResolvedApprovals` erases expired asks, questions and calls live in memory, and `events.since` replays only `approval.resolved` among these): `approval.pending` replaces the approvals (`approval.list` covers ask/plan/install only, so it merges); `jobs.list` with no `session_id` is exactly `activeJobs()`, so an active job it leaves out is dropped, and a session's `jobs.list` replaces that session's jobs; `question.list` replaces the questions (or one session's); `phone.calls.list` `live` replaces the calls that are not over. **The services (F09 and on) must re-seed these four on every connect and reconnect.** An approval past its `expiresAt` (its life in Core, `expires_at - created_at`, from when the app heard of it) no longer needs an OK.
  - **security (X5):** only a result with `needs_approval:true` and `state:"awaiting_authorization"` is a wait (install and workspace approvals also say `needs_approval` but never get `security.configuration_applied`). It lands on `security.configuration_applied` (applied, or failed with Core's error), fails with the decision on `approval.resolved` deny/expired/cancelled (Core sends no configuration_applied for those), and `selectors/security.ts` reads it as failed "expired" past its approval's expiry.
  - **Caps:** the latest 50 ended jobs, 20 ended calls (no transcript) and 20 settled security changes stay; live records are never dropped.
  - `createAppStore()` (zustand vanilla) takes link events (`attach`) and RPC results (`applyResult`).
  - `selectors/activity.ts`: the ladder needs-OK > call > coding > worker step > Starting (a queued job or a `start_job` call in flight, with its title) > thinking (Core sends no plain phrase for tools, so "Thinking") > Done or Stopped (DESIGN 8.2: a stopped turn never reads Done; both hold for the `doneHold` token, then idle). Asks with no session belong to the exec bot and asks from a job's worker session to the job's bot, as in Core's face. Working rungs carry `since`; `formatActivity` renders "Starting · 0:01" and "Reading CI logs · 0:12"; after 30 s of silence "Still working · m:ss". Memoised per bot per second.
  - `clock.ts`: one rAF loop (a generation counter keeps it one across a resubscribe inside a tick; a subscriber removed mid-tick is not called) or a 1 s interval when hidden. `reminders.ts` (`ReminderDedupe`, 128 notify ids per fingerprint). `view.ts`: Simple/Detailed (always: approvals, errors, blockers `question`/`needs_input`, the user's `decision` cards; Detailed only: tool, step, `policy` decisions, routing, timing, usage, evidence and aside text), per-screen override (`detailLevel` reads Core's own keys, `detail` and `screens`; S04's chat uses it), anchor keep (`anchorAfterSwitch`, for lists that hold every item; S04's chat keeps its anchor with `restoreAnchor` in `screens/chat/threadModel.ts`, whose seq-carrying keys find the nearest item across pages). `query/{keys,client,invalidation}.ts`: no polling, no focus refetch, `staleTime: Infinity`; full invalidate on a reconnect, not on the first connect, seeded from `link.state` so a link already connected counts; `job.changed` invalidates no query (the jobs slice carries the row). Lint rule `cindro/no-link-in-components` (components: `src/{ui,shell,routes,screens,components}/` and any `src/**/*.tsx`, tests excluded; type-only imports allowed).
  - Fixtures: only the sessions slice replays a cassette (`api-chat-turn.json`); the other slices use hand-built vectors in Core's shapes (`tests/vectors/events.json`, checked against daemon/src). Live (`tests/contract/ingest.contract.test.ts`): a mock-brain turn on jarvisd builds the same thread as `session.history`, which reports `session.state` "idle"; the activity passes through "thinking" and ends "done" with no error or stop; and `approval.pending`, `question.list`, `jobs.list` and `phone.calls.list` clear stale records.
  - Deferred: prefs persistence (`ui.prefs.*`) to P01; the native tray/notification push of the activity line to N02/A-units; the Query cache persister to F09 (added to its Tests first); reminders wiring (`notify.event` → `ReminderDedupe` → one notification → `notify.ack`) to N01/N02 (added to their Tests first).

**F09 App shell, routing, layout math, motion base**
- **Built to `ui/BRIEF.md` §3 (it wins over DESIGN.md §1/§3.1–3.4 and FEATURES P.bots-nav-pinning where they differ):** no Spine, no Settings tab, no hamburger. Desktop (≥ 600 px): a slim **top bar** with Home · Team · Inbox (needs-you count), the **ask bar** (Ctrl+K), then on the right the live status (ConnectionPill + NowPill), **STOP** and the **Cindro face**, which opens the Cindro sheet (`?sheet=you|connected|safety|about`). Compact (< 600 px, Android and the 540 px Dock alike): a **bottom bar** Home · Team · Inbox with the ask bar floating above it; the NowPill sits above the ask bar; STOP and the Cindro face move into the compact top strip.
- **Layout math (no Spine, so DESIGN §3.1's sums change):** compact < 600 single column, side slot and Now as sheets; medium 600–1023 one centre column, side slot as a 360 overlay sheet; expanded 1024–1439 centre (min 640, content max 760) + side slot 320 (1024 = 704 + 320; 1280 = 960 + 320); large ≥ 1440 adds the chat-list column 280 on a bot page only (1440 = 280 + 800 + 360). Columns always add up to the window; never a fourth column. Top bar 56 (B+'s airy bar), bottom bar 64.
- **Routes (BRIEF names):** `/` → `/home`; `/team`; `/team/$botId` (the bot's page, its chat); `/team/$botId/s/$sessionId` (a child chat); `/team/$botId/task/$kind` (computer · app · code · browser · canvas · replay); `/inbox/$segment` (needs-you · updates · messages); `/setup` (the setup chat, bars hidden); `/connect`. Search params: `?sheet=`, `?ask=`, `?panel=`, `?card=`. Unknown values fall back, never throw.
- **Deep links (`native/deepLinks.ts`):** `cindro://chat/<sid>` → the bot page for a standing session or the child chat, `bot/<id>`, `unlock/<challenge>` (`?unlock=`), `voice` (`?voice=1`), `preview/<id>` (`?preview=`). Ids are checked (alphanumeric first, then `[A-Za-z0-9_.:-]`, ≤ 128); any other scheme, host or path is refused; on Android a launch from another app is ignored, and from an unknown origin an unlock or voice link only asks (`?confirm`).
- **The link in the browser build:** Tauri uses TauriLink (the key stays in Rust). The browser build gets a WsLink only when built with `VITE_DEV_LINK=1` (dev and the e2e build, never release), from `#core=<ws url>&key=<key>` in the URL, which is cleared from the address bar at once. With no link the pill says so and offers Connect.
- Features: P.bots-nav-pinning (frame), X9, C.deep-links (router side), P.offline-state (banner).
- Files: `src/routes/*`, `src/shell/{Shell,TopBar,BottomBar,AskBar,ConnectionPill,NowPill,StopButton,CindroFace,Toaster,layers,MotionRoot}`, `src/shell/layout.ts`, `src/native/deepLinks.ts`, `src/services/{AppProvider,linkFactory}.ts(x)`.
- Tests first: the breakpoint and width-sum table (1024, 1280, 1440 add up; never 4 columns); route params and overlay search params; deep-link mapping and referrer rejection; the ConnectionPill states (connecting, connected, offline with count, no token, blocked); Esc closes the top layer only and never stops; the reduced-motion `MotionConfig`; the frame (top bar vs bottom bar, no Settings tab); the Query cache persister (from F08: the cache is saved to the webview's localStorage, which Tauri keeps in the app's data folder, and restored offline as "From N min ago" views; the vault, secrets and Activity record are never persisted).
- Live test: e2e `@live`: the app connects to jarvisd → pill "connected"; stop jarvisd → "Reconnecting in N s · Retry now"; restart → connected.
- DoD: visual baselines for the shell at every size class (compact 412×915 and expanded 1280×800 per MOTION §6.4, medium 800, large 1440), dark and light. Dock layout equals compact (a structure diff test at 540 px vs 390 px).
- Outcome: the frame per BRIEF §3, in the B+ Paper plus look (`ui/looks/sim/looks/b/look.css`: paper grain on the app, raised paper pills, serif ask words, terra accents). Desktop top bar (`shell/TopBar`, 56 px, transparent): Home · Team · Inbox (`NavLinks`, a raised paper "you are here" pill that glides; Inbox is named "Inbox, N needs you" from the live approvals, which stop counting at their expiry, and the questions), the ask bar (grows into the free space up to 520; "Ask Cindro" with no key hint on medium; Ctrl+K only, no Apple key), then the NowPill ("N tasks running"), the ConnectionPill, STOP (`HoldButton tone="stop"` → `emergency.stop`, a toast either way; quiet until held, red only while holding, its size never changes) and the Cindro face, which opens the Cindro sheet (`?sheet=`, four tiles: You, Connected, Safety, About; a floating paper card from the right on desktop, from the bottom on compact with a grab handle). Compact (`BottomBar`): the top strip (face, short pill, STOP, clear of the status bar), a 64 px bottom bar of thirds with a gliding terra dot, and a floating ask bar with the NowPill beside it. `/setup` hides the bars. `shell/layout.ts` gives the size class and columns (layout numbers only; the look's sizes are tokens); the centre shows the routed page, the side column a dashed placeholder card. Keys: Ctrl+K, G then H/T/I.
  - **Pages claim nothing Core hasn't said (X9).** `services.seeded` turns true once the seed calls for this connection have answered and false on any drop; `useReadiness()` gives `none | offline | loading | ready`. A page's body shows `ErrorState` "cindro-core isn't reachable" with Retry (or Connect when the build has no link) when not connected, waits (Skeleton) while connecting or seeding, and only then its sections. Home (Today) reads real counts: Needs you ("N things need you" + Open Inbox), Happening now ("N tasks running", or "No work running." + Give Cindro a task) and Coming up (a description until S02). Team and Inbox have an `EmptyState` with one next step; Connect has Retry (when the link is down) and Back to Today.
  - **The ConnectionPill is the P.offline-state banner** (MOTION §5 wins over a separate banner): Connecting, Connected, Reconnecting in N s with Retry now (counts from the shared clock, announced on state changes only), Not connected with Connect, Key not accepted with Repair, Blocked with Pair again.
  - **Layers:** `?sheet=` and `?ask=` live in the URL (`shell/urlLayer.ts`): opening pushes an entry tagged with the layer, closing goes Back when it owns the entry, so the system Back closes it. Dialogs (`shell/dialog.ts`) trap Tab, focus their first control and give focus back to the trigger, and grow from it (transform-origin at the trigger, `growFrom` token). A layer animating out leaves the Esc stack at once (`useIsPresent`). Open layers render into a layer host at the end of the frame (`LayerPortal`, `LayerHostContext` in `shell/layerStack.ts`), outside every bar's stacking context, so on a phone the Cindro sheet and Ask sit above the floating ask and the bottom bar (`tests/e2e/shell.layers.spec.ts`). The open Ask card wears a terra ring (B+); the blue `focus` token stays the keyboard-focus ring on controls.
  - `routes/router.tsx` (code-based TanStack routes, `redirect({throw:true})` fallbacks), `routes/search.ts` (`parseSearch`, `TASK_KINDS`, `INBOX_SEGMENTS`; ids start alphanumeric, `[A-Za-z0-9_.:-]`, ≤ 128; `?confirm` for deep links that must ask first), `native/deepLinks.ts` (`mapDeepLink`: a link from another app is refused, from an unknown origin on Android an unlock or voice link carries `confirm`; native must pass an unspoofable origin, see the file).
  - `services/services.ts` + `AppProvider.tsx`: one link, `createAppStore` attached to its events, the connection store, the Query client with `attachInvalidation` and the persister, toasts. Services are made once in a `useState` initializer; `start()` (cache saver) and `follow()` (events, seeding, connect) run in effects and stop in their cleanups, so StrictMode leaks nothing. On every `connected` the services call `bots.list`, `jobs.list`, `approval.pending`, `question.list` and `phone.calls.list` once and feed the results to `applyResult` (F08's Outcome asks for this). Components use `useAppData`, `useConnection`, `useReadiness`, `useRetry`, `useStopEverything`, `useToasts`, never the link.
  - `services/linkFactory.ts`: TauriLink in Tauri; a WsLink only in a `VITE_DEV_LINK=1` build from `#core=…&key=…` (loopback `ws://` on 127.0.0.1 or localhost only), the fragment wiped before the router reads the URL, and any later fragment holding `key=` wiped too (`watchBrowserKeyFragments`). The e2e build and its preview CSP use it.
  - `shell/layers.tsx`: Esc closes only the top layer (`useLayer`), and nothing in the frame binds Esc to a stop. `shell/MotionRoot.tsx`: one `MotionConfig` inside a `LayoutGroup` (shared layout ids glide across the frame), reduced when the OS or `data-motion="reduced"` says so, followed live.
  - `query/persist.ts` (moved here from F08): an **allowlist** of query-key roots (`PERSIST_ROOTS`, a test pins every root as persist or never; `auth` never, and `vault`, `secrets` and `activity` have no root, so they can't be written); saved throttled and flushed on `pagehide` and when the page is hidden; a broken or foreign entry is dropped quietly; restored entries are marked stale so the first connect refetches them; `fromAgo` gives "From N min ago". The saved cache is not tied to a Core fingerprint: S01 clears it on a re-pair to another Core.
  - `protocol/zodConfig.ts`: zod runs jitless, because its `new Function` probe is reported as a CSP violation under the app's CSP.
  - Tests: layout table, search params, deep links, link factory, CSP, pill and live-pill states, layers, dialogs, MotionRoot, the frame (`Shell.test.tsx`), pages (`pages.test.tsx`: no sample data, next steps), AppProvider under StrictMode, the persister; e2e Dock = compact structure, the no-link Connect path and `shell.layout.spec.ts` (STOP, face and Retry inside the window from 320 to 1280, the ask on one line, bottom-bar thirds, STOP's size steady while held, sheet and Ask grow from their trigger); visual baselines `shell-{dark,light}-{compact,medium,expanded,large}` plus the Ask card (expanded) and the Cindro sheet (compact); `@live` `shell.live.spec.ts` (Connected → kill → "Reconnecting in N s · Retry now" → restart → Connected, by Retry now and by itself, the page saying cindro-core isn't reachable while away) passes on jarvisd.
  - **Not in F09, with owners:** the Ask dialog's search, send and the `?` shortcut list (S10, in `shell/AskBar.tsx`); the Cindro sheet's tile contents (S12 and the P units); Connect, Repair and Pair again flows behind `/connect` (S01; F09's page only retries and leads back); "From N min ago" on offline views and Home's real sections, Coming up and the activity rail (S02, `shell/ActivityRail.tsx`); the side slot as a sheet on medium and compact, its 56 px collapse and the Now sheet (S07, `shell/NowSheet.tsx`); the bot page's chat-list column content (S08); acting on `?unlock=` (A08, A03) and `?voice=1` (A04, N05); `?preview=` (A05, the launcher preview widget); native deep-link delivery and its unspoofable origin (N/A units).

**F10 Lint rules, copy and glossary**
- Features: X10, P.no-dead-ends (enforcement), DESIGN.md §9.
- Files: `tools/lint-rules/*`, `src/copy/{strings.ts,glossary.json,glossary.ts}`, `src/native/uiIntent.ts` (the cross-window `ui-intent` schema; `src/copy/intents.ts` is the composer intent table, built in S05).
- Tests first: a RuleTester case per rule (empty-state-action, glossary-copy, no-faint-on-raised, no-secret-log, one-primary-per-card, no-raw-ids-in-simple, no-raw-motion-values, no-link-in-components).
- Live test: none.
- DoD: the rules run in `app-lint`, and seeded violations fail CI.

**F11 Desktop bootstrap natives**
- Features: N.daemon-connect-local (native), N.single-instance-linux and -windows (protocol part), N.launch-flags-and-diagnostics (parser).
- Files: `src-tauri/src/desktop/{single_instance.rs,launch_flags.rs}`, `src/native/index.ts`.
- Tests first: the flag parser table; the single-instance protocol (`toggle`, `present`, `voice`, `hotkey <combo>` → `ok|invalid`); `--present-if-running` exit codes; the Linux stale socket cleanup.
- Live test: launch twice on Linux and Windows. The second launch toggles or presents and exits. `--selftest` exits 0 while connected to live jarvisd.
- DoD: `jarvis-launch.vbs` and the Sway drop-in work unchanged.

**F12 Binary frames and the canvas portal**
- Features: X7, N.agent-desktop-mirror (decode), C.live-mirror-remote-drive (decode).
- Files: `src-tauri/src/link/frames.rs`, `src/protocol/frames/binaryFrame.ts`, `src/ui/CanvasPortal.tsx`.
- Tests first: header-length and size limits (4096 / 2 MiB) with malformed frames rejected; `createImageBitmap` decode with bitmap close; the portal moves the node without remount (no frame gap); watch refcounting with the widest width winning; re-watch after 6 s with no frame.
- Live test: `desktop.watch` on a jarvisd agent desktop (where the CI image supports one; otherwise on the self-hosted runner) receives at least 3 frames, and `desktop.unwatch` stops them.
- DoD: 1920 px decode within 8 ms on CI hardware.
- Build notes (written before the build):
  - *Vectors.* `tests/vectors/binary-frames.json` holds every split case (good `desktop.frame` and `mirror.frame`; short, header 0 or over 4096, header not a JSON object, unknown `t`, `len` not the image size, image over 2 MiB, missing `watch_id`/`desk_id`/`session_id`). Rust `link::frames::split_binary` and TS `splitFrame` both run it.
  - *Rust.* `ControlConn` reads `Message::Binary`, splits it, counts what it drops (`dropped_frames()`) and hands good frames to the link. The link sends each `desktop.frame` only to the window whose `link_call("desktop.watch")` got that `watch_id` (and forgets it on `desktop.unwatch` or the window's `link_close`); `mirror.frame` goes to every window that asked. The bytes travel unchanged over a Tauri `Channel` (`link_frames`, a new command: build.rs, the capability and the COMMANDS lists gain it).
  - *TS link.* `CoreLink.onFrame(fn)` gives split frames; a frame that does not split is a `frame_dropped` diagnostic with its reason. WsLink sets `binaryType = "arraybuffer"`; TauriLink opens its `link_frames` channel on connect; FakeLink has `pushFrame` for tests and the gallery.
  - *Watches* (`src/protocol/frames/watches.ts`, one per link). Holders of the same target and mode share one Core watch; the widest width wins and a change of the widest width re-watches (new `desktop.watch`, then `desktop.unwatch` of the old id). No frame for 6 s re-watches. Every watch is re-made after a reconnect (Core's watches belong to the socket). The last holder leaving unwatches. *Revised after review:* the 6 s check runs only for a desktop that is up (Core's `up`, `desktop.changed{up:true}`, or a first frame); an `up:false` watch waits, because Core resumes delivery by itself when the desktop wakes (DesktopRelay re-resolves each tick) and re-watching it every 6 s would only churn (a live re-watch runs `ensureAgentDesktop` on Core's thread). Errors back off (6, 12, 24, 48 s, then every 60 s); `forbidden` and `bad_request` are tried again only for a new holder or after a reconnect.
  - *Decode.* `decodeFrame` is `createImageBitmap(new Blob([jpeg], {type: "image/jpeg"}))`; `drawFrame` sizes the canvas to the bitmap, draws it and closes it. Only the newest frame waits while one decodes; older ones are dropped (closed if already decoded).
  - *Portal* (`src/ui/CanvasPortal.tsx`). One `<canvas>` per key lives outside React; a `CanvasSlot` borrows it with `appendChild`, so moving between slots never remounts it and keeps its pixels. Claims stack: when the newest slot lets go, the one before gets it back; with none it is parked off-screen, never destroyed while a holder of its key exists.
  - *Hook.* `useDesktopFrames(key, target, {width, mode})` in `src/services/desktopFrames.ts` ties a watch to a portal canvas and returns `waiting | live | error(CoreError)`.
  - *Live.* `tests/contract/desktop.contract.test.ts`: against jarvisd a `desktop.watch{session_id, mode:"thumb"}` on a real session answers a `watch_id` (`up:false` with no agent desktop), `desktop.unwatch` removes it, and an unknown session is `no_agent_desktop`. The "3 frames" case needs an agent desktop (sway and the computer-use engine): it runs where `CINDRO_AGENT_DESKTOP=1` says one exists (the self-hosted runner), and the Rust tests prove the frame path end to end against a local socket that sends real frames.
  - *Speed.* A Playwright check decodes a 1920×1080 JPEG in Chromium and asserts the median is under 8 ms.
- Outcome: built as the notes say, with the review's fixes (ARCHITECTURE 4.5).
  - *Speed.* `createImageBitmap` measured 8.0–10.9 ms for the 1920×1080 frame, so `decodeFrame` uses `ImageDecoder` where the webview has it and falls back to `createImageBitmap`. `tests/e2e/frames.spec.ts` times the shipped `decodeFrame` (the test bundle puts it on the page at `/?frames-probe`), checks that the `ImageDecoder` path is the one taken, and keeps the 8 ms bar for it: 4.0–4.8 ms here in Chromium. The fallback is measured and reported (8.0–8.5 ms in Chromium), not held to the bar. So the DoD is met in Chromium (WebView2, Android WebView), not on Linux: WebKitGTK may lack `ImageDecoder`, and nothing runs the decode in WebKitGTK yet. Known gap, owed to V03 (the Linux budget CI, ARCHITECTURE 6.5).
  - *Live.* Against jarvisd: watch (answering `up:false` with no agent desktop), the bot-target clamp to 320, `no_agent_desktop`, the shared watches, and (Rust) a closing window's watch dropped at Core while another window keeps the socket. The "at least 3 frames" case has not run against a real agent desktop: no CI job sets `CINDRO_AGENT_DESKTOP=1` (app-contract runs on a GitHub-hosted ubuntu-22.04 runner with none). Owed to L01, whose live test runs on the self-hosted runner with agent desktops; until then the Rust and TS frame paths are proven against local sockets that send real frames.
  - *Review fixes.* The last holder leaving unwatches even while a re-watch is in flight (it leaked the old Core watch). Rust's `Link::close` unwatches a closing window's watches while other windows keep the socket, and `WindowEvent::Destroyed` closes a window's share (`window_closed`); a watch answered after its window closed is unwatched; a window may only unwatch its own watches. Frames to a window are bounded by a credit (`FrameRouter`, `link_frames_ack`, 2 unread, newest per stream kept), and `ControlConn`'s queue drops the oldest frame. `desktop.watch` times out at 60 s. `no_agent_desktop`, `desktop_busy` and `closed` have words. A resize goes through the watch handle (`setWidth`) without a gap; holders hear `onWaiting`; a disconnect is no error. Portal canvases are freed after 5 s with no claim or hold, labels change in place, and of several hooks on one key only the highest-ranked draws. Frame headers are decoded as fatal UTF-8 (as Rust does), and a decoder that cannot be made falls back.
  - *Limits.* No window uses `useDesktopFrames` yet, and no `CanvasPortalProvider` is mounted (L01 Computer and the S04 thumbnails will). The Rust device link (Contract C, `device_conn.rs`) does not forward its connection's frames to a window (they are queued, oldest dropped, and counted): owed to L01. `ControlConn::dropped_frames` is not shown anywhere yet. The TS device link (phone) does not route frames per window, as it has one. A frame that arrives before its watch's answer is recorded is dropped (at most one per watch).

**F13 AgentPhone client interface and bridges**
- Features: M.agent-phone-inapp-calls (protocol), M.call-screening-live (protocol), M.phone-inbox-messages (protocol).
- Files: `src/protocol/agentPhone/{AgentPhoneClient.ts,CorePhoneBridge.ts,NativePhoneBridge.ts,frames.ts}`.
- Tests first: flat frame codec for every type in FEATURES.md M; the call state machine (created → … → terminal states); CorePhoneBridge mapping of `phone.event` and `phone.http`; NativePhoneBridge contract via a mocked plugin.
- Live test: against jarvisd: `phone.event.subscribe{on:true}` returns `bridge_connected`. When an agent-phone server is configured on the runner, `phone.http GET /health`.
- DoD: one interface for UI units L06 and P09.
- Build notes (written before the build; sources: `phone/server/src/websocket/{hub,protocol}.ts`, `routes/http.ts`, `audio/audioGateway.ts`, `twilio/screeningService.ts`, `mcp/tools.ts`; Core `ControlServer::{onPhoneWsMessage,handlePhoneHttp,handlePhoneMcp,handlePhoneEventSubscribe}`; the old Android client `android/.../agentphone/net`):
  - *Frames* (`frames.ts`, zod, jitless). Outbound, as the hub parses them: `presence_update`, `ping`, `dial{fromExtension,toExtension,reason?,urgency?}`, `call_accept|call_reject|call_end{callId,extension,reason?}`, `call_message{callId,fromExtension,toExtension?,content}`, `audio_start{callId,fromExtension,audioFormat,sampleRate,channels}`, `audio_chunk{…,audioBase64}`, `audio_end`, `screening_take_over|screening_end{callId,extension}`, `device_message_ack|read{messageId}`, `device_message_reply{messageId,responseText?,selectedOption?}`. Extensions match `^\d{2,8}$`. `encodeOut` refuses anything else, `auth` included: the device token never enters JS, so the native plugin authenticates by itself. Inbound: `hello`, `error`, `pong`, `incoming_call`, `dial_result`, `call_accept|reject|end|state|timeout|failed`, `missed_call`, `call_message`, `call_live_log`, `transcript_final`, `tts_start|chunk|end`, `tts_local`, `audio_error`, `screening_started|update|ended`, `message_new|updated|read|reply`, `missed_call_fallback`, `callback_request`, `session_update`. Objects are loose (the server adds fields); a call id is `callId` or `call.id`. `decodeIn` answers `{ok, frame}` or `{ok:false, error: json|shape|unknown_type|fields}`; it never throws. Every case lives in `tests/vectors/agent-phone-frames.json` so A06's Kotlin tests can run them too.
  - *Call state* (`callState.ts`). Core's 14 states (`created ringing accepted active listening transcribing agent_thinking speaking waiting_for_user` + terminal `ended missed rejected failed timeout`). `reducePhone(state, frame)` is pure: a call record in a frame wins; `call_end/timeout/failed/reject` and `missed_call` end it with that state; a terminal call never moves again (late frames are dropped); `incoming` is the newest ringing call addressed to us, `active` the newest live one. Transcript lines come from `call_message` and `transcript_final` (newest 200). Screening sessions keep their lines by `seq` (repeats dropped) and end with `taken_over|ended`. Messages are kept by id from `message_*`.
  - *Client* (`AgentPhoneClient.ts`). One interface: `state()`/`subscribe`, `events`, `start`/`stop`, `dial`, `accept`, `reject`, `end`, `say`, `pttStart/Chunk/End`, `screeningTakeOver/End`, `messages`, `reply`, plus `capabilities`. Failures are `PhoneError{code}`: `phone_not_configured`, `phone_unreachable`, `http_<status>` (with the server's `error`), `unsupported`, `bad_frame`. A shared `PhoneStore` (state + listeners) backs both bridges.
  - *CorePhoneBridge* (desktop; Core holds the phone token). `start` calls `phone.event.subscribe{on:true}` and again after every reconnect; `phone.event` data goes through `decodeIn` → store. Actions by REST through `phone.http`: dial `POST /api/dial`, accept/reject/end `POST /api/calls/:id/<verb>{extension}`, `messages` `GET /api/messages`, `reply` `POST /api/messages/:id/reply{response_text,selected_option}`. Through `phone.mcp`: `say` → `send_call_message`, screening → `twilio_screening_take_over|end`. Push to talk buffers PCM16 and on `pttEnd` posts it to `/api/audio/stt`, then says the text (the server has no REST audio stream). A non-2xx `status` is an `http_<status>` error.
  - *NativePhoneBridge* (Android; the A06 Kotlin plugin holds the socket, token and audio). A `PhonePlugin` interface: `start{serverUrl,extension}`, `stop`, `send(json)`, `http{method,path,body}`, `onFrame(json)`, `onConnection(state)`, `pttStart/pttEnd` (native mic). Every action is one `encodeOut` frame through `send`; inbound text frames go through `decodeIn`. Tested with a mock plugin.
  - *Typed methods* (`contractA/methods/phone.ts`): `phone.event.subscribe`, `phone.http`, `phone.mcp`.
  - *Live.* `tests/contract/phone.contract.test.ts`: `phone.event.subscribe{on:true}` answers `{ok, subscribed:true, bridge_connected:boolean}` and `{on:false}` unsubscribes; with no phone set up, `phone.http GET /health` is `phone_not_configured`. Where `CINDRO_PHONE_SERVER=1` (the self-hosted runner), `GET /health` answers status 200.
  - *Review fixes (after the build; two reviews).* The REST call verbs (`/api/dial`, `/api/calls/:id/{accept,reject,end}`) only write the call database and never notify the hub, so the desktop's calls never reached the other party (B1). Core now has **`phone.ws.send{frame}`** (`→ {ok, type}`): it writes one allow-listed frame on its authenticated extension-100 socket (`dial`, `call_accept|reject|end`, `call_message`, `screening_take_over|end`, `device_message_ack|read|reply`; the fields the hub parses, self fields must be `100`, extensions `^\d{2,8}$`; anything else is `bad_request` and never written; `phone_not_configured`, `phone_unreachable`, `phone_not_connected` before the hub's hello). CorePhoneBridge sends every call action and screening as an `encodeOut` frame through it, like the native path; `phone.mcp` is no longer used by F13. Core also broadcasts `phone.event {type:"bridge_state", connected}` when its socket authenticates or drops, answers `bridge_ready` at subscribe, forwards to control subscribers `transcript_final`, `call_live_log`, `session_update`, `red_alert_ack|empty`, `conference_roster` and (after auth) the hub's `error` frames, maps a `phone.mcp` 4xx to `phone_tool_error` with the tool's message (S6), and lets `phone.http` from clients reach only a route allow-list (`forbidden` otherwise; N4: no token, `/mcp`, audit, dev-seed or agent-only routes; Core's own calls bypass it). The client gained `http(method, path, body)` (B2), `PHONE_ERROR_CODES`, `state.lastError` for the hub's uncorrelated refusals (actions resolve once written, #10), my own lines on `say` and push to talk (#5, S3), no text dedupe (#4), bounds (100 calls, never a live one; 500 messages; 50 screening sessions; #14), a resync of live calls with `GET /api/calls/:id` whenever the bridge comes (back) online (#7, S5), a push to talk cap of 760 KiB with `ptt_too_long` and `heard` on a failed say (#8), listener isolation (#6), local list/reply/read updates without events (#13, #17), a validated reply body (#16), and native start/stop fixes and `device_message_ack` (#9, N3). Frames decode every FEATURES M event and the real server shapes (`call_failed` without a call id, a `MessageRow` in `call_live_log`, unknown call states tolerated; #2, #3, #12, S1, S2, #18, N2).
- Outcome: built as the notes and the review fixes say (ARCHITECTURE 4.6). Unit: 176 tests in `src/protocol/agentPhone` (96 frame vectors: 17 out, 9 refused out, 58 in, 12 refused in, all from the server's real shapes). Core: `phone_bridge_rules_test` (frame and route allow-lists, tool errors) and `phone_ws_send_test` (a live jarvisd against a fake phone server: bridge_state, frames written as given, refusals never written, error frames forwarded, allow-listed `phone.http`, `phone_tool_error`, reconnect). Live TS (`tests/contract/phone.contract.test.ts`): subscribe on/off with `bridge_ready`, refusals from `phone.ws.send` and `phone.http`, `phone_not_configured`, and against a fake phone server (`tests/contract/fakePhone.ts`, written into the harness's temp HOME, S4) `GET /health` 200 and the bridge going online with dial, accept, say and end arriving as frames. `scripts/phone_ws_send_smoke.py` (against the real phone server) is written but has not been run: this checkout's `phone/server` has no installed dependencies or build. Owed, by unit:
  - **L06:** call history and detail (`/api/calls`, `/api/calls/:id/transcript|summary`, `/api/missed-calls`), agents and extensions, red alert, war room, group chat and conference (all on the allow-list; the frames decode); the desktop's call audio (`tts_*` is still not forwarded by Core, and desktop mic and speaker are N units); calls that end while the desktop is away and that it never saw (the resync covers known live calls only; `/api/calls` has no "since"); text or push to talk into a 911/900/902 call goes to the group extension, so no agent hears it (server side, #19, S7).
  - **P09:** screening settings, the SMS agent, voices, local voices and per-extension voice and model through `http`; the agent enrol route (`POST /api/agents/enroll`) stays on Core's allow-list because the old desktop and web Phone > Agents > Add agent use it, and it returns the new agent's connect command; P09 decides whether the new UI keeps it.
  - **S09:** message threads, `POST /api/messages` (new chats) and live `message_*` on the desktop (Core does not forward `message_*` to control subscribers; the bridge lists and applies its own REST answers meanwhile).
  - **A06:** the Kotlin `PhonePlugin` (auth by itself, frames, `http` with the same route allow-list as Core, push to talk and audio), running `tests/vectors/agent-phone-frames.json`.

### M1 Core screens

**S01 Wake, Connect and the top bar's status**
- Features: P.boot-sequence, A.connection-status (UI), N.remote-core-pairing (UI), N.tailnet-discovery (UI), N.install-mode-switch (UI), N.lend-settings (first-run step), P.devices-lending (connect), A.modes (chip), N.remote-presence-heartbeat (label).
- Files: `src/screens/wake/*`, `src/screens/connect/*` (replaces F09's `/connect` frame in `routes/pages.tsx`: Connect, Repair and Pair again land here), `src/shell/TopBar.tsx` (F09 built it; S01 adds device dots, latency and the mode chip popover beside the ConnectionPill; there is no TitleBar). Clears the saved Query cache on a re-pair to another Core (F09 Outcome).
- Deps: F03 F04 F05 F09.
- Tests first: the Wake timeline uses real `status.get{boot:true}` lines (FakeLink), any key skips, reduced motion becomes a fade; the Connect state machine (local silent, Windows tiles, find server list states, code entry, lend step pre-filled from the INI fake); the identity-changed block; mode chip countdown text.
- Live test: e2e `@live` connect to a local jarvisd (silent path). Pair as a client against jarvisd's device port with a minted code (harness) → title shows latency.
- DoD: every Connect error has an action (Get Tailscale, Retry, Pair again).
- Build notes (written before the build):
  - **Wake** (`screens/wake/`): `timeline.ts` is pure. `wakeBeats(reduced)` gives the beats with start times from new `wake*` motion tokens (dot, two breaths, swell into the face, eyes open, blink + particle burst + glow settle, the name, the boot lines, the glide), ending in 2–4 s; reduced motion is one 300 ms `wakeFade`. `bootLines(boot)` makes plain lines only from what `status.get{boot:true}` returned ("3 bots awake", "2 devices online", "1 thing needs you"), skipping zeros and missing fields, so nothing is invented; a late or failed call shows no lines. `particles.ts` is a pure step function for the one canvas layer (MOTION §2: one rAF loop that stops when nothing plays). `Wake.tsx` draws the point of light, then `<Face>` in the executive's body and colour from the boot reply (Cindro's default otherwise), the particles canvas, the name and the lines; any key, click or tap skips to the end; `onDone` fires once. `WakeGate` (shell) shows it once per app start before the frame, unless `ui.prefs.boot` is false or the window was opened by a deep link; with no link it goes straight to Connect.
  - **Connect** (`screens/connect/`): `machine.ts` is a pure reducer over `{phase, …}`: `probing` (local Core, silent: success goes straight in with no screen) → `choose` (Windows tiles "On this PC" / "Another computer"; Linux shows the same choice only when no local Core answers) → `finding` → `found{servers}` / `none` / `tailscale_missing` / `tailscale_signed_out` → `code{host}` → `pairing` → `lend` (pre-filled from the INI) → `done`; `identity_changed` blocks on an fp mismatch and only "Pair again" or "Use this PC" leave it. Every error phase carries at least one action (a test walks them all). The native side is one interface, `native/connect.ts` `ConnectNative` (probeLocal, discover, pair, lendDefaults, setLend, openTailscale, platform). The Tauri impl uses `device_pair`; discovery, the lend INI and install mode are N03/N04 commands that answer `unsupported` until then, and the machine turns `unsupported` into "Type the address" (no dead end). `Connect.tsx` replaces F09's `/connect` frame.
  - **Top bar** (`shell/`): `DeviceDots` from `devices.overview` + `devices.changed` (a dot per device, online/offline, labelled); `LatencyLabel` from a `ping` every 10 s on the shared clock ("cindro-core · 23 ms" on a client link, just "23 ms" locally, hidden when offline); `ModeChip` from `mode.get_active` + `mode.changed`, hidden in `normal`, text from pure `modeChipText(mode, now)` ("Focus · 42 min left", "Driving", "Focus · until 5:30 PM"), its popover offers "End now" (`mode.clear_override`). New typed methods: `ui.prefs.get`, `devices.overview`, `mode.get_active`, `mode.clear_override`.
- Outcome: built per the notes, then fixed after three reviews (code, plan, UI). Where it differs from the notes:
  - **Wake.** Black in both themes (`wake*` colour tokens; the frame face's outline is off on it). The face hands off with a measured FLIP onto the top bar's face (`[data-wake-target]`), not a `layoutId`, because the wake sits above the frame; the frame is mounted from the start and fades in under it. The particles fly out past the face on the one canvas (linear fade, 24 of them). Reduced motion holds the plain lines while they can be read: until boot settles, at most `wakeReducedCap` (2 s), then `wakeReducedRead`. The prefs wait is one deadline (`timing.prefsWait`); the tap that skips is swallowed; the lines are a live region; the hint says "Tap to skip" on touch; deep links and other windows skip it (`wakeOnStart`). Amends "with no link it goes straight to Connect": the wake plays and ends on Connect when no Core answers; with no link at all, Connect is the page under it from the start (nothing swaps under it as it plays).
  - **Connect.** One paper card whose content changes; each step's heading takes the focus; skeleton tiles while it looks; the address gets Core's device port (8796) when none is typed; six code cells over one real input (paste, one-time-code, auto-submit); errors inline above what was typed, in plain words (`bad_pair_code`/`not_paired` → "That code didn't work"; local failures say it was this computer); option cards with switches for the lend step and "Ask me first / Never" for the real screen; Back on each step. Added phases: `no_local` (On this PC with no Core: Retry, Another computer, Set up this PC on Windows), `recall` (Pair again from the pill: the saved server's code step), `key_refused`; the pill opens Connect with `?why=identity|pair|key`. A local Core that answers goes straight in on every desktop platform (Windows shows the tiles only when none answers). AnimatePresence `mode="wait"`: `popLayout` positions the leaving step with an inline `<style>`, which `style-src 'self'` blocks (a guard test in `tests/unit/tools/csp.test.ts`).
  - **Pairing for real.** `ConnectNative` is `platform, canUseLocal, probeLocal, discover, pair → {deviceId, sameCore, lend}, setLend, lendDefaults, openTailscale, installMode, saved, forget, remoteLink, localLink`. Tauri: `device_pair`, then `device_connect`, then `devices.lend.get` (the step is pre-filled from Core's own lend for the device) and `devices.lend.set` over `device_call`; `probeLocal` is `link_connect` within `timing.localProbe`. After the lend step the app leaves Connect, then moves onto a `TauriDeviceLink` (new: the `device_*` IPC and `device://state|event`; `fp_mismatch` blocks with `blockedReason`, which the pill turns into Pair again → the identity block). New Rust commands `device_saved` (host, deviceId, name; never the fp or a key) and `device_forget`, and `same_core` on the pair reply; `main.tsx` starts on the paired Core's device link when one is saved (`startLink`), else this computer's. A different Core starts clean: the saved Query cache and the device outbox are cleared (F09 Outcome). The dev WsLink and the device link keep their outbox in localStorage (`browserStore`, F06 Outcome).
  - **Top bar.** The status is three groups: the mode; the devices with the connection; STOP with the face. Devices: a glyph and 7 px dots in one quiet pill, offline a hollow ring, a list of the devices on click, nothing while the link is down. Latency is inside the pill ("Connected · 8 ms"; "cindro-core · 23 ms" on a client link from `devices.overview`), shown not spoken, left out on medium and the phone strip; the ping runs every `timing.ping` (a services timer, not the shared clock, which ticks only for what is on screen). The mode chip has its icon and a short form on medium and in the phone strip; its popover is a layer (`StatusPopover` over `useDialog`) that says until when and why, offers End now only for a manual override, and gives a 6-second Undo through `mode.set_override` (new typed method; toasts take one action). `LatencyLabel` is gone.
  - **Owed to N03** (each answers `unsupported` today, with a note and a way on): tailnet discovery (`discover`, so Another computer goes to the address step), Get / Open Tailscale, the found servers' probe dot, and subscribe and catch-up on the desktop device link (F06 Outcome). **Owed to N04:** the installer INI's `[lend]` defaults (`lendDefaults`) and the install mode (Set up this PC, `installMode`). **Owed to P01:** the chip's "→ next mode" and "N things waited for you" on leaving a mode (DESIGN §8.1).
  - Checks: the MOTION §6 gates for the wake (a frame probe with no layout shift, visual snapshots dark and light at desktop and phone, touch tap-to-skip), Connect (a keyboard-only pairing run, touch at phone size, visual snapshots of each step) and the top bar (visual snapshots at desktop, medium and phone, the popover open). `@live`: a real pairing with a minted code through the app's Connect and Tauri paths (Rust's device link played over a real socket), the lend saved to Core, and the pill naming the paired Core with a real round trip.

**S02 Home**
- Features: P.home-dashboard, A.settings-prefs (`home.summary`), A.proactive (briefing card), N.system-stats (Detailed tile: deferred to N07, see Outcome).
- Files: `src/screens/home/*` (replaces F09's `HomePage` frame, keeping its `Ready` gate: no sections before seeding), `src/shell/ActivityRail.tsx` (new, it fills F09's side placeholder in `Shell.tsx`).
- Deps: F08 F09 F03.
- Tests first: section order and the stagger token; Needs you items from the approvals and questions slices; Coming up countdowns from `schedule.list` (which holds the briefing, recap and prep rows too); "Updated N min ago" when offline; "Finish setting up · N left" from the onboarding slice; empty states with actions.
- Live test: e2e `@live`: create a schedule via RPC → Coming up shows it with a countdown; raise an approval (mock brain) → Needs you shows it.
- DoD: Home renders with no sample data when Core is down (a test asserts the no-fixture code path).
- Build notes (written before the build; corrected 2026-12-14 after the review, where they were wrong against Core):
  - **Data**: typed methods `schedule.list` → `{schedules}` (each row `{id, name, kind, bot_id, enabled, next_run (epoch ms, 0 = none), next_run_display}`; for a person it already returns every `checkin.list` row, Core's built-in briefing, recap and prep included, so Home reads `schedule.list` alone), `onboarding.get` → `{done, objectives{name: open|addressed|skipped}}`, `home.summary` → `{executive{name, face{body, colour, state}}, team[{id, name, face}], briefing{id, kind, title, text, created} (the latest one, in full), proposals[Proposal], mode, …}` and `auth.health` → `{provider: {ok, unknown?, detail}}`. (`briefing.list` returns `{briefings}` of whole briefing bodies, not schedule rows; Home uses `home.summary.briefing` instead.) Query keys `["proactive","schedules"|"home"]` are saved for offline; `proactive.changed` (sent for Core's chief-of-staff items, not routines) refetches them, `onboarding.changed` refetches `onboarding`, `auth.health` refetches `["auth"]` (never saved). Core sends no event when a routine is added, changed or fires, so Coming up refetches a few seconds after its soonest run passes (`scheduleSettle`) and every five minutes (`schedulesRefetch`).
  - **Model** (`screens/home/model.ts`, pure): `HOME_SECTIONS` = Needs you, Happening now, Coming up, each entering at `stagger(i)`; Needs you leads while something waits, else it moves under Happening now; `needsYouItems(approvals, questions, now, sessionBots)` (live approvals and open questions, oldest first by Core's `created_at`, each with its bot), plus `problemItems(auth.health)` and `reviewItems(proposals)`; `happeningItems(jobs)` (queued, running and needs-input jobs, newest start first, by Core's `started`); `comingUp(rows, now)` (enabled rows with a future `next_run`, soonest first, at most 5) with `countdown(at, now)` ("in 12 min", "in 3 h", then the weekday and time, then the date from 6 days out); `setupLeft(onboarding)` (objectives still open; null once done).
  - **Home** (`screens/home/Home.tsx`) keeps the `Ready` gate. The header keeps the h1 "Today" (BRIEF §3 supersedes DESIGN §6.3 item 1's display greeting) with the executive's face beside it and, under it, the greeting, date, time and mode, then the live summary ("2 things need you · 1 task running · Next: …"). Needs you lists each item with its bot's face, who and when (and its expiry), a kind pill and one action; a row opens its card (`?card=<id>` in the bot's chat, the Inbox for suggestions, Setup for a broken sign-in); the count sits in the kicker with Open Inbox beside it. Happening now lists the live work (face, status, how long it has run; a row opens its chat) or offers "Give Cindro a task"; Coming up lists the countdowns (a row opens its bot) or offers "Set up a routine"; a "Finish setting up · N left" tray opens /setup; the latest briefing has one way in. Offline, the alert stays (X9), "N things were waiting" leads to the Inbox, and the last known Coming up shows under it with "Updated N min ago" (MOTION §5), since routines are times, not claims about now.
  - **ActivityRail** (`shell/ActivityRail.tsx`) fills the side column. On Home it shows the team (each face with what it's doing) and Devices, not the page again; elsewhere Now (running work), Coming up (next 3) and Devices. Each empty part has one next step; offline it keeps the last known Coming up and devices with their age; before Core answers it holds a skeleton.
  - Live: e2e `@live` creates a schedule over RPC and sees it in Coming up with a countdown; the mock brain's `order_propose` raises a real approval and Needs you lists it.
- Outcome (2026-12-14, after the three reviews of the first build):
  - Built as the corrected notes above. Review fixes: Coming up refetches after its soonest run and on a timer; the countdowns run on a minute clock (one timer to the next minute, caught up on wake) instead of an animation-frame loop; nothing in Home or the rail claims an empty list or "no devices" before Core has answered or when the call failed (Coming up says "Couldn't read what's coming up" with Retry); Needs you sorts by Core's times and follows an approval's expiry to the second; `onboarding.get` is not called again once setup is done; the problems row (a broken sign-in, plain words, Fix → Setup) and suggestions for review join Needs you; every row opens where it leads; arrow keys move through each list; rows rise in after their card, move in place when others come and go, and an ask handled anywhere stays a moment as a "Handled" pill (`handledHold`); the layout keeps its bottom padding, clears the floating bars on the phone, lines rows up with their kicker, widens the page on large windows (`pageWide`) and gives the rail an edge; wide rows press at `pressScaleWide`; scrolled content fades under the top bar; Coming up rows carry a Lucide glyph of their kind. `useCoreQuery` lives in `services/coreQuery.ts`; the live specs' raw client in `tests/e2e/rawCore.ts`. New browser spec `tests/e2e/home.layout.spec.ts` runs against a standalone fake Core on loopback (`tests/e2e/homeCore.ts`). The shell visual spec fixes the clock, since Home's greeting line shows the time.
  - Live run (jarvisd built from the jobs-cancel worktree; the first review's red run was a stale daemon): `bun run test:e2e:live`: 4 passed, `@live Coming up counts down to a real schedule; Needs you lists a real approval` among them; contract project (without the turn suite): 7 files, 31 tests passed, `home.contract.test.ts` 4 of them (`schedule.list` after `schedule.create`, `onboarding.get` values, `home.summary`, `auth.health`).
  - Core gaps (app-side workarounds in place; Core untouched): no event when a schedule or check-in is created, updated, removed or fires (Coming up refetches on a timer and after the soonest run); no event when a bot proposes something for review (suggestions refresh with `home.summary` on its timer); `onboarding.get` is not a pure read (it refreshes auth health and the codex sign-in and republishes onboarding), so the app stops calling it once setup is done.
  - Deferred, with owners (2026-12-14):
    - N.system-stats (the Detailed Home tile with this computer's stats), plus DESIGN §6.3 Detailed's activity by bot and command center → **N07** (`stats.rs` is the source and isn't built; Home reads no `detailLevel` until then).
    - Happening now rows become compact `JobCard`s with the same `layoutId` → **S07** (`cards/JobCard.tsx`).
    - The rail as a sheet below 1024 px and the Now sheet (UI review 23) → **S07** (`shell/NowSheet.tsx`, already in its Files).
    - The top bar's live claims while offline ("Inbox 3", "2 tasks running"), its clipping at 900 px, the Now pill's dot colour (blue for live) and counting Home's problems and suggestions in the Inbox badge (it counts approvals and questions only) → **S01** follow-up (`TopBar.tsx`, `NowPill.tsx`, `NavLinks.tsx`).
    - The needs-you glow behind the executive's face on Home while it waits on you → whichever of **S03** (faces row) or **S07** (Now) builds the needs-you glow first (the canvas-layer note under F03); Home shows the face in its waiting state until then.

**S03 Bots index, pins and the subagent tree**
- Features: P.one-chat-per-bot (index), P.bots-nav-pinning, M.subagent-tree, A.bots-team (list and hire entry), C.team-proactive-modes-connectors (list part).
- Files: `src/screens/bots/*`.
- Deps: F08 F09 F03.
- Tests first: one row per bot (dedupe); pins persisted to `ui.prefs.pins` and reordered optimistically with rollback; the subagent tree from `parent_session_id` (orphans become roots; `✦ n` badge; finished ones drop out); prefetch on 120 ms hover or pointerdown; Hire a bot opens the executive's chat with the proposal intent.
- Live test: e2e `@live`: `agents.dispatch{parent_session_id}` → child nested with a badge; pin syncs to a second connected client (two WsLinks).
- DoD: the faces row is keyboard-roving and screen-reader labelled.
- **Build notes (2026-12-14, before the red commit):**
  - **Data (checked live)**:
    - `bots.list` → `{bots:[{id, name, kind (executive|specialist|worker), archived, face{body, colour, state}, identity{name, personality}, parent_id, standing_session_id}]}`. `standing_session_id` stays empty until the bot's chat exists.
    - `bots.standing{id}` → `{bot_id, session_id}` makes that chat when it's missing.
    - `agents.running` → `{agents:[{id, title, agent, parent_session_id, running, live, state, created, standing_bot_id}]}`. Corrected after review: it lists every session ever run as an agent, finished ones included, and a specialist's own standing chat too (its `agent` is the bot's slug and `standing_bot_id` is set). `running` is true only for `running`/`starting`; a live subagent waiting on the user has `live: true` and another state. `title` is the dispatch label (often just "subagent"); the task text isn't in the row (Core gap).
    - `agents.dispatch{parent_session_id, task, system_prompt}` → `{session_id, parent_session_id}`.
    - `ui.prefs.get` / `ui.prefs.set{pins}` → the whole prefs object with `rev`, and `pins: string[]`. `ui.prefs.changed` fires to every client.
    - `bots.panel{id}` and the first windowed page of `session.history` (`{session_id, compact: true, limit: 60, max_field_chars: 16000}`, the page S04 opens with) are what prefetch warms; never the unwindowed log.
    - Query keys: `["bots"]` (exists, seeded from the connect seed so `bots.list` is read once), `["agents"]` (new), `["prefs"]` (exists), `["panel", id]` (not persisted: live task state) and `["history", sid]`.
    - Found live: Core sends no event when a subagent starts or ends. `session.opened` skips child sessions on purpose (ControlServer.cpp, "TOP-LEVEL sessions only"), and it goes only to admin clients. So `["agents"]` is re-read every `agentsPoll` (5 s) while Team is shown; react-query pauses this while the window is hidden. This poll is the one documented exception to F08's "no polling" rule, until Core closes the gap. **Core gap:** an `agents.changed` admin event on dispatch and on end (or `agents.running{live_only}`) would replace the poll (FEATURES Core gaps). Whether a Tauri window hidden to the tray reports `hidden` (so the poll pauses) is checked in N01/N02.
  - **Model** (`screens/bots/model.ts`, pure):
    - `botRows(bots)`: one row per bot id (dedupe; the last copy wins). Archived bots and workers drop out. The executive comes first, then the rest by name.
    - `pinnedFaces(rows, pins)`: pins in pin order. Unknown or archived ids are skipped.
    - `sortRows(rows, needsYou)`: the executive, then the bots that need you, then the rest by name (stable).
    - `togglePin(pins, id)` (refuses a 25th pin: Core keeps 24, `PIN_CAP`), `moveBy(order, id, ±1)` (within the shown order; an edge move changes nothing) and `samePins` return new arrays or compare.
    - `subagentTree(agents, rows, sessions, sessionBots)`: each live subagent (`running`, or `live` and not ended, so one waiting on the user stays) nests under the bot whose chat is its `parent_session_id` (any chat the store knows is that bot's, not only the standing one), or under another subagent. A bot's own chat (`standing_bot_id`, or a known bot chat) is never a subagent. Orphans become roots in their own "Other helpers" group. Unknown parents are returned so the service re-reads `bots.list` once. A subagent whose chat the store saw end drops out. Each bot row's `✦ n` counts all its descendants.
    - `ago(at, now)`: the row's time ("now", "12 min", "3 h", "2 d").
  - **Services** (`services/bots.ts`):
    - `useBotRows()` (rows, failed, retry, updatedAt), `useTeamDetail()` (`screens.team`, else `detail`), `usePins(known)`, `useWatchBots(rows)` (watches every bot's chat and loads its first page, so lines are live and rows show the last reply and time), `useBotActivity()` (on the shared clock, through `formatActivity`) and `useSubagentTree()`.
    - `usePins()` is optimistic with an honest rollback: the query cache holds only what Core said, and the changes being saved sit on top as operations. One `ui.prefs.set` at a time; what changes meanwhile goes next as one list (the latest intent wins). A refusal drops only the unsaved operations, so the pins fall back to Core's latest (another device's change included) and the rest of the prefs are never touched. Nothing is sent before `ui.prefs.get` has answered. A change that changes nothing isn't sent. Try again redoes the refused operations on top of the pins as they are now.
    - `usePrefetchBot(row)`: a 120 ms hover timer, pointerdown or keyboard focus prefetches the panel and the first history page (through S04's one fetcher, `services/chat.ts` `fetchHistoryPage`), only while connected. Leaving before 120 ms cancels it.
    - `useHireBot(execName)`: one `bots.standing{id:"exec"}` at a time, then re-reads `bots.list` (Core sends no `bots.changed` when it makes the chat) and navigates to `/team/exec/s/<sid>?intent=hire`. `intent` is a new search param (`hire` only). A failure says "Couldn't open {executive}'s chat. Press Hire a bot to try again."
  - **UI** (`screens/bots/BotsIndex.tsx`) replaces F09's `TeamPage` behind the same Ready gate:
    - **The faces row** is a `toolbar` (divs, no list items) of pinned faces, 56 px at every size (DESIGN §6.4's 44 px is the Dock's). Each face button is named "Open {name}" with its activity as the description, and carries `aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"`. Roving tabindex (one tab stop): arrows, Home and End move focus; Alt+Arrow moves the pin and a polite live region says "Forge moved to 2 of 3". A mouse drag starts after 4 px (`dragSlop`), a touch drag only after a 350 ms long-press (`dragPress`), so a swipe scrolls the row (`touch-action: pan-x`, `layoutScroll`); the order is kept locally while dragging and saved once on release, only if it changed, and the click that ends a drag never opens the bot. The row fades at an edge with more to scroll to and a vertical wheel scrolls it sideways. Faces show Core's real state (working on a turn, offline grey) and the needs-you glow.
    - **The chat list** has one row per bot: face 32 (with the glow when it waits), name, ActivityLine (else the bot's last reply), its time (`ago`), a terracotta dot when it needs you, a pin toggle (Lucide `pin`, `aria-pressed`, shown on hover on desktop unless pinned) and the helpers badge (a drawn sparkle and the count, "2 helpers working" for screen readers). The bot that needs you sits right under the executive. In Detailed, subagents nest under their bot as links to `/team/$botId/s/$sessionId` with their elapsed time; Simple keeps only the badge (P.one-chat-per-bot). Orphans get their own "Other helpers" group after the bots. Rows fade in with a stagger on first appearance, move by position only (no squash) and fade out over `exit` (150 ms); only a fade under reduced motion. Up and Down arrows move between rows. Hire a bot is the last row, with a ghost face and "Cindro will suggest one", and moves with the list.
    - **A refused pin change** is said next to the control it came from (the faces row or that bot's row), in the error colour (not terracotta), with Core's reason and Try again; the control nudges 2 px (MOTION §3.11, which wins over DESIGN §7.3's toast and shake) and keeps focus. Try again puts focus back.
    - **Empty** (only the executive): the EmptyState card "Only your executive so far" with Hire a bot, under Cindro's row. With two or more bots and no pins, a dashed pin slot holds the hint.
    - **Errors**: `bots.list` refused → ErrorState with Try again; while loading, a skeleton. Offline with a list already loaded, the list stays (pins disabled) under "Offline · From N min ago · Retry" (the Ready gate's `kept`).
    - A row opens `/team/$botId`.
  - **Not in S03** (each with its owner, written into that unit's entry):
    - The Detailed-only "Pages" list of manifest pages: L08 (M.manifest-custom-pages).
    - The chat itself, the subagent breadcrumb ("Cindro › Read the logs") on the child route, the shared-element move from a Team face or row to the bot page (MOTION §3.2, DESIGN §7.4 #2 and #3; Team already marks faces with the bot id and rows with `data-row-sid`), and a Detail toggle reachable from Team (the ⋯ menu): S04.
    - `intent=hire` starting the `bots.propose` card: S06.
    - `agents.result` for a finished subagent, and the bot page's chat-list column at large widths (F09's deferral): S07.
    - The 400 ms face peek and the long-press / right-click quick menu on a bot (MOTION §4): S08.
    - Ctrl 1–5 for the pinned bots (DESIGN §3.5): S10.
    - Dropping files on a bot face (MOTION §4): N06 (and A07 on Android).
    - `facePinDock` (44 px) and the Dock's faces row: N01 (Linux) and N02 (Windows "Dock to edge").
    - The light-mode floor shadow under 32 px row faces (reads as a smudge): F03 follow-up (hide the floor below 40 px).
    - Rejected: a brain or agent label on subagent rows ("Codex · 2:14"). Core's `agent` is the dispatch label, not the brain, so the row shows only the task title and elapsed time.
- **Outcome (2026-12-14):**
  - **Built:**
    - `screens/bots/{model,BotsIndex,bots.css}.ts(x)` and `services/bots.ts`.
    - `services/coreQuery.ts`, the shared Core query hook that Home now uses too.
    - Methods: `bots.list`, `bots.standing`, `bots.panel`, `agents.running`, `agents.dispatch`, `session.history` and `ui.prefs.set`; `ui.prefs.get` now carries `pins`.
    - The `intent=hire` search param.
    - Timing tokens `prefetchHover` (120) and `agentsPoll` (5000), and size tokens `facePin`, `facePinDock`, `faceRow` and `faceSub`.
    - `tests/e2e/rawCore.ts`, shared by the live specs.
  - **Tests:** model 13, component 16, contract 4 (live jarvisd) and `@live` 1. In the `@live` test, two windows see a subagent dispatched with `brain:"api"` nest under Cindro with `✦ 1`, and a pin made in one window shows in the other through `ui.prefs.changed`. Live run: 5 passed (bots, home and three shell tests).
  - **Owed:** `facePinDock` (44 px) waits for the Dock layout (N01/N02). Hire's `intent=hire` is read by S06's `bots.propose` card.
  - **S03 review fixes (2026-12-14):** three reviews (code, plan, UI) found 1 blocker, 35 major and 41 minor issues; all are fixed or deferred to a named unit.
    - **Fixed:** the hover prefetch reads only the first windowed history page (was the whole log); a specialist's own chat is never shown as a subagent; subagents started from any of a bot's chats nest under it (unknown parents re-read `bots.list`); a waiting subagent stays in the tree; pins rebuilt as server truth plus pending operations (serialized saves, latest intent wins, nothing sent before `ui.prefs.get`, rollback of pins only, Try again redoes the operations, 24-pin cap with a hint, unknown ids pruned); drag keeps its order locally, saves once only if changed, rolls back on refusal and never opens the bot; touch drags only after a long-press, swipes scroll; faces show Core's real state; the needs-you glow (breathing, a still ring under reduced motion) on pinned and row faces; Team watches every bot's chat so lines are live, with the last reply and a time; rows sorted with the bot that needs you under the executive; Simple hides helper lists; subagent rows are links with elapsed time; orphans in their own group; the toolbar is divs with one tab stop, key shortcuts and a live announcement; badge and lists named "helpers"; Team re-renders only for what it shows (memo rows, shallow selectors); `bots.list` errors and loading have states; offline keeps the loaded list; `bots.list` read once (seeded); bot panels not persisted; Hire guarded against double clicks, names the executive, re-reads bots; prefetch on focus and only while connected; motion without squash (`layout="position"`), 150 ms exits, Hire moves with the list, pinned faces animate in and out, a first-appearance stagger; refused pins nudge, say why next to the control and keep focus; hover and press read in both themes; the page sizes to its content so the phone's last row (Hire a bot) clears the floating bars (`shell.css.ts`); invalidation keys typed to zero-argument roots.
    - **Tests:** model 24, Team component 35, e2e `team.spec.ts` 8 (mouse drag, refused drag, no-op drag, touch swipe, long-press drag, Hire clearance, reduced-motion fade, no squash), visual `team.visual.spec.ts` 10 (dark and light, 412×915 and 1280×800, data, only the executive, a refused pin), contract 4 → 6 (held turns on the mock brain, nesting asserted unconditionally, a specialist's chat; plus a paired-phone case in `device.contract.test.ts`), `@live` 1 → 2 (Detailed, the helpers badge, a specialist case). Tests for the `intent` parser and timing tokens landed in the green commit before; this round's model and Team tests landed red first, the e2e and contract specs with the fixes they check.
    - **Deferred:** see "Not in S03" above (S04, S06, S07, S08, S10, N06/A07, N01/N02, L08, F03).

**S04 Chat thread**
- Features: A.chat-sessions (thread), C.chat-sessions (thread), N.chat-sessions (thread), P.one-chat-per-bot, P.copy-button, P.thinking-indicator, P.chat-history-windowed, P.reply-chips, P.simple-detailed (thread), N.clipboard-copy (browser clipboard; the Tauri plugin path is N07's), C.file-offers (card), A.files-workspaces (diff cards).
- Files: `src/screens/chat/{BotSpace,Thread,Message,ThinkingBlock,ReplyChips,TodayStrip,ModelChip}.tsx`, `src/cards/{DiffCard,AttachmentCard,FileOfferCard,FileGlyph}.tsx`, `src/face/SharedFace.tsx` (SetupProgress is S11's).
- Deps: F04 F06 F08 F09.
- Tests first: rendering for every `ev.kind`; `aside` hidden in Simple; the 12k cap with full Copy; "Thinking… Ns" → "Thought for Ns" from timestamps; history paging (`limit:60`, `before_seq`, `max_field_chars`); Stop shown on reopen with no `final`; `final{cancelled}` → "Stopped"; lossless Simple/Detailed switch keeps the anchor; reply chip → bubble morph sends text; the model chip shows the running model and fallback reason; the TodayStrip only in the executive chat; "Caught up · N new" toast.
- Live test: e2e `@live`: send → stream → final with the mock brain; reopen a long chat (500 seeded events) under 100 ms from cache; cancel → "Stopped".
- DoD: virtualized thread, no frame over 16 ms at 2,000 messages (frame budget: V03; S04 proves virtualization, a screenful drawn and opening at the newest row, in a real browser). Wire F07's cassette daemon into the Playwright `e2e` layer with a cassette of the app's own connect and one turn (F07 Outcome).
- From S03 (review): the subagent breadcrumb on the child route `/team/$botId/s/$sessionId` ("Cindro › Read the logs", M.subagent-tree); the shared-element move from a Team face (`face:<botId>`) or row (`row:<sid>`, Team rows carry `data-row-sid`) into the bot page header, with the reduced-motion cross-fade (MOTION §3.2, DESIGN §7.4 #2–#3); the Detail toggle in the ⋯ menu also reachable from Team (`ui.prefs.screens.team`). Each with a test. M.subagent-tree joins this entry's Features for the breadcrumb.
  - **After the S03 merge (2026-12-14):** S03's review handed S04 the three items above after S04's review fixes were done. The face's shared move is built (`face/SharedFace.tsx`: the pinned face, else the row's, grows into the chat header; a fade under reduced motion). `row:<sid>` (#3) stays S08's, as recorded below. The subagent breadcrumb on the child route and the Detail toggle reachable from Team are not built in S04 yet.
- **Build notes (2026-12-14, before the red commit):**
  - **Core shapes** (core/src/Protocol.cpp `NormalizedBrainEvent`, daemon ControlServer):
    - Session events are `session.event{session_id, seq, ts, ev}`. `ev.kind` is one of thread_started, turn_started, thinking{text}, message{role, text, message_id?, aside?, via?, suggested_replies?}, message_delta{text}, tool_call{call_id, name, args, server?}, tool_result{call_id, ok?, output/result}, approval, chat_card{card_id, card_type, title, spec}, widget_state, attachment{file_id, name, mime, size, caption?}, diff{path?, diff/patch}, usage{tokens…, model?}, final{cancelled?}, error{message} or driving.state.
    - `session.history{session_id, compact:true, limit:60, max_field_chars:16000, before_seq?}` → `{events:[{seq, ts, ev}], session:{id, model, brain, state, standing_bot_id}, last_seq}`.
    - `session.replayed{session_id, last_seq}` ends a resume replay.
    - `session.cancel{session_id}` stops a turn.
    - `session.send` goes through F06's outbox.
  - **Store** (`store/ingest.ts`): each SessionView also keeps `rows`, its sequenced events (`{seq, ts, ev}`), from live events and history pages, deduped by seq and in seq order. It also keeps `oldestSeq` and `hasOlder` (the last page was full). `messages`, `streaming` and the turn state stay as they are.
  - **Model** (`screens/chat/threadModel.ts`, pure): `threadItems(rows, {detail})` turns rows into items:
    - **message**: capped at 12,000 characters on screen with `truncated`; Copy copies the full text. An `aside` message shows only in Detailed. Chips come from `suggested_replies` on the latest assistant `via:send_message` message, at most 4, and only while no user message follows it.
    - **thinking**: one block per turn. "Thinking… Ns" counts from the first thinking ts while live; when the next event lands it freezes at "Thought for Ns", from the timestamps.
    - **tool**: a call paired with its result by `call_id`; Detailed only.
    - **card**: `chat_card`, rendered by a small registry. Unknown types get a titled fallback; S06 adds the real cards.
    - **attachment**, **diff** (read-only; Stage, Revert, Commit and Open PR are S08 and P05), **usage** (Detailed) and **error**.
    - **stopped**: from `final{cancelled}`.
    - Not shown: turn_started, thread_started, message_delta (the live bubble comes from `streaming`), widget_state and approval (the card is S06's).
    - `anchorKey` / `restoreAnchor` keep the first visible item in place across a Simple/Detailed switch.
    - `historyParams(oldestSeq?)` gives the paging params.
  - **UI** (`screens/chat/`):
    - **BotSpace** is the route for `/team/$botId` (standing chat via `bots.standing`) and `/team/$botId/s/$sessionId`. Its header holds face 32, name, ActivityLine, the ModelChip, a Simple/Detailed switch (per-screen override in `ui.prefs.screens.chat` (Core keeps `screens{"<screen>": "simple"|"detailed"}`), falling back to the global `detail`) and Stop while a turn runs (also on reopen with no `final`).
    - **TodayStrip** shows only in the executive's chat: "N need you · next routine at T · M tasks running". It collapses, and that is remembered in localStorage.
    - **Thread** (`role="log"`) is virtualized with @tanstack/react-virtual. It has Load earlier, follows the bottom when already there, and shows the "Caught up · N new" toast after `session.replayed` (tap scrolls to the first new item).
    - **Message** shows the bubble, Copy and the cap notice.
    - **ThinkingBlock** is collapsed and expands to the text.
    - **ReplyChips**: a tapped chip morphs into the user's bubble (shared `layoutId`) and sends through the outbox.
    - **ModelChip** shows the model actually running: `usage.model` when a turn reported it, else the session's `model`. When they differ it reads "Running X instead of Y". **Core gap:** Core sends no fallback reason.
  - **Cards** (`src/cards/`): DiffCard (path, +/− counts, unified lines), AttachmentCard (name, size, caption; images through `attachment.get`) and FileOfferCard (`file.offer`; Save through `file.get` as a download). The A07 native save and share comes later.
  - **Not in S04**:
    - SetupProgress belongs to S11 (onboarding), so it isn't built here.
    - The composer is S05; S04 sends only from reply chips. The live test sends over RPC.
    - Approval, question and the other chat cards are S06.
    - Diff actions are S08 and P05.
  - **Cassette e2e**: `tests/e2e/chat.cassette.spec.ts` replays a recorded cassette (the app's connect plus one mock-brain turn) through F07's fake daemon in the Playwright `e2e` project.
- **Outcome (2026-12-14):**
  - **Built as noted**, with these changes found while building:
    - **Per-screen detail** is `ui.prefs.screens.chat` = `"simple"|"detailed"` (Core's ControlServerUi merges `screens` per key), not `screens.chat.detail`. The switch saves `{screens:{chat:…}}` at once and rolls back if Core refuses.
    - **Caught up · N new** uses F06's replay count (`session.replayed{count}`, resume.ts ReplayCounter): the newest `count` rows came from the replay, and N is the messages among them. The chat watches its session again with the seq its first page reached, so a reconnect resumes from there.
    - **The chat stays mounted through a reconnect.** It is gated by `Ready` only when no Core is set up. Under `Ready`, the reconnect's re-seed unmounted it, which dropped the watch and the resume count. Offline it shows what was already seen and claims nothing new.
    - **Virtualization** is `services/virtualList.ts`, react-virtual's own small hook over `@tanstack/virtual-core` (now a direct dependency, pinned to the lockfile's 3.20.0), because the `react-hooks/incompatible-library` rule flags `useVirtualizer`. Rows taller than the estimate are measured; a 0-high scroller or row falls back to the window height or `size.threadRow`.
    - **Load earlier** is a sticky pill at the top of the thread (inside `role="log"`), not a row.
    - **The executive's plain text is an aside.** The talker speaks through `send_message`, so its plain text shows only in Detailed. The live and cassette turns reply with `send_message`, as a real talker does.
    - **Hire seeds the chat's `bots.standing` answer** (`qk.standing`), so the chat it opens doesn't ask again.
    - **No gap between the first page and the watch.** The page loads history, then subscribes, so an event that lands in between was lost (the live run missed the user's own line). Once the first page is in, the chat watches again with `since_seq` = its last seq, `-1` for an empty chat, and Core replays the gap. The link's cursor drops what was already seen.
    - **Stop** sends `session.cancel`; Core ends the turn with `final{cancelled:true}`, shown as "Stopped". Live tests find it with `exact: true`, because the top bar's STOP (hold to confirm) also matches "Stop".
  - **Decided:** history pages are not saved to disk (`persist.ts`: `history:false`, `attachment:false`): a page can hold 60 × 16k characters. Reopening is instant from memory and the store keeps every row seen.
  - **Cassette e2e is wired** (F07 Outcome). `tests/fake-daemon/cassettes/app-chat-turn.json` holds the app's own connect for the executive's chat with one turn in its history. It is recorded by the new Playwright `record` project (`JARVISD=… bun run cassettes:record-app`, `tests/e2e/chat.record.spec.ts`; never in CI) and replayed by `tests/e2e/chat.cassette.spec.ts` in the `e2e` project. Re-record it when the app's connect calls change.
  - **Test notes:** happy-dom has no layout, so the component test checks that a 2,000-message chat draws only a screenful. Opening at the newest row, with fewer than 100 rows drawn, is checked live (`chat.live.spec.ts`, 100 turns, >500 events, reopened from cache in under 100 ms). The 16 ms frame budget at 2,000 messages is owed to V03 (performance baselines), which measures in a real browser.
  - **Core gaps:**
    - The model chip says "Running X instead of Y" but Core sends no reason for a fallback.
    - `file.offer` goes only to the device channel (Contract C, phones). A desktop on the admin channel never gets one, so the FileOfferCard shows on Android only until Core also announces offers on the control channel.
  - **Deferred, with owners:**
    - `?intent=hire` (the `bots.propose` card in the executive's chat) → S06 (cards).
    - Approval, question and other chat cards → S06.
    - The composer and sending typed text → S05.
    - Diff Stage/Revert/Commit/Open PR → S08 and P05.
    - Native save and share for offered files → A07 (Android) and N06 (desktop pickers).
    - The bot page's chat-list column → S08 (bot panel).
    - SetupProgress → S11.

- **Review fixes (2026-12-14):** three reviews (code, plan, UI) and one fixer pass. What changed against the Outcome above:
  - **History and the watch.**
    - S03's prefetch now uses `historyParams` through one fetcher (`services/chat.ts` `fetchHistoryPage`), so a chat opened from a pressed Team row never reads the raw, uncapped log, and the warmed page reaches the store.
    - `hasOlder` is Core's `has_more` when sent (the length guess otherwise), and the first page sets it when held rows were already older.
    - The re-watch asks Core to replay from the page's own `last_seq` on every link: `watchSessions(ids, seen)` sets the cursor to what the caller holds, back or forward (`ResumeCursor.replayFrom`), TauriLink sends the lowest seq of one tick, and the Rust link resubscribes on a replay request even when the union is unchanged. The store merges a replayed row below its cursor that it never held.
    - A compact page's folded thinking row replaces the held chunks it covers.
  - **Thread model.** Tool rows open to their args and output (capped at 12k, Copy copies all of it); a tool Core reports only as a result (Codex) shows; usage shows only with token counts, one row per turn, in short numbers; chips are placed in one pass; "Caught up · N new" counts only what the current level shows.
  - **Thinking clock.** The live "Thinking… Ns" counts on this app's clock from the receipt time of the first chunk (`Row.at`); "Thought for Ns" is a difference of two Core timestamps; the count stops once the reply streams.
  - **Stop.** Once Core takes `session.cancel` the turn reads "Stopping…" (the caret gone) until `final{cancelled}`; the reply that was streaming stays, marked "Stopped here". The header's Stop is named "Stop this reply" (the top bar's STOP stops everything), carries a stop glyph, and Ctrl+. stops the turn (BRIEF §4).
  - **Every state has a way on.** Outlines while the first page loads (never "Nothing here yet" before Core says so); the empty thread offers Ask Cindro; offline with no page, "Can't load this chat" with Retry; a refused `bots.standing` with Retry (it is asked only when the URL names no session); Try again on a failed turn and on a refused Stop, Save or reply chip (toasts take an action; a refused chip leaves no pending bubble).
  - **The view.** Load earlier is the thread's first row, in flow (not a sticky pill). The anchor is read from the scroll offset and restored to the pixel only on a prepended page, Load earlier going away or a Simple/Detailed switch; a live row while you read further up moves nothing. The thread follows its total size at the bottom. Live rows rise in once; streamed words fade in by chunk. The log is focusable.
  - **The look (B+).** The serif name; the bot's words as plain reading text and yours in the ink bubble with a tail corner; a Simple · Detailed pill (in the header until S08's `⋯` menu takes it); soft chips, in one scrolling row on the phone; a thin terra caret; an italic serif thinking line with a chevron; ruled Stopped marks; 44 px touch areas on coarse pointers; phone padding and room for the floating ask bar. Cards are pure (the thread fetches pictures); a picture keeps its box while it loads; the diff keeps its file name and fills the column. The model chip shows the running model and, when it differs, an amber dot that explains on a tap. On the phone the header keeps the bot's name: the chip shows only a fallback's dot, and Stop only its glyph.
  - **The face is the shared element** `face:<botId>` (`face/SharedFace.tsx`, DESIGN §7.4 #1-#2): the chat header's face, and on Team the pinned face when pinned, else the row's (one copy per page carries it). Under reduced motion it fades in where it lands. `row:<sid>` (#3) is S08's.
  - **Copy** uses F02's CopyButton (`navigator.clipboard`); the Tauri clipboard plugin path is N07's.
  - **Tests.**
    - `tests/e2e/chat.spec.ts` (e2e project, a scripted Core in `tests/e2e/chatCore.ts`) opens a 2,000-message chat at the newest row with only a screenful drawn, keeps the row you read across Load earlier, a Detail switch and live rows, brings the first new message into view on "Caught up", follows a thinking block opened at the bottom, and keeps the phone's last chips clear of the floating ask bar.
    - `tests/e2e/chat.visual.spec.ts`: one Detailed thread with every kind at 412×915 and 1280×800, dark and light, normal and reduced, plus the executive's chat with its Today strip.
    - **TDD exceptions, recorded.** The first green commit (f4f35fa3) carried tests written with the code: the `since_seq` re-watch case and `tests/contract/chat.contract.test.ts`. The fixer proved each fails without its code: both re-watch cases fail with the `seen` argument taken out of `useThreadFeed`'s `watchSessions` (2 failed), and the TauriLink, Rust and conformance cases are red on 82a07012 before b611e61c; the contract cases are red (2 failed) with the chat's method registrations removed (62efcce2). The red 2,000-message assertion that green weakened is back as the e2e case above.
  - **Core gaps (also in FEATURES' Core gaps table).**
    - No brain stamps the served model on `usage` (ApiBrain, the Claude parser and Codex carry token counts or `rate_limit` only), and a compact `session.history` page leaves `usage` rows out. So the chip shows `session.model`, and "Running X instead of Y" waits on Core (thread.test keeps the case for when it lands).
    - Core sends no reason for a fallback.
    - `file.offer` reaches only the device channel.
  - **Not in S04, with owners** (each is in the owner's Features or Tests first):
    - `?intent=hire` → S06 (`bots.propose` card). Approval, question and the other chat cards → S06.
    - The composer, typed sends and images → S05; Stop moves beside Send there and S04's header Stop goes (S05 keeps Ctrl+.). The context meter (`context.budget`, `context.meter`, `context.compacted`) → S05.
    - Stop in the status line, and the TodayStrip expanding to the Home summary (S04 links its needs-you count to Home) → S07.
    - The header's `⋯` menu (Replay, folder for this chat, switch Brain, goals, delete chat, Detail level; the pill moves there), `session.create` (brain, model, profile, folder, a custom agent), `session.wake`, `session.diagnostics`, `session.workspace.get/set`, the bot page's chat-list column, `row:<sid>` (shared element #3) and diff Stage/Revert/Commit/Open PR (`diff.stage/revert/commit/open_pr`, host-only) → S08.
    - `history.expand` (the whole of a capped field) → L04, with Replay.
    - The speaker toggle (speak replies) → L05.
    - `session.opened` (C: focus that chat → A03; N: raise the window without switching chats → N08).
    - The background-reply notification → A03 (Android) and N01 (Linux; N02 on Windows).
    - Opening or saving a non-image attachment, and a native save for offered files → A07 (Android) and N06 (desktop).
    - The native clipboard → N07.
    - SetupProgress → S11.
    - The 16 ms frame budget at 2,000 messages and the cached-open budget in CI → V03.

**S05 Composer**
- Features: A.chat-sessions (send, cancel), P.talk-while-working, P.job-cards-stop (Stop next to Send), A.plan-mode (mode pill), N.coworker-session (mode pill), N.clipboard-image-paste, M.slash-palette-quick-switcher (slash menu), A.skills-commands-review (commands), C.chat-sessions (images, haptics hook).
- Files: `src/screens/chat/{Composer,SlashMenu,AttachmentChips,QueueChip}.tsx`, `src/copy/intents.ts` usage.
- Deps: S04 F06.
- Tests first: Send and Stop side by side (Stop never replaces Send, colour never changes; S04's header Stop goes, its "Stop this reply" name and Ctrl+. come along); the context meter from `context.budget`, `context.meter` and `context.compacted` (S04 hands it over); Queue label while running; the outbox bubble states; image paste/pick → chip and the "can't see images" notice from `models.capabilities`; the `/` menu from `ui.manifest.commands`, skills and agents; intent ghost chips with Tab; Ctrl . stops the turn; no paste-chord bindings; `time_zone` sent.
- Live test: e2e `@live`: send while a turn runs → queued, then delivered after; plan mode `plan.enter` → status restricted; image send accepted.
- DoD: the composer works with the keyboard alone, and IME composition is safe (no send on Enter while composing).
- **Build notes (2026-12-14), from Core's real answers (probed on a live jarvisd):**
  - **Composer** (`Composer.tsx`; hooks in `services/composer.ts`): an e3 well, radius `r3` (18), the field grows to 8 lines. Enter sends and Shift+Enter is a new line. Nothing sends while an IME is composing (`isComposing`, or key 229). The draft is kept per session in localStorage (`cindro.composer.drafts`), so it survives leaving, coming back and a restart (MOTION §4); Up in an empty field brings back your last message. The field is labelled "Message <bot>". The app binds no paste chord: images come from the DOM `paste` event, so the OS paste key works as it always does.
  - **Send** goes through F06's outbox (`link.send`), which already stamps `request_id`, `client_message_id` and `time_zone`. Pending bubbles come from the outbox, not local state: "Sending…", "Waiting to send · will send when cindro-core is back" while offline, and "Didn't send · <why>" with Retry and Delete when Core refused it. A sent bubble stays until Core echoes the user's message (a user row newer than the seq it was sent at; admin `session.send` drops `client_message_id`, so matching is by order and text). A reply chip (S04) uses the same path.
  - **Send, Queue and Stop:** Send is always there. While a turn runs its label is **Queue** and its icon is a clock; the colour never changes. The bubble of a message sent while a turn runs says "Will send after this step". **Stop** sits beside Send only while a turn runs, and never replaces it. The chat's Stop moves here from S04's header. Ctrl+. stops the turn, and so does `/stop`.
  - **Images:** pasted (clipboard image items) or picked (the attach button opens a file input that takes images only). Each is downscaled to 1600 px on its longest side as JPEG q82 (a canvas; a smaller image is kept as it is) and shown as a chip with its name and Remove. Sent as `images:[{mime,b64}]`. At most 4 per message. The "can't see images" hint uses `models.capabilities` (`{models:[{id,provider,vision,tools}]}`): when the running model (S04's model chip) is listed with `vision:false`, the composer says "<Bot>'s brain can't see images" with **Switch**, which opens the `/` menu on Brains. A model it doesn't list gets no hint. Native clipboard reads (when a webview hands over no image) are N07's.
  - **Mode pill** (left of the composer): **Chat · Plan**, plus **Co-worker** on desktop. Plan is per chat: `plan.enter` / `plan.exit`, and the pill shows `plan.status{session_id}` (`{restricted, source}`). When `source` is `parent`, the note says "Plan mode comes from the chat that started this one"; for any other source but `self` (`settings`, `approved`), "Plan mode is on for every chat" with **Open Safety** (the Cindro sheet's Safety tile). Either way the pill shows Plan and Chat is disabled. **Build** is not a per-chat mode in Core (`agent_mode` is one global setting), so the pill doesn't show it. Build is what L04's PlanCard "Approve & build" does, and the global mode is P06's (DESIGN §12). Co-worker calls `session.create{profile:"coworker",target:"agent"}` and opens that session in the bot's space. L01 shows its desktop.
  - **`/` menu** (`SlashMenu.tsx`): opens when `/` is typed into an empty field, or from the Commands button. It is a `combobox` field with a `listbox`, and ↑/↓/Enter/Esc work. The text after `/` filters it. Groups, from cached queries:
    - **Commands:** `ui.manifest.get` `commands[]` of kind `session` (`stop`, `goal`) and `navigate` (to a page this app has), plus custom commands from `command.list`. `new`/`clear` are left out, because each bot has one chat (B3). `y`/`n` are left out because approvals are S06's. Other kinds (`verb`, `help`) are L08's.
    - **Skills** (`skills.list`), **Agents** (`agents.list`), **Bots** (open their chat), and **Brains** (`model.list` → `{brain, models[]}`).
  - **What a pick does:** a command, skill or agent puts `/name ` into the field, and sending runs it:
    - `command.invoke{name,args}` answers `{prompt}`, and the prompt is sent as the message;
    - `skills.invoke{name,args}` answers `{message}`, sent the same way;
    - `agents.dispatch{agent,task,parent_session_id}`;
    - `/goal x` → `session.set_goals`;
    - `/stop` → `session.cancel`.
    A brain pick calls `session.switch_brain{session_id,brain,model}` at once. A bot pick opens its chat. A `/word` that matches nothing is sent as plain text.
  - **Intent ghost chips:** `src/copy/intents.ts` is a fixed local table, never the model. It matches phrases in the field to an app place (for example "open my inbox" → Inbox, "pair my phone"/"set up my phone" → the Cindro sheet's Connected tile). One chip shows above the composer. Tab (with the caret at the end) or a tap opens it and keeps the draft. S11 and S06 add their card intents to the same table.
  - **Haptics hook:** `services/haptics.ts` `haptic("send" | "error")`. It does nothing on web and desktop; A03 wires the native plugin on Android.
  - **Core's queue rules** (daemon `sendToSession`, `queueTalkerUserMessage`), which the app follows: an idle chat starts a turn at once. A talker's standing chat records text sent mid-turn at once and reads it in its next turn. Otherwise (a talker's picture message too) a busy chat holds ONE message until the turn ends: a busy non-talker standing chat refuses a second ("This conversation already has a queued message.") and any other chat keeps only the newest. So the app sends the next message only after the one before is echoed, and holds the rest itself.
  - **Not in S05:** the paste guard (a key pasted into the field becomes a vault card; S11); the mic and dictation (N05, L05); approving from `/y` and `/n` (S06); the StatusLine above the composer (S07).
- **Outcome (2026-12-14):**
  - Built as the build notes say: `Composer.tsx`, `SlashMenu.tsx` and `AttachmentChips.tsx`, with the hooks in `services/composer.ts`. The methods are typed in `protocol/contractA/methods/composer.ts`. BotSpace renders the composer under the thread; the header's Stop is gone.
  - **No `QueueChip.tsx`:** the queued state is the "Will send after this step" note on the pending bubble (`Message.tsx` `PendingBubble`), with the other outbox states.
  - **Reply chips and the composer share one send path** (`useSendMessage`); bubbles come from `useBubbles(sid, rows)`, which reads the outbox and the connection.
  - **Intent chip:** opening a place keeps the draft. Tab opens it only with the caret at the end, so Tab mid-edit still leaves the field. `IntentChip` shows a label's leading ↵ once.
  - **IME:** `slash.ts` `isImeEnter` reads `isComposing`, `key === "Process"`, and keyCode 229 (read by name, since keyCode is deprecated but is the only signal right after composition ends).
  - **Haptics:** `haptic()` calls `navigator.vibrate` where the webview has it (Android), a no-op elsewhere; the A units may swap in the native plugin.
  - **Glossary:** "Co-worker" is an allowed phrase (`glossary.json`, DESIGN §9); "worker" alone still fails. The safety intent's phrase is "stop settings" (the glossary bans "emergency stop").
  - **Cassette:** `app-chat-turn.json` was re-recorded, because the composer's reads (`ui.manifest.get`, `command.list`, `skills.list`, `agents.list`, `model.list`, `models.capabilities`, `plan.status`) are now part of the chat's connect. The recorder now also scrubs bare model aliases (`opus`, `sonnet`, `haiku`, `fable`), which Core's capability list names as ids (test in `cassettes.test.ts`).
  - **Checks:**

    | Check | Result |
    |---|---|
    | lint, typecheck, tokens:check | clean |
    | unit | 118 files, 1631 passed |
    | e2e | 52 passed |
    | visual | 20 passed |
    | live | 11 passed (chat.live 6, incl. queued-after-turn, Plan on Core, image to the brain) |
    | contract (turn suite excluded) | 9 files, 39 passed |

- **Review fixes (2026-12-14):** three reviews (code, UI, plan); every finding is fixed or recorded, red first (712c0cef → f56e3b42, b50b7746 → bd5b71a4, bfa927f3 → this fix).
  - **Bubbles and sending:** one sender (`services/sender.ts`, `bubbles.ts`) follows each message from the outbox to Core's echo: Sending…, Sent ✓ (Hide), Will send after this step, Waiting to send, Didn't send (Retry, Delete, an error haptic). It holds the next message in the app while the one before isn't echoed (Core's queue rules above). A message Core records mid-turn keeps "Will send after this step" until Core starts the turn that reads it (`thread.ts` `heldAfter`); a run of waiting or queued messages says it once, under the last. Core pushes no live event for a user message in a chat that isn't a talker's: the store marks the seq hole and `services/holes.ts` fills it from `session.history`.
  - **Composer:** drafts in localStorage per chat; Up recalls your last message; images by paste, picker or drop, with thumbnails (a fitting PNG/JPEG/WebP/GIF as it is, anything else JPEG q82 on white); "Stopping…" (`useStopping`: the caret freezes, Stop is disabled, one cancel, back to Stop after `stopWait` 10 s); the plan note per source with Open Safety; the model chip and hint follow a brain switch at once; the pill refetches `plan.status` when a turn ends; skills and agents refetch when the menu opens, commands on `ui.manifest.changed`; the brain picker says Now and Sees images / No images, vision first from Switch.
  - **Look and motion (MOTION §2):** one focus ring (the well's); Send and Stop never apart, and in a compact window they are round icons so the toolbar keeps one row; the well has room under it and the thread keeps its end in view as it grows; the field grows from script where `field-sizing` is missing (WebKitGTK); the menu ≤ min(60dvh, 420) with centred rows, group icons, a visible highlight (`pick`) kept in view; the hint is one row; Send has a hover; the pressed mode in light is `modeOn`; the Commands button is an icon; the intent chip shows a Tab keycap; coarse pointers get 44 px targets; the menu rises (card), chips land and leave (tap), Stop pops, Send cross-fades to Queue, a pending bubble rises; under reduced motion all only fade. On compact the floating ask bar is gone from a bot's chat.
  - **Tests added in the green step without a red one** (recorded per review): the draft-after-a-place test and the cassette alias scrub (dba60a24); the IntentChip has its own test now.
  - **Deferred, with owners:** mic and dictation → N05/L05; the paste guard → S11; `/y` `/n` and S06's card intents → S06; the StatusLine → S07; manifest `verb`/`help` in the menu → L08; native clipboard reads → N07; the global plan/build mode → P06; custom agents and other brains' models → P02; the folder for this chat → S08; `replace_task_scope`, `jobs.message` and the Steering pill (with Core C1) → L02; camera/photo picker → A07; native haptics → A03; device-channel tiers for the pill, menu and brain picks → A02; the 2 s / 3 s targets → V03.
  - **Core gaps:** admin `session.send` drops `client_message_id`; Build is not a per-chat mode (`agent_mode` is global); Core keeps one held message per busy chat; no `session.event` for a non-talker chat's user messages; no `plan.changed`, and no events for skills or agents. All in FEATURES' Core gaps table.
  - **Checks after the fixes:**

    | Check | Result |
    |---|---|
    | lint, typecheck, tokens:check | clean |
    | unit (with component) | 123 files, 1699 passed |
    | e2e | 65 passed (composer.spec 13: keyboard only, layout, phone touch, motion) |
    | visual | 36 passed (composer 16, dark and light, compact and expanded) |
    | live | 12 passed (chat.live 7, incl. a chat that isn't a talker's) |
    | contract (the whole project) | 10 files, 44 passed |

**S06 Card registry, approvals and questions**
- Features: A.approvals-actions, P.approval-fingerprint (UI), P.question-cards, N.approvals-and-questions, C.signed-approvals (UI), C.jobs-questions-coding (questions), P.setup-card-kinds (registry), X5 (inline fix).
- Files: `src/cards/{registry.ts,NoticeCard,ApprovalCard,QuestionCard,GhostApprovalCard,GhostQuestionCard}.tsx`, `src/screens/overlays/ApprovalSheet.tsx`.
- Deps: F08 F04.
- Tests first: `?intent=hire` on the executive's chat starts the `bots.propose` card (S03's Hire → S04's chat); registry fallback to NoticeCard; plain-words rendering (no ids or JSON in Simple); scope choices limited to the card's offered scopes; the "If you approve…" preview; Approve → "Waiting for your phone" pill on desktop (`forwarded_to_phone`); recovery PIN (3 tries → locked-until time; `bad_pin`, `locked_out`); `independent_authorization_required` → Set a recovery PIN in place; Deny with note (8000 characters or fewer); stale or answered-elsewhere collapse; `approval.withdrawn`; ghost approval from `action.updated` checking_permissions; ghost question from job `needs_input`; question replay on connect; the first answer wins (`stale`); from S05: `/y` and `/n` in the composer's `/` menu approve or deny the pending card (S05 leaves them out of the Commands group); S06's card intents ("show what needs me") join `src/copy/intents.ts`.
- Live test: e2e `@live`: the mock brain triggers an approval → card → respond with a recovery PIN set via `recovery_pin.set` in the harness → resolved on two clients; a question answered on one client closes on the other.
- DoD: approvals are never optimistic (a test asserts no state change before `approval.resolved`).
- From S03 (review): Team's Hire a bot lands on `/team/exec/s/<sid>?intent=hire`; this unit reads `intent=hire` and starts the `bots.propose` card in that chat (A.bots-team), with a test.
- **Build notes (2026-12-14), from Core's real answers (probed on a live jarvisd with the mock brain):**
  - **What Core sends.** `approval.requested` / `approval.pending` rows are `{approval_id, session_id, kind, approval_kind, question, options, risk, created_at, expires_at, card?, challenge, action_id?}`.
    - `question` is Core's plain sentence ("Let Cindro work on its own: "Tidy" …?").
    - `card` (PolicyEngine) has `why`, `risk`, `rule_ids`, `safer[]`, `detail{kind: diff|command|args, text}`, `what` (the tool), `target`, `choices` and `title`. Its `title` is machine words ("you wants to order activate"), so the card never shows it.
    - `challenge.scopes` is what may be approved (`once`, `task`, `standing`).
    - `session_id` is `""` for asks with no chat (standing orders, security, installs). Those show in the executive's chat, as Core's face does.
  - **What respond answers.** `approval.respond{session_id, approval_id, decision: allow|deny, scope?, note?, recovery_pin?}` answers `{}`. The card changes only on `approval.resolved{approval_id, decision: allow|deny|cancelled, by_device, session_id}`. Refusals:
    - `no_approver`: no phone has approval keys. The message says whether a PIN is set; `recovery_pin.status.set` says it for sure.
    - `forwarded_to_phone`: a phone has keys, and Core re-pushed the card to it.
    - `bad_pin`; `locked_out` on the 3rd wrong PIN (30 min; `recovery_pin.status.locked_until`).
    - `recovery_pin_unavailable`: a phone has keys, so the PIN is only for a lost phone.
    - `bad_request`: a scope that was not offered.
    - `stale`: "approval already resolved: allow by admin".
    - `no_session`: the id is unknown.
  - **Recovery PIN.** `recovery_pin.status` → `{set, locked_until, usable, approval_phones[]}` (`usable` is false once a phone has keys). `recovery_pin.set{pin}` takes 6 to 12 digits. `independent_authorization_required` comes from host security changes (X5), not from `approval.respond`; it gets the same in-place "Set a recovery PIN" fix.
  - **Withdrawn.** Core has no `approval.withdrawn` event. A withdrawal is `approval.resolved{decision:"cancelled", by_device:"policy"}`, and `approval.cancel{approval_id}` gives `cancelled` by `admin`. Core took an 8001-character deny note, so the 8000 limit is the app's own.
  - **Questions.** `question.asked` / `question.list` rows are `{question_id, session_id, question, options (≤ 4), created_at, job_id?, title?}`. `question.answer{question_id, answer}` (1 to 2000 characters) answers `{answered:true}`; a second answer gets `stale`. `question.resolved{question_id, session_id, job_id, reason: answered|replaced|gone|…}` closes it on every client. A talker's own question (no job) takes the answer as the user's next message.
  - **Ghosts.** Core has no `checking_permissions` state. Managed actions (`action.updated`: `{action_id, approval_id, session_id, bot_id, status: awaiting_approval|authorized|queued|executing|completed|failed|denied|canceled|expired|uncertain, label, risk, approval_required, decision_source, …}`) start as `awaiting_approval` or `authorized`.
    - The ghost approval shows for an `awaiting_approval` action whose approval hasn't arrived, and fills in place when it does. If the action moves on with no approval, it collapses into "Allowed by your rules".
    - The ghost question shows for a job in `needs_input` with no question yet (`job.changed`), and fills on `question.asked` with that `job_id`.
  - **The registry** (`cards/registry.ts`) maps a kind (`approval`, `question`, a session `card` event's `card_type`, a setup kind) to a component; anything unknown renders `NoticeCard` ("<Bot> sent something this app can't show yet", Copy details in Detailed). Cards are pure: props in, handlers in, no fetching. S04's `card` rows go through it.
  - **ApprovalCard** (the needs-you edge: terracotta, BRIEF §1, the same as a question's):
    - **Header:** the face, "<Bot> needs your OK" (Core's `question` is a whole sentence, so "wants to" would not read), and Core's `question` in plain words (`every 1440 min` → "every day").
    - **Body:** Why (`card.why`), a risk chip (Low / Medium / High), and "If you approve…". Approving a standing order means "Cindro starts this on its own, each time it's due, until you pause it." (the glossary keeps "schedule" for Routines) Otherwise the line is built from `card.why` and `card.safer[0]` as "A safer way: …".
    - **Technical details** (`what`, `target`, `rule_ids`, `detail.text`): Detailed only, never ids or JSON in Simple.
    - **Scope:** Once · For this task · Always for this, showing only `challenge.scopes`.
    - **Approve** is hold-to-approve (BRIEF §4: 600 ms, a ring fills; Enter/Space hold too), with the footnote "Your phone will ask for your fingerprint" when a phone has keys. **Deny…** reveals "Tell <Bot> what to change" (≤ 8000 characters, with a counter near the limit).
  - **Approve flow** (the state lives in `services/approvals.ts`, keyed by approval id; the card only shows it):
    - `forwarded_to_phone` → the button becomes the "Waiting for your phone" pill and the ApprovalSheet opens. The sheet says "Confirm on your phone · fingerprint", shows the expiry ring, and offers no PIN while `usable` is false.
    - `no_approver` with a PIN set → the sheet opens on **Use recovery PIN**.
    - `no_approver` with no PIN, or `independent_authorization_required` → **Set a recovery PIN** in place (PIN twice, 6 to 12 digits), then Approve again with it.
    - `bad_pin` → "Wrong PIN". `locked_out` → "Locked until 11:12" from `recovery_pin.status`.
    - The PIN field is a `SecureField`: the value lives only in a ref, is sent once, then cleared. It never enters React state, the store or a log.
  - **ApprovalSheet** is a URL layer, `?approval=<id>`, so Back closes it. It is e4: 480 px on desktop, a bottom sheet on compact. Initial focus is Approve, or the PIN field when the sheet opens on it.
  - **Resolve.** The store keeps resolved approvals (`resolved` slice; the last 50) with `{decision, by_device, at, scope?}`. The card collapses into a `ReceiptPill`:
    - "Approved once · 10:42" or "Denied · 10:42" when this app answered (the service remembers the ids it answered);
    - "Answered on another device" for other `admin` or `device:` answers;
    - "Withdrawn · your rules changed" for `cancelled` by `policy`;
    - "Cancelled" for other cancels.
    - On `stale`, the service reads `approval.status{approval_id}` and the store records that answer.
  - **Cards in the thread:** a chat's live approvals and questions, its ghosts and its receipts sit after its rows, in the order this app first saw them. Home's Needs you still lists them; its rows open the chat.
  - **QuestionCard:**
    - the question, up to 4 options as buttons, and a free-text field with Send;
    - a job's question shows "From <bot>'s task: <title>";
    - an answer → `question.answer`, and the card waits for `question.resolved` (nothing is optimistic) → "Answered · <answer>";
    - `stale` → "Answered elsewhere".
    - Replay on connect is F08's (`question.list` on every connect).
  - **`/y` and `/n`** (from S05): approve with the first scope Core offers, or deny, the newest live approval in this chat, through the same flow as the buttons. They are added to the `/` menu's Commands when that chat has one. With nothing waiting, a whole `/y` or `/n` says so and never goes to the bot.
- **Not in S06:**
  - signing with the phone's fingerprint (A02);
  - the LockGate (`auth.pin`; N/A units);
  - OS notifications for new approvals (N04/A05);
  - Inbox › Needs you (S08);
  - Action history (P07);
  - the X5 Toggle3 waiting state on settings rows (S12/P06);
  - `onboarding.card` setup kinds beyond the registry's fallback (S11);
  - the legacy question file bus (`<dataDir>/questions/*.json` answered by `<id>.answer`, `computer-use/computer_use_mcp/ask_bus.py`) in local mode: owner N-local.
- Outcome: built per the build notes.
  - **Store** (`store/ingest.ts`): `approval.resolved` moves an approval into `resolved` (the last 50, with decision, by, at and the question), `question.resolved` into `answered` (the last 50), `action.updated` keeps `actions` for the ghosts, and `approval.status` (after a `stale`) records the answer that won. Nothing changes on `approval.respond`'s `{}`: a test asserts the card is still live until `approval.resolved`.
  - **Methods** (`contractA/methods/approvals.ts`): `approval.respond/status/cancel`, `recovery_pin.status/set`, `question.answer`; the deny note's 8000 and the answer's 2000 limits are the app's own.
  - **Cards** (`src/cards/`): `registry.ts` (`approval`, `question`; anything else is `NoticeCard`), `ApprovalCard` (the needs-you edge, risk chip, Why, "If you approve", a safer way, Technical details in Detailed only, the scope radiogroup only when Core offers more than one, Deny… with a counter from 7500), `QuestionCard` (the same needs-you edge, up to 4 options, a free answer), `GhostCards` (`aria-busy`, fill in place), receipts as `ReceiptPill`s. Copy is `cards` in `copy/strings.ts`.
  - **Flow** (`services/approvals.ts`): the per-approval flow (idle → sending → phone, pin, set_pin or failed) maps Core's refusals as the notes say; the ids this app answered make "Approved once/for this task/always · 10:42" vs "Answered on another device". `chatCards` puts a chat's live cards, ghosts and receipts after its rows (asks with no chat go to the executive's).
  - **ApprovalSheet** (`screens/overlays/ApprovalSheet.tsx`, `?approval=`): the phone body, Use recovery PIN (wrong PIN, locked until), and Set a recovery PIN (twice, 6 to 12 digits, then approves with it). PIN fields are `ui/SecureField` (uncontrolled; the value is read once from the DOM through a private handle, sent, and cleared; never React state, the store or a log).
  - **`/y` and `/n`**: `useYesNo` approves once or denies the newest live approval through the same flow; they show in the `/` menu's Commands only while the chat has one, and a whole `/y` or `/n` sends at once rather than picking from the menu.
  - **Tests:** unit and component (`cards.test.tsx`, `registry.test.ts`, `approvals.flow.test.tsx` on App + FakeCore, store and method tests); contract `tests/contract/approvals.contract.test.ts` (no_approver → PIN set → bad_pin → allow → resolved, then `stale` and `approval.status`; `approval.cancel` → cancelled; a question answered once, then `stale`); live `tests/e2e/approvals.live.spec.ts` (two windows: the mock brain's order_propose → hold Approve → Use recovery PIN → "Approved once · Evening tidy · …" on one and "Answered on another device · Evening tidy" on the other; ask_user answered on one closes as "Answered" on the other).
  - Core announces an approval more than once (a re-push), so a wait on `approval.requested` skips ids it already has.
  - **Review fixes (2026-12-14)**, after the plan, code, tour and UI reviews (BRIEF won where the UI review and BRIEF differed):
    - **Core's real shapes.** `recovery_pin.status.approval_phones` is a list of objects (`device_id`, …). `approval.requested/resolved` carry Core's chat link (`chat_session_id`, `job_id`, `job_title`): a worker's ask and its receipt show in its bot's chat with "From <bot>'s task: <title>", and Home opens that chat; `bots.list` maps session `""` to the executive, so Home opens its chat for asks with no chat. `approval.resolved` keeps `apply_error` and `note`; a `{warning}` success records scope `once` and shows the warning. `approval.status` only resolves final states (`unknown` and `pending` leave the card live). Kinds Core settles without `approval.resolved` (takeover, inject, proxmox-op, brain) leave once `approval.pending` stops listing them. `actions` keeps at most 50 finished ones; the flow store prunes ids the app store forgot.
    - **Never optimistic, honest receipts.** Core taking an answer (`{}`) turns the actions into a "Sent" pill; only `approval.resolved` makes the receipt. What this app answered is recorded before it sends (Core announces before it replies), so it never flickers "another device". Receipts name what was asked and when: "Approved once · <subject> · 10:42", "Approved once · on your phone · …" (sent to the phone from here), "Denied · …", "Denied by STOP · …" (estop), "Approved, but it didn't apply · …" with Core's error and "Ask <bot> to try it again.", "Withdrawn · your rules changed · …", "Cancelled · …". They sit where the card came in time (`afterSeq`), not piled at the end; a transcript `chat_card` of a live approval draws that card in its row's place, an old one reads "<Bot> asked for your OK", an unknown kind is `NoticeCard`. A new card off screen gets a "Needs your OK ↓" pointer.
    - **Refusals all have a fix.** `grant_unavailable` → Approve once; `bad_request` → Approve once; `stale`/`action_changed` → Check again (re-reads `approval.status`, then `approval.pending`); `no_session`/`expired` → the card leaves with "That request is no longer waiting"; `emergency_stopped` and `store_error` → Try again; `independent_authorization_required` (from `recovery_pin.set`) → Pair a phone; `recovery_pin.set` answering `needs_approval` says saving the PIN needs its own OK first; `bad_request` on set (a PIN exists) moves to Use recovery PIN. PINs go as secure calls, and `pin`/`current_pin` are redacted.
    - **The sheet.** It grows from its card on desktop and rises from the bottom (grab handle, full-width actions) on compact, fades under reduced motion, titles in `type.ask`, and shows the expiry ring and minutes beside Close (amber in the last fifth). Focus: Close for the phone, the field for a PIN, back to the field after a wrong PIN (`aria-invalid`) or a failed save. Locked keeps Deny and Close (and says if the ask runs out before the lock ends). PIN fields have visible labels.
    - **Questions.** The question is `type.ask`; long options stack. A talker's question closed by your typing in this chat reads "Answered · <your words>"; one closed with no answer from here reads "Answered" (Core can't say whether it was typed or answered on a card); `stale` says "Answered elsewhere" only once Core says it was answered. Ghost questions skip jobs waiting on their worker's approval (`waiting_for_approval`).
    - **Ghosts** read as loading (dashed, bars, "Checking if this needs your OK…") and stand in for two minutes at most; "Allowed by your rules" needs Core's `decision_source`/`authorization_scope` to say so.
    - **Motion.** A card enters once; ghost → card → receipt fill in place (a yes squishes into its pill, a no slides off); reduced motion fades.
    - **Tour.** A message with no words draws no bubble; Copy shows on hover or focus; one composer focus ring; no floating ask bar over a compact chat; the chat header says "Waiting for your OK" rather than repeating the card.

**S07 Jobs, status line and Now**
- Features: A.jobs-workers (cards), P.job-cards-stop, P.activity-status-line (UI), P.coding-workers (card), A.coding-agents (card), C.jobs-questions-coding (jobs), A.schedules-checkins (Coming up).
- Files: `src/cards/JobCard.tsx`, `src/screens/chat/StatusLine.tsx`, `src/shell/NowPill.tsx` (exists from F09: extend it), `src/shell/NowSheet.tsx` (new; also the side slot as a sheet on medium and compact and its 56 px collapse), `src/ui/ActivityLine.tsx`. The rail itself is S02's `ActivityRail.tsx`.
- Deps: F08 S04.
- Tests first: Stop in the status line (`session.cancel`, as S04's header Stop); the executive chat's TodayStrip expands to the Home summary (Needs you, Happening now, Coming up; S04 built the line and its needs-you link); the ghost JobCard from a `start_job` tool_call shares the layoutId and becomes real on `job.changed`, with "Didn't start" after 20 s; steps in Detailed; Stop on the card (`jobs.cancel`) vs the status line (`session.cancel`); coding variant (tail ≤3, live / laptop offline chip, permission Allow/Deny via `jobs.respond`); the Now pill amber when needs-you; the ActivityLine timer from the shared clock; the 6 s Done hold.
- Live test: e2e `@live`: the mock brain's `start_job` → ghost → real job → cancel → "The task was stopped."
- DoD: the same `selectActivity` output appears in the header, row, rail and pill (one test asserts all four).
- From S03 (review): `agents.result` for a finished subagent (M.subagent-tree: the child's summary where its row was), and, from F09 via S03, the bot page's chat-list column at large widths (DESIGN §3.1, 280 px). Each with a test.

**S08 Bot panel**
- Features: P.bot-panel, A.notes, C.action-history, C.mobile-workspace (Files UI), A.files-workspaces (library), A.memory (per-bot list), C.tasks-queue-schedules (Tasks tab), A.bots-team (holds, suggestions), C.memory-skills-agents-notes (library part).
- Files: `src/screens/panel/{BotPanel,ActivityTab,TasksTab,LibraryTab,FilesBrowser,NotesList,ActionHistory}.tsx`, the bot page's chat-list column (large ≥1440, F09 layout math), the chat header's `⋯` menu (`src/screens/chat/ChatMenu.tsx`).
- Deps: S04 F08.
- Tests first: the chat-list column beside the chat on large windows, its row growing into the chat header (`row:<sid>`, DESIGN §7.4 #3); the chat's `⋯` menu (Replay, folder for this chat with `session.workspace.get/set`, switch Brain `session.switch_brain`, goals `session.set_goals`, delete `session.delete`, diagnostics `session.diagnostics`, Detail level: S04's header pill moves here); New chat with `session.create` (brain, model, profile, folder, a custom agent) and `session.wake`; diff card actions `diff.stage/revert/commit/open_pr` (host-only, hidden for client and phone roles; P05 adds the folder side); tabs and the head; suggestions hide (`bots.suggestion.hide`); the computer thumbnail placeholder state (stream in L01); action history states and cancel; the files browser (workspace and mobile roots; paging `after`; upload limits; sha256 verify); notes CRUD optimistic with rollback; queue a task now or later (`task.queue`); a sheet on compact; from S05: the folder for this chat (`session.workspace.get/set`) in the header `⋯`.
- Live test: e2e `@live`: `notes.put` → `notes.changed` → list updates on a second client; workspace write/read round trip.
- DoD: every Library list has search and an empty state with an action.
- From S03 (review): the 400 ms face peek and the long-press / right-click quick menu on a bot face or row (MOTION §4).

**S09 Inbox**
- Features: P.inbox-capture, A.proactive (Updates), C.routed-notifications (in-app list), P.proactive-chief (chips), A.skills-commands-review (Reviews), M.phone-inbox-messages (UI), A.bots-team (inbox threads).
- Files: `src/screens/inbox/*`.
- Deps: F08 F13 S06.
- Tests first: three segments plus the Captures filter; chips Later / Done / Not important / Always tell me / Mute sender → `proactive.items.act`; review approve/reject; phone message thread with priority badges, reply buttons and the missed-call fallback card; red alert confirm sheet ("This will: …"); empty states.
- Live test: e2e `@live`: `notify.send` → appears in Updates → `notify.ack` sent; `inbox.send` between bots → thread visible.
- DoD: a notification deep link lands on the right row with the pulse (#10).

**S10 Ask (was Lens)**
- Features: P.global-search, M.slash-palette-quick-switcher (Ctrl K), M.manifest-custom-pages (listing).
- Files: `src/shell/AskBar.tsx` (F09 built the bar and the Ask dialog, `?ask=`; S10 fills the dialog: no `Lens.tsx`), `src/services/searchFanout.ts`.
- Deps: F09 F08.
- Tests first: the fan-out over `session.search`, `memory.search`, `skills.list`, `task.list`, `notes.list`, manifest pages and settings rows; the honest coverage line; keyboard navigation; `?` shortcut list.
- Live test: e2e `@live`: seed a chat and a memory → both found.
- DoD: results appear within 150 ms for local sources, with remote groups streaming in.
- From S03 (review): Ctrl 1–5 open the first five pinned bots (DESIGN §3.5; pins are `ui.prefs.pins`, Team's `usePins`).

**S11 Onboarding (Stage mode) and setup cards**
- Features: A.onboarding, P.first-chat-setup, P.setup-card-kinds, P.pick-brain-signin, P.secure-key-cards, P.connector-cards (cards), A.models-signin (sign-in), A.vault-browser-profiles (secure card), A.connectors (cards), N.google-oauth-loopback (UI).
- Files: `src/cards/SetupCard/*` (every kind), `src/screens/chat/SetupProgress.tsx` (the chat's progress dots, DESIGN §6.5; from S04), `src/cards/{BrainPickerCard,DeviceCodeCard,SecureFieldCard,ConnectorCard}.tsx`, `src/ui/SecureField.tsx`, the `/setup` route (F09 made it, bars hidden; S11 replaces `SetupPage` in `routes/pages.tsx`; no `routes/onboarding.tsx`).
- Deps: S06 S04 F02.
- Tests first: the DESIGN.md §10.2 stage table, each row's RPC verified against `daemon/src/ControlServerOnboarding.cpp` (contract cases); Stage mode hides the nav until `onboarding.finish`; the device code card (15:00 ring, Copy and open, exact error, success pill); SecureField (value only in a ref, never in store, logs, outbox or cassettes; zeroed; a spy-logger test plus a Playwright frame and storage scan); scope ticks (read on, write off); skip grants nothing; "You're set" summary with "Do it now" per skipped item; intent "set up my phone" re-presents the pair card; raw `CINDRO_CARD` never rendered; from S05: the paste guard in the composer (a key pasted into the field becomes a vault card through SecureField; never sent, never in the outbox or a draft).
- Live test: e2e `@live`: `onboarding.start` → answer the identity and names cards → `vault.add` through the secure card (verify the key is stored and the transcript has no value) → `onboarding.finish` → nav appears.
- DoD: red-team reviewer signs off on secret handling specifically.

**S12 Settings shell**
- Features: P.settings-grok, A.settings-prefs (shell), X5 (Toggle3 wiring), X8 (host-only hiding), C.config-tools-devices (shell).
- Files: `src/screens/settings/{SectionList,PanelFrame,SettingsSearch}.tsx` (the tiles' panels inside F09's Cindro sheet in `shell/CindroFace.tsx`; no separate SettingsSheet), `src/screens/settings/registry.ts` (row ↔ card map).
- Deps: F09 F02 F08.
- Tests first: the Cindro sheet F09 built (`?sheet=`, from the face, not a gear; four tiles You · Connected · Safety · About per BRIEF §3, not six sections) opens each tile's panel in place, with summaries; search highlights; every panel ends with Ask Cindro instead (pre-fills the executive composer); host-only rows hidden for client and phone roles with one note; a registry test that every Settings row has a card kind and vice versa; Toggle3 needs_approval → applied.
- Live test: e2e `@live`: `settings.set` of a security key on a host with exposed computer control → Waiting for your fingerprint → resolve via the harness → applied.
- DoD: keyboard and focus trap in the sheet. Compact uses a full-screen push.

### M2 Settings and libraries

**P01 Settings › You**
- Features: A.settings-prefs (You), A.modes (define, rules, signals), C.voice-library, N.voice-clone-library, N.desktop-notifications (switch), N.autostart-and-launcher (toggle), N.reduced-motion (override), P.simple-detailed (prefs), P.modes, A.desktop-lock (Lock app setting), C.desktop-unlock-2fa (fingerprint gate setting).
- Files: `src/screens/settings/you/*`.
- Deps: S12, N05 (recording; stub until merged).
- Tests first: theme, detail and motion prefs sync through `ui.prefs.set` and `ui.prefs.changed`; the modes editor; voice library CRUD with preview; notification switch → `settings.set{notifications}`.
- Live test: e2e `@live`: change Detail on client A → client B updates; create and rename a voice clone (when a voice provider is configured; otherwise assert the honest "Set up voice" card).
- DoD: every row has its chat card counterpart.

**P02 Settings › Bots**
- Features: P.bot-studio, P.per-bot-models, A.models-signin (profiles), A.schedules-checkins, M.workflows, A.proactive (Chief of staff), A.jobs-workers (Queue board), A.bots-team (Teammates, custom agents, architecture, stage), C.tasks-queue-schedules, C.team-proactive-modes-connectors, C.models-auth-usage (profiles).
- Files: `src/screens/settings/bots/*`.
- Deps: S12 F03.
- Tests first: Bot Studio live preview of every state; Chat/Work/Phone tabs with "Use default"; `profile.test` result event; Routines (cron or natural language, time zones, enable, run now, webhook URL shown once on host); the Chief of staff panel (rules, quiet hours, VIPs, open loops, standing orders approved with exact text and re-approval on edit); the stage raise needing approval; from S05: start a chat as a custom agent (`session.create{agent}`); other brains' models (`model.list{brain}`) for the `/` menu's Brains group.
- Live test: e2e `@live`: `profile.set` for the Work role → `profile.changed`; create a Routine → Coming up shows it.
- DoD: biometric-tier calls go through TierGate on phone builds (FakeLink test with the phone role).

**P03 Settings › Connections: Accounts and Tool connections**
- Features: A.connectors, A.mcp-plugins, P.connector-cards (settings), N.github-app-connect, C.team-proactive-modes-connectors (connectors).
- Files: `src/screens/settings/connections/{Accounts,Tools}.tsx`.
- Deps: S12 S11, N06 (loopback and pem picker).
- Tests first: per-bot scope grant and ungrant; Google watch status; Tool connection add/test/enable (needs_approval path); Add-on catalog install/enable/remove (`plugins.catalog`); pins approve; gateway under More; legacy connectors under More.
- Live test: e2e `@live`: `mcp.add` of a local stdio test server → `mcp.test` ok; `connector.list` renders.
- DoD: Tool connections are never called "MCP" in Simple (lint).

**P04 Settings › Connections: Devices, Sharing and coding agents**
- Features: A.devices-pairing-lending, C.qr-pairing (desktop side), C.heartbeat-liveness (lend), N.devices-and-pairing, N.lend-settings, N.windows-sharing-provider-setup (UI), N.windows-chrome-connect (UI), N.chrome-extension-guide (UI), N.coding-provider-local (UI), A.coding-agents, P.devices-lending, P.coding-workers (settings).
- Files: `src/screens/settings/connections/devices/*`, `src/screens/overlays/DeviceSheet.tsx`.
- Deps: S12, N04 N07 (stubs until merged).
- Tests first: the pairing QR (sanitized SVG, 5:00 ring, new code); the desktop mirror checklist of the phone setup; lend toggles with "This will:" and widening → needs_approval; revoke with confirmation; coding agent rows and install progress lines; Sharing toggles on Windows (fake engine IPC); Chrome row states.
- Live test: e2e `@live`: mint a phone code → pair a test phone via the harness → the device appears → lend set → revoke → gone.
- DoD: host-only (`extension.pair_start`) is hidden on client roles.

**P05 Settings › Connections: Folders & sync, Remote machines and Proxmox**
- Features: A.files-workspaces (folders, conflicts), N.bot-folder-sync (UI), P.files-sync, A.remote-machines, P.proxmox-fleet.
- Files: `src/screens/settings/connections/{Folders,RemoteMachines,Proxmox}.tsx`.
- Deps: S12, N06.
- Tests first: folder map per bot and device; sync status; conflict inspect/resolve; retention; outpost pair/exec/screenshot/revoke with deferred replies (300 s timeout UI); Proxmox panels; hidden on the phone with an explanation (`channel_not_allowed`).
- Live test: e2e `@live`: `workspace.folder.set` and `workspace.sync_status`; `outpost.list` (empty) renders the Pair action.
- DoD: a deferred reply shows progress, never a frozen button.

**P06 Settings › Permissions**
- Features: A.policy-autonomy, A.security-reviewer, A.security-center (panels), C.security-policy, P.security-permissions, C.emergency-stop (Off switches, domains, Restore points), N.lock-gate-security (Off switches).
- Files: `src/screens/settings/permissions/*`.
- Deps: S12 S06.
- Tests first: Overview first with each problem paired with a fix; mode picker per bot with inheritance; rules in plain language; Standing OKs revoke; Safety reviewer set/test/eval/activate; House rules preview/propose/rollback; Off switches set (no fingerprint) and clear (fingerprint tier); Restore points; Activity record list/verify/export (save dialog); incidents; domains; from S05: the global plan/build mode (`settings.set agent_mode`), also sayable in chat; the composer's pill has no Build (DESIGN §12).
- Live test: e2e `@live`: `policy.mode.set` loosen → needs_approval path; `audit.verify` ok; `killswitch.set` → `killswitch.list`.
- DoD: the glossary holds (House rules, Off switch, Restore point, Activity record, Standing OK, Safety reviewer).

**P07 Settings › Vault and Usage & updates**
- Features: A.vault-browser-profiles, A.models-signin (sign-ins, usage, capacity), A.updates, P.usage-backups, A.settings-prefs (hooks, host-only), N.auto-update (UI), C.models-auth-usage, C.approval-key-enrolment (recovery PIN UI).
- Files: `src/screens/settings/{vault,usage}/*`.
- Deps: S12 S11.
- Tests first: keys list (masked, never values); sign-ins status, logout, limits; passwords via Vaultwarden configure/sync and per-site login style; recovery PIN set/status; browser profiles under More; usage by bot and task, reported vs estimated; capacity; backups; `update.check` and `update.apply` (host only); hooks hidden on clients.
- Live test: e2e `@live`: `recovery_pin.set` → status shows set; `update.check` renders current vs latest.
- DoD: no secret value is ever rendered (a test scans the DOM).

**P08 Memory, Skills and Reviews libraries**
- Features: A.memory, P.memory-ui, A.skills-commands-review, P.skill-studio, C.memory-skills-agents-notes.
- Files: `src/screens/settings/bots/{Memory,Skills}/*`, `src/screens/panel/library/*` (shared lists).
- Deps: S12 S08.
- Tests first: memory search, edit, supersede, revisions, pin, share, life profile, timeline, compactions, export (save dialog; biometric tier on phone); "Memories used" chip in Detailed; skills Markdown edit with diff and history, pin/archive/unarchive, invoke; custom commands.
- Live test: e2e `@live`: `memory.add` → search finds it → edit → revisions shows 2.
- DoD: the default memory view stays clean (Simple hides graph and ids).

**P09 Phone calls settings**
- Features: A.phone-calls (settings), P.phone-calls (setup card), M.call-screening-live (settings), M.sms-agent-device-sms (settings), M.relay-puck-mode (settings), M.call-voice-profiles, C.phone-calls (policy).
- Files: `src/screens/settings/connections/phone/*`, `src/cards/SetupCard/CallsCard.tsx`.
- Deps: S12 F13.
- Tests first: the setup checklist with an embedded key paste box (secure) and Set up calling; Twilio verify and caller IDs; who answers and per-bot line; screening transport; texts and SIM permission state; relay puck under More; voice sample playback and speed; phone policy (biometric tier on phone).
- Live test: e2e `@live`: `phone.calls.settings` get/set round trip; `phone.policy.list`.
- DoD: never "Settings → API keys"; the key paste box is in the card.

### M3 Stage, live and comms

**L01 Stage shell and Computer**
- Features: A.agent-desktops-takeover, N.agent-desktop-mirror, N.bot-desktop-streams, N.personal-desktop-control, C.live-mirror-remote-drive, P.big-views (frame), P.watch-takeover (in-app), N.agent-pointer-stream (in-app cursor), N.coworker-session (watch).
- Files: `src/screens/stage/{Stage,ComputerView,ComputerPeek,AppsDrawer}.tsx`.
- Deps: F12 S08.
- Tests first: thumb → live switch after landing (shared element #5 with no frame gap); input mapping (mouse and touch → `desktop.input`); take the controls / hand back; apps list/launch; the budget under More; lease `widget.viewing desktop-bot:<id>`; `mirror.start` biometric tier on phone; the execution location label.
- Live test: e2e `@live` (self-hosted runner with agent desktops): watch → frames → take over → input → hand back → unwatch.
- DoD: a stream that stops is re-watched automatically after 6 s with a visible "Reconnecting video" state.

**L02 Code and Browser stages**
- Features: P.coding-workers (ST.Code), N.in-app-browser, A.jobs-workers (`jobs.message`).
- Files: `src/screens/stage/{CodeView,BrowserView}.tsx`.
- Deps: L01 S07.
- Tests first: the job tail → xterm shared element; "Tell Claude Code something…" → `jobs.message`; Allow/Deny; session tabs; browser operations each mapped to `desktop.browser`; base64 PNG render; from S05: `replace_task_scope` on `session.send` for a new coding task; the Steering pill once Core ships cut-in (MOTION C1; until then Queue, DESIGN §12).
- Live test: e2e `@live`: a coding job via `coding-workers` smoke conditions (self-hosted) or a mock job stream → message round trip.
- DoD: xterm loads lazily and stays outside the main bundle.

**L03 Live cards, Canvas, App and pop-out**
- Features: A.widgets-canvas, N.widgets-canvas, N.widget-popout, C.live-widgets-home (in-app part), P.bot-apps.
- Files: `src/cards/LiveCard.tsx`, `src/screens/stage/{CanvasView,AppView}.tsx`, `src-tauri/src/desktop/popout.rs`.
- Deps: S04 L01 N08.
- Tests first: `widget.render/remove/clear`; leases at 15 s; `widget_state` patches; pop-out window shares the link (subscription union); app iframe sandbox attributes (no `allow-same-origin`); the postMessage schema; the "hasn't built its app yet" state.
- Live test: e2e `@live`: the mock brain renders a widget → visible → pop out (tauri-driver on Linux) → still live.
- DoD: red team confirms the iframe cannot reach IPC.

**L04 Replay, Todo and Plan cards, plan mode**
- Features: M.session-replay, M.live-todo-plan-card, A.plan-mode (cards).
- Files: `src/screens/stage/ReplayView.tsx`, `src/cards/{TodoCard,PlanCard}.tsx`.
- Deps: S04 S06.
- Tests first: the scrubber over history with per-event `ts` and 0.5–4× speed; `history.expand` shows the whole of a field a compact page capped (S04 hands it over); cards from the same registry; todo state from `todo_*` tool events; present_plan → Approve & build (`plan.approve`) or Request changes (deny note).
- Live test: e2e `@live`: `plan.enter` → mock `present_plan` → approve → `plan.status` unrestricted.
- DoD: Replay of a 1,000-event session scrubs at 60 fps.

**L05 Voice**
- Features: A.voice, C.voice-ptt (UI), N.voice-dictation, N.voice-mode-handsfree, N.speak-replies, P.voice (UI), N.global-hotkey (Summon UI).
- Files: `src/screens/voice/{VoiceOrb,Summon,Captions}.tsx`, the composer mic.
- Deps: S05, N05 (desktop audio), A04 (Android audio).
- Tests first: the chat header's speaker toggle (speak replies; from S04); mic → orb shared element; RMS-driven scale; hands-free pauses while thinking or speaking; FIFO playback order and barge-in; the mic hidden without a device; Summon → Open in Cindro morph; voice never approves (approval cards ignore voice input).
- Live test: e2e `@live`: `voice.stt` with a WAV fixture → transcript in the composer (when a voice provider is configured in the harness; otherwise assert the honest setup card).
- DoD: all audio paths have typed equivalents.

**L06 Calls**
- Features: A.phone-calls (UI), C.phone-calls (UI), P.phone-calls, M.agent-phone-inapp-calls (UI), M.call-screening-live (UI), M.war-room-conference.
- Files: `src/screens/call/{CallScreen,CallPill,ScreeningCard,Conference}.tsx`.
- Deps: F13 S09.
- Tests first: call state labels; push to talk; transcript and live log; incoming accept/reject; screening take over/end; conference roster; the "On a call" ActivityLine rung; Call me with approval and quiet-hours copy.
- Live test: against a local agent-phone server on the self-hosted runner: dial ext 100 ↔ a test agent; screening events via a fake caller.
- DoD: the desktop call pill window shares the link.

**L07 Overlays and STOP**
- Features: A.desktop-lock, C.desktop-unlock-2fa (desktop side), A.security-center (STOP), C.emergency-stop, P.emergency-stop, N.lock-gate-security, N.windows-local-consent (UI), N.takeover-driving-overlay (UI content).
- Files: `src/screens/overlays/{LockGate,DrivingOverlay,ConsentPrompt,StopBanner}.tsx`, `src/shell/StopButton.tsx`.
- Deps: S06 N08.
- Tests first: lock gate states (`auth.request` → waiting; `auth.event` approved → unlock; PIN path; expiry → new challenge); the STOP hold ring (600 ms) and "This will:" effect; the stopped banner with "Resume from your phone"; Esc in the driving overlay → `take_over.cancel` and `session.cancel`; consent Allow/Deny/Remember.
- Live test: e2e `@live`: hold STOP → `emergency.status` engaged → sends fail with `emergency_stop` → resume via the harness (phone role) → normal.
- DoD: STOP is reachable in one action from every screen and in compact More.

**L08 Manifest pages**
- Features: M.manifest-custom-pages, A.connection-status (status segments, `tui.layout.*`).
- Files: `src/screens/manifest/{ManifestPage,TableRenderer}.tsx`.
- Deps: S10 S12.
- Tests first: `ui.manifest.get` page rendering (table, markdown, list, log); invoking only declared verbs (an undeclared verb is refused); refetch on `ui.manifest.changed` and `tui.layout.changed`; custom page add/edit/reorder/remove; from S05: manifest commands of kind `verb` and `help` in the composer's `/` menu (S05 shows only `session` and `navigate`).
- Live test: e2e `@live`: `tui.layout.add` → page appears → remove.
- DoD: unknown page kinds render a NoticeCard with an action.
- From S03 (review): the Detailed-only "Pages" list of manifest pages on Team (M.manifest-custom-pages).

### M4 Desktop natives (Rust)

**N01 Linux shell integration**
- Features: N.window-modes-linux, N.single-instance-linux (full), N.desktop-notifications (Linux), N.reduced-motion (Linux), N.autostart-and-launcher (Linux), N.global-hotkey (Sway/KDE compatibility), N.scheduled-reminders (Linux).
- Files: `src-tauri/src/desktop/{layer_shell.rs,window_modes.rs,notify.rs,reduced_motion.rs,autostart.rs}`.
- Tests first: a notification when a chat reply lands while the window is hidden (A.chat-sessions native; from S04); the window-mode state machine (toggle table); reduced-motion parsers (kdeglobals, gsettings output); notify-send argv construction (no shell); XDG autostart file content; reminders: a `notify.event` reminder passes F08's `ReminderDedupe` (128 ids per server fingerprint, persisted), shows one notification, then sends `notify.ack{id}`, and a repeated id shows nothing.
- Live test: on a wlroots compositor (Sway headless in CI), the Dock creates a layer surface with exclusive zone 540 (checked via `swaymsg -t get_tree`); `--toggle` cycles hidden → docked → hidden; a notification is delivered to a test notification daemon.
- DoD: X11 or non-wlroots falls back to a normal right-edge window, with a test for the fallback.
- From S03 (review): the Dock's pinned faces row at `facePinDock` (44 px); check that a window hidden to the tray reports `document.visibilityState = hidden`, so Team's 5 s `agents.running` poll pauses.

**N02 Windows shell integration**
- Features: N.window-modes-windows, N.single-instance-windows (full), N.global-hotkey (Windows), N.tray-icon, N.desktop-notifications (Windows), N.reduced-motion (Windows), N.autostart-and-launcher (Windows), N.scheduled-reminders (balloons).
- Files: `src-tauri/src/desktop/{hotkey.rs,tray.rs,notify.rs (win),window_modes.rs (win),autostart.rs (win)}`.
- Tests first: a notification when a chat reply lands while the window is hidden (A.chat-sessions native; from S04); combo parsing and validation (a bare key is refused); the placement persistence debounce; pipe command table; AUMID set at start; tray click mapping; reminders: a `notify.event` reminder passes F08's `ReminderDedupe`, shows one balloon, then sends `notify.ack{id}`, and a repeated id shows nothing.
- Live test: Windows runner: Win+Space opens Summon (or the fallback when taken); a second launch presents; the toast shows under "Cindro"; the tray tooltip equals `selectActivity`.
- DoD: `jarvis-launch.vbs` works unchanged (`--present-if-running` exits 1 when not running).
- From S03 (review): "Dock to edge" shows the pinned faces at `facePinDock` (44 px); the React layout tells the Dock apart from Android compact. Check the hidden-window visibility state as in N01 (WebView2).

**N03 Remote Core client natives**
- Features: N.remote-core-pairing, N.tailnet-discovery, N.remote-presence-heartbeat, N.local-judge-runner, C.remote-desktop-client-role (native).
- Files: `src-tauri/src/desktop/{tailscale.rs,presence.rs,judge.rs}`, `config.rs` (remote_server.json).
- Deps: F05.
- Tests first: tailscale JSON parsing (online, offline, signed out, missing binary); TCP probe timeout; presence caps (fingerprint only, no raw credentials); judge spawn (argv validation, empty cwd, env scrub, timeout kill) with a fake `claude`.
- Live test: pair a desktop client to jarvisd (harness) → `judge.request` from Core → the fake `claude` answers → `judge.result` accepted; heartbeat caps visible in `devices.overview`.
- DoD: forget server returns to local; `remote_server.json` is 0600.

**N04 Windows engine IPC and Sharing**
- Features: N.windows-sharing-provider-setup, N.windows-local-consent, N.windows-chrome-connect, N.install-mode-switch, N.lend-settings (INI), C.device-provider.
- Files: `src-tauri/src/desktop/windows_engine/*`.
- Tests first: the request allow-list (unknown keys rejected); the two-phase ack; the 45 s timeout; atomic write/rename of `app-alive.json` and replies; consent request parsing (expiry, 32-hex id); INI parsing; status.json freshness.
- Live test: Windows runner with the engine: Sharing on → `mcp.provider.self.status` shows enrolled; the consent request round trip via a test engine.
- DoD: no window flashes (CREATE_NO_WINDOW verified).

**N05 Audio: mic and playback**
- Features: N.voice-dictation (native), N.voice-mode-handsfree (native), N.speak-replies (native), N.voice-clone-library (recording).
- Files: `src-tauri/src/desktop/{mic.rs,audio_out.rs}`.
- Tests first: WAV header; resampling to 16 kHz mono s16; the RMS meter; the VAD end-of-utterance at 0.5 s on synthetic signals; FIFO queue and barge-in; device enumeration.
- Live test: `pw-record` path on Linux CI (PipeWire null sink) and WASAPI on Windows → WAV → `voice.stt` (when configured).
- DoD: the mic button hides when no input device exists.

**N06 Files: folder sync, OAuth loopback, pickers**
- Features: N.bot-folder-sync, N.google-oauth-loopback, N.github-app-connect (picker), P.files-sync, A.files-workspaces (native).
- Files: `src-tauri/src/desktop/{folder_sync/*,oauth_loopback.rs}`.
- Tests first: save an offered file (`file.get`, S04's FileOfferCard) and open or save a non-image attachment through the native dialog; the three-way merge truth table (create/edit/delete on each side, conflicts → `(laptop)` copy, the first sync never deletes, skip rules); path traversal rejection; the OAuth listener (state check, 5-minute expiry, single use); the pem size cap.
- Live test: `scripts/folder_sync_smoke.py`-style against jarvisd: two-way sync of a temp folder with a conflict; `--sync-once`.
- DoD: the red team signs off on path handling.
- From S03 (review): dropping files on a bot face (Team faces row, Dock) hands them to that bot's chat (MOTION §4).

**N07 Helpers: coding provider, stats, clipboard, browser launch**
- Features: N.coding-provider-local, N.system-stats, N.clipboard-image-paste (native), N.clipboard-copy, N.chrome-extension-guide (native).
- Files: `src-tauri/src/desktop/{coding_provider.rs,stats.rs,clipboard.rs,browser_launch.rs}`.
- Tests first: CopyButton writes through the native clipboard (`clipboard.rs`; S04 uses `navigator.clipboard`, which WebKitGTK can refuse), the browser clipboard as the fallback; coding-provider argv allow-list and line streaming; `/proc` parsers; nvidia-smi CSV; clipboard JPEG q82 at 1600 px; browser discovery order.
- Live test: `cindro-coding-provider status --json` on the dev host → rows render; clipboard paste → send.
- DoD: PYTHONPATH is removed for spawned Python tools (repo gotcha).

**N08 Multi-window: Summon, pop-outs, overlays, agent pointer**
- Features: N.takeover-driving-overlay (windows), N.agent-pointer-stream, N.driving-demo, N.widget-popout (window), N.global-hotkey (Summon window).
- Files: `src-tauri/src/desktop/{overlay.rs,popout.rs,summon.rs,pointer.rs}`, `capabilities/{popout,summon,overlay}.json`.
- Tests first: `session.opened` raises the window without switching chats (N.chat-sessions; from S04); per-monitor geometry mapping (global pixels → overlay); click-through flags; least-privilege capabilities; the subscription union on window close; the `agent_pointer.jsonl` tailer (local only); `--driving-demo` loop.
- Live test: `--driving-demo` screenshot on Linux (Sway headless) and Windows; a real-screen take-over via `take_over.request` → overlay up → Esc → down.
- DoD: the overlay never takes pointer input (an automated click passes through).

**N09 Packaging, updater and launch flags**
- Features: N.auto-update, N.autostart-and-launcher (installers), N.launch-flags-and-diagnostics, A.updates (restart path).
- Files: `src-tauri/tauri.conf.json` (bundles), `packaging/install.sh` (app build and install), `windows/installer/jarvis.iss` (ship the app exe; WebView2 bootstrapper), updater config for the standalone AppImage.
- Tests first: the installer idempotency script (`scripts/installer_idempotency.sh` extended); `--selftest` / `--shot` / `--log-ui` behaviour tests; update manifest signature verification.
- Runtime dependency (F05): the Linux app links `libdbus-1` (the `keyring` crate's Secret Service backend), so the `.deb` depends on `libdbus-1-3` and the AppImage relies on the host's; a Secret Service (GNOME Keyring or KWallet) must be running for the device identity.
- Live test: `packaging/install.sh` on a clean user → `cindro-sidebar` launches and connects; a Windows installer silent install → the launcher starts Core and the app; `--shot` PNG produced offscreen.
- DoD: the existing systemd units, Sway drop-in and KDE applet work unchanged.

### M5 Android natives (Kotlin plugins)

**A01 Pairing and identity**
- Features: C.qr-pairing (native), C.reconnect-auth (native signer), P.phone-pair-setup (scan step).
- Files: `plugins/tauri-plugin-cindro-identity/*`, `plugins/tauri-plugin-cindro-pair/*`, `src/screens/connect/PairScanner.tsx`.
- Deps: F05.
- Tests first: instrumented sign/verify vectors; seed persistence and wipe; `jarvis://pair` parsing; cleartext network config scoped.
- Live test: emulator pairs with jarvisd at `10.0.2.2:8796` using a harness-minted code, then reconnects with a challenge.
- DoD: the seed is never exported to JS.

**A02 Fingerprint approvals and TierGate**
- Features: C.signed-approvals, C.approval-key-enrolment, C.lockscreen-approval (activity), C.capability-tiers (native), P.approval-fingerprint (phone).
- Files: `plugins/tauri-plugin-cindro-approvals/*`.
- Deps: A01 S06.
- Tests first: JCS vectors identical to `core/src/ApprovalProof.cpp` expectations; key properties (StrongBox when available, invalidated on enrollment); enrolment signature format per slot; KeyPermanentlyInvalidated → re-enrol prompt; deny without biometric; from S05: on the device channel `session.switch_brain` and `agents.dispatch` are biometric-tier and `plan.*`, `ui.manifest.get` and `command.*` are not in the read tier; gate or hide the mode pill, `/` menu picks and brain picks per `device.capabilities` (FakeLink test with the phone role).
- Live test: emulator with an enrolled fingerprint: `device.approval_key.register` accepted within 15 minutes of pairing → a mock-brain approval → `approval.respond{proof}` accepted by jarvisd (not `bad_proof`).
- DoD: the red team signs off. The proof is never built in JS.

**A03 Connection service, notifications, FCM, deep links**
- Features: C.bg-connection-service, C.fcm-push, C.routed-notifications, C.lockscreen-approval (notification), C.deep-links, C.emergency-stop (Stop all), P.notifications.
- Files: `plugins/tauri-plugin-cindro-{service,push}/*`.
- Deps: A01.
- Tests first: `session.opened` focuses that chat (C.chat-sessions; from S04); a notification when a reply lands while the app is in the background; channel set; routing by `kind`; seen-set dedupe across live, FCM and replay; Later / Not important receivers; Stop all → `estop.trigger`; deep-link extras and referrer check; the ongoing notification text from `selectActivity`; from S05: the haptics plugin behind `services/haptics.ts` `haptic("send" | "error")` (a light tick on send, an error buzz on Didn't send; the chat's Stop has none, DESIGN §8.4); until then `navigator.vibrate`.
- Live test: emulator: background the app → jarvisd `notify.send` → notification posted → tap → the right chat. An approval while locked → full-screen heads-up → Deny from the shade.
- DoD: works with the FCM backend absent (logging stub), through the foreground service.

**A04 Voice, wake word and assistant**
- Features: C.voice-ptt (native), C.wake-word, P.voice (assistant role, QS tile).
- Files: `plugins/tauri-plugin-cindro-voice/*`.
- Tests first: WAV framing; FIFO playback; the wake service notification and Stop; assistant role request flow; QS tile intent.
- Live test: emulator mic injection → `voice.stt` (when configured) → transcript; "Hey Cindro" with the recognizer stubbed → opens push to talk.
- DoD: the microphone foreground service type is declared and visible.

**A05 Home widgets**
- Features: C.live-widgets-home, C.launcher-preview-widget, C.bot-face-widget.
- Files: `plugins/tauri-plugin-cindro-widgets/*`.
- Deps: F03 L03.
- Tests first: the bitmap renderer against goldens; size tiers; bindings survive process death; previews wiped on a terminal close; the bot face widget offline state.
- Live test: emulator: pin a live card → updated by `widget.render` within the 60 s cap while unlocked.
- DoD: refresh only while interactive (battery policy test).

**A06 Agent phone, calls, SMS, relay**
- Features: C.phone-calls (native), M.agent-phone-inapp-calls (native), M.call-screening-live (native), M.sms-agent-device-sms, M.relay-puck-mode.
- Files: `plugins/tauri-plugin-cindro-phone/*` (vendored non-UI agent-phone code).
- Deps: F13.
- Tests first: frame codec; state machine; half-duplex gate; VAD; `send_sms` permission-denied path; the screening flow against a fake server; the boot receiver.
- Live test: emulator against a local agent-phone server: incoming call → full-screen activity → accept → push-to-talk round trip.
- DoD: battery exemption and foreground service types are declared; the permission prompts flow through `<PhoneSetup>`.

**A07 Files, sharing and captures**
- Features: C.file-offers (native), C.mobile-workspace (native), P.inbox-capture (share target).
- Files: `plugins/tauri-plugin-cindro-files/*`.
- Tests first: Save and Share on S04's FileOfferCard, and open a non-image attachment; name sanitization; 12 MiB inline vs `file.get`; SAF upload limits (11 MiB); sha256 verify; share intent parsing (text, URL, image, PDF); from S05: the camera or photo picker behind the composer's image button (C.chat-sessions native), same 1600 px / JPEG q82 rule as `services/images.ts`.
- Live test: emulator: `file.push{name,b64}` from the harness → offer → open; share a URL into Cindro → appears in Captures → sent to the chosen bot.
- DoD: FileProvider paths are scoped to cache/downloads only.
- From S03 (review): dropping or sharing files onto a bot face on Android, as N06 does on the desktop.

**A08 Phone setup, phone tools, unlock and identity banner**
- Features: P.phone-pair-setup (stepper), P.phone-tools, C.desktop-unlock-2fa, C.heartbeat-liveness (caps), C.reconnect-auth (banner), C.config-tools-devices (unpair self), A.desktop-lock (phone side).
- Files: `src/screens/connect/PhoneSetup.tsx`, `src/screens/settings/connections/devices/ThisPhone.tsx`, `src/screens/overlays/UnlockSheet.tsx`, battery and network caps in `plugins/tauri-plugin-cindro-service`.
- Deps: A01 A02 A03.
- Tests first: the stepper (resumable, Later on each step, finishing answers the desktop pair stage); the 7 lend rows starting at ask; `auth.challenge` → notification → UnlockSheet → `auth.approve` with biometric; the identity-changed soft banner; unpair self only.
- Live test: emulator + desktop app (tauri-driver) + jarvisd: desktop `auth.request` → phone approves → desktop unlocks.
- DoD: every step has Later, and Later is recorded in "Finish setting up".

### M6 Parity and hardening

**V01 Parity audit**
- Features: all 178 items.
- Work: an independent auditor (not an author of the units) walks FEATURES.md item by item on Windows, Linux and Android builds against a live Core, ticking a box only with evidence (test names plus a live log or screen capture). Untickable items become fix units (`V01-xx`).
- DoD: 178/178 ticked or explicitly waived by the user in writing. Core gaps are closed or the user has accepted their interim behaviour.

**V02 Live acceptance suite**
- Work: `scripts/acceptance/app_*` nightly. It runs every DESIGN.md §10 flow end-to-end on real installs (Linux desktop, Windows desktop, Android emulator) against one Core, and adds the job to `acceptance-nightly.yml`. It also re-records the app's own cassettes (`app-*.json`, `bun run cassettes:record-app`) and fails on drift, which `cassettes:drift` does not cover.
- DoD: 5 consecutive green nights.

**V03 Performance, accessibility and visual baselines**
- Work: enforce the ARCHITECTURE.md §6.5 budgets in CI. Thread scroll at 2,000 messages (handed over by S04): `tests/e2e/chat.perf.spec.ts` against a 2,000-message scripted Core (S04's `tests/e2e/chatCore.ts`) or a recorded `app-chat-2000.json` cassette, scrolled top to bottom with a Playwright trace, no frame over 16 ms on the Linux reference runner; and the cached chat-open ≤ 100 ms budget in CI (S04 measures it only in `@live`); full axe pass; keyboard-only walkthrough; screen reader passes (Orca on Linux, Narrator on Windows, TalkBack on Android); visual baselines locked; from S05: assert P.talk-while-working's targets (activity line within 2 s, "On it" within 3 s) in `@live`.
- DoD: zero serious a11y violations, budgets met on the reference hardware.

**V04 Beta and migration**
- Work: ship to the user's machines alongside the old UI (a separate binary name for beta only: `cindro-app-beta`); dogfood checklist; migrate pins, prefs and window placement (`ui.prefs` is server-side; local placement keys are read once); release notes.
- DoD: the user signs off on the new app as the default.

### M7 Removal (gated on §5)

**R01 Linux desktop QML removal**
- Work: delete `desktop/qml/**`, the QML JS and QML-only C++ (`desktop/src/Bridge*`, `FrameProvider`, `WindowController` and others no longer used). The new app takes over the `cindro-sidebar` name. Update `CMakeLists.txt`, `packaging/install.sh`, `build-appimage.sh` and the KDE applet if paths change.
- DoD: `cmake` builds Core without the desktop target; `ctest` is green; live smoke passes on the new app.

**R02 Windows shell UI removal**
- Work: delete the Qt UI parts of `windows/shell` and replace them in `jarvis.iss` with the Tauri app. Keep the engine, launcher scripts and installer logic (`windows/` rules from AGENTS.md: changes there never touch `core/`, `daemon/`, `desktop/` or `computer-use/` beyond what R01 does).
- DoD: the Windows build workflow produces the installer with the new app; silent install and update work.

**R03 Android Compose UI removal**
- Work: replace `android/` with the Tauri Android project, or retire `android/` after the plugins hold every native piece. Delete `com/cindro/app/ui/**` and Compose dependencies. Keep the version code continuity, so the upgrade installs over the old app with the same applicationId and signing key.
- DoD: the upgrade from the last Compose build keeps the pairing (identity migration test) and approval keys (or a guided re-enrolment).

**R04 Docs, CI and cleanup**
- Work: update `AGENTS.md`, `CLAUDE.md`, `README.md` and `docs/ARCHITECTURE.md` for the new app; remove the QML/Compose CI jobs; make the app jobs required checks; move `app/docs` decisions into `AGENTS.md` "New subsystems". The web dashboard, TUI and iPhone app are untouched (out of scope; the iPhone app stays frozen).
- DoD: CI is green on `main` after the user merges, with no references to the removed UIs.

---

## 5. Parity gate and removal gate

- **Parity gate (end of M6):** V01 shows 178/178 FEATURES.md items with evidence; V02 has 5 green nights; V03 budgets and a11y are met; and the user signs off on V04.
- **Removal gate (M7):** the parity gate has passed, a rollback plan exists (the last QML/Compose release stays downloadable), and every R unit passes the four-reviewer gate plus a live install test on each platform.

---

## 6. Risks and spikes

| Risk | Mitigation (owner unit) |
|---|---|
| Layer-shell with Tauri's GTK window (the role must be set before the first map) | Spike in N01 in week 1; fallback to a normal right-edge window |
| WebKitGTK performance (blur, Motion layout) | Glass probe (DESIGN.md §4.4); Linux budget CI (V03); Motion `layout` used only on shared elements |
| Android WebView paused in the background | The Rust link plus the foreground service own the socket (ARCHITECTURE.md §3) |
| A deterministic brain for live tests | F07 verifies ApiBrain base URL; the fallback is a test-only Core brain PR |
| Approval proof format drift | JCS vectors shared with Core tests (A02); cassette drift job |
| Core gaps (`bot.activity`, `search.*`, `phone.capabilities`) | Honest interim behaviour in the app; Core PRs tracked in FEATURES.md |
| Upgrading Android users from the Compose app | R03 identity migration test; same applicationId and signing |
| Windows hotkey Win+Space reserved by the OS or IME | N02 fallback to Ctrl+Alt+J with an in-app notice |
