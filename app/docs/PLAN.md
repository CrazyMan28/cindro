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
  - **The needs-you glow**: the same canvas layer, not F03. It is first needed by the units that show a waiting bot (S03 faces row, S07 Now). Whichever comes first builds it once; the rest reuse it.
  - **Bots are born** (faces form one by one with a burst, then fly into the Team rail): the setup chat's first run (SETUP-CHAT §5 step 9, its §8 step 3), on top of S11's onboarding.
  - F03 gives these units `FaceHandle.play(trick)` and `FaceHandle.blink()`, plus `data-bot-id` on the svg for shared-element moves.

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
  - `clock.ts`: one rAF loop (a generation counter keeps it one across a resubscribe inside a tick; a subscriber removed mid-tick is not called) or a 1 s interval when hidden. `reminders.ts` (`ReminderDedupe`, 128 notify ids per fingerprint). `view.ts`: Simple/Detailed (always: approvals, errors, blockers `question`/`needs_input`, the user's `decision` cards; Detailed only: tool, step, `policy` decisions, routing, timing, usage, evidence and aside text), per-screen override, anchor keep. `query/{keys,client,invalidation}.ts`: no polling, no focus refetch, `staleTime: Infinity`; full invalidate on a reconnect, not on the first connect, seeded from `link.state` so a link already connected counts; `job.changed` invalidates no query (the jobs slice carries the row). Lint rule `cindro/no-link-in-components` (components: `src/{ui,shell,routes,screens,components}/` and any `src/**/*.tsx`, tests excluded; type-only imports allowed).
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
  - **Not in F09, with owners:** the Ask dialog's search, send and the `?` shortcut list (S10, in `shell/AskBar.tsx`); the Cindro sheet's tile contents (S12 and the P units); Connect, Repair and Pair again flows behind `/connect` (S01; F09's page only retries and leads back); "From N min ago" on offline views and Home's real sections, Coming up and the activity rail (S02, `shell/ActivityRail.tsx`); the side slot as a sheet on medium and compact, its 56 px collapse and the Now sheet (S07, `shell/NowSheet.tsx`); the bot page's chat-list column content (S03/S04); acting on `?unlock=` (A08, A03) and `?voice=1` (A04, N05); `?preview=` (A05, the launcher preview widget); native deep-link delivery and its unspoofable origin (N/A units).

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

### M1 Core screens

**S01 Wake, Connect and the top bar's status**
- Features: P.boot-sequence, A.connection-status (UI), N.remote-core-pairing (UI), N.tailnet-discovery (UI), N.install-mode-switch (UI), N.lend-settings (first-run step), P.devices-lending (connect), A.modes (chip), N.remote-presence-heartbeat (label).
- Files: `src/screens/wake/*`, `src/screens/connect/*` (replaces F09's `/connect` frame in `routes/pages.tsx`: Connect, Repair and Pair again land here), `src/shell/TopBar.tsx` (F09 built it; S01 adds device dots, latency and the mode chip popover beside the ConnectionPill; there is no TitleBar). Clears the saved Query cache on a re-pair to another Core (F09 Outcome).
- Deps: F03 F04 F05 F09.
- Tests first: the Wake timeline uses real `status.get{boot:true}` lines (FakeLink), any key skips, reduced motion becomes a fade; the Connect state machine (local silent, Windows tiles, find server list states, code entry, lend step pre-filled from the INI fake); the identity-changed block; mode chip countdown text.
- Live test: e2e `@live` connect to a local jarvisd (silent path). Pair as a client against jarvisd's device port with a minted code (harness) → title shows latency.
- DoD: every Connect error has an action (Open Tailscale, Retry, Pair again).
- Build notes (written before the build):
  - **Wake** (`screens/wake/`): `timeline.ts` is pure. `wakeBeats(reduced)` gives the beats with start times from new `wake*` motion tokens (dot, two breaths, swell into the face, eyes open, blink + particle burst + glow settle, the name, the boot lines, the glide), ending in 2–4 s; reduced motion is one 300 ms `wakeFade`. `bootLines(boot)` makes plain lines only from what `status.get{boot:true}` returned ("3 bots awake", "2 devices online", "1 thing needs you"), skipping zeros and missing fields, so nothing is invented; a late or failed call shows no lines. `particles.ts` is a pure step function for the one canvas layer (MOTION §2: one rAF loop that stops when nothing plays). `Wake.tsx` draws the point of light, then `<Face>` in the executive's body and colour from the boot reply (Cindro's default otherwise), the particles canvas, the name and the lines; any key, click or tap skips to the end; `onDone` fires once. `WakeGate` (shell) shows it once per app start before the frame, unless `ui.prefs.boot` is false or the window was opened by a deep link; with no link it goes straight to Connect.
  - **Connect** (`screens/connect/`): `machine.ts` is a pure reducer over `{phase, …}`: `probing` (local Core, silent: success goes straight in with no screen) → `choose` (Windows tiles "On this PC" / "Another computer"; Linux shows the same choice only when no local Core answers) → `finding` → `found{servers}` / `none` / `tailscale_missing` / `tailscale_signed_out` → `code{host}` → `pairing` → `lend` (pre-filled from the INI) → `done`; `identity_changed` blocks on an fp mismatch and only "Pair again" or "Use this PC" leave it. Every error phase carries at least one action (a test walks them all). The native side is one interface, `native/connect.ts` `ConnectNative` (probeLocal, discover, pair, lendDefaults, setLend, openTailscale, platform). The Tauri impl uses `device_pair`; discovery, the lend INI and install mode are N03/N04 commands that answer `unsupported` until then, and the machine turns `unsupported` into "Type the address" (no dead end). `Connect.tsx` replaces F09's `/connect` frame.
  - **Top bar** (`shell/`): `DeviceDots` from `devices.overview` + `devices.changed` (a dot per device, online/offline, labelled); `LatencyLabel` from a `ping` every 10 s on the shared clock ("cindro-core · 23 ms" on a client link, just "23 ms" locally, hidden when offline); `ModeChip` from `mode.get_active` + `mode.changed`, hidden in `normal`, text from pure `modeChipText(mode, now)` ("Focus · 42 min left", "Driving", "Focus · until 5:30 PM"), its popover offers "End now" (`mode.clear_override`). New typed methods: `ui.prefs.get`, `devices.overview`, `mode.get_active`, `mode.clear_override`.

**S02 Home**
- Features: P.home-dashboard, A.settings-prefs (`home.summary`), A.proactive (briefing card), N.system-stats (Detailed tile).
- Files: `src/screens/home/*` (replaces F09's `HomePage` frame, keeping its `Ready` gate: no sections before seeding), `src/shell/ActivityRail.tsx` (Now / Coming up / Devices; new, it fills F09's side placeholder in `Shell.tsx`).
- Deps: F08 F09 F03.
- Tests first: section order and the stagger token; Needs you items from the approvals and questions slices; Coming up countdowns from `schedule.list`, `checkin.list` and the briefing; "From N min ago" when offline; "Finish setting up · N left" from the onboarding slice; empty states with actions.
- Live test: e2e `@live`: create a schedule via RPC → Coming up shows it with a countdown; raise an approval (mock brain) → Needs you shows it.
- DoD: Home renders with no sample data when Core is down (a test asserts the no-fixture code path).
- Build notes (written before the build):
  - **Data**: new typed methods `schedule.list` → `{schedules}`, `checkin.list` → `{checkins}`, `briefing.list` → `{briefings}` (each row `{id, name, kind, bot_id, enabled, next_run (epoch ms, 0 = none), next_run_display}`; Core's built-in briefing/recap/prep rows come back from both lists, so rows merge by `id`), and `onboarding.get` → `{done, objectives{name: open|done|skipped}}`. Query keys sit under the `proactive` root (`["proactive","schedules"|"checkins"|"briefings"]`), so `proactive.changed` refetches them and they are saved for offline; `onboarding.changed` refetches `onboarding`.
  - **Model** (`screens/home/model.ts`, pure): `HOME_SECTIONS` = Needs you, Happening now, Coming up, each entering at `stagger(i)`; `needsYouItems(approvals, questions, now)` (live approvals and open questions, oldest first, each with its bot's session); `happeningItems(jobs)` (queued, running and needs-input jobs, newest start first); `comingUp(rows, now)` (enabled rows with a future `next_run`, merged by id, soonest first, at most 5) with `countdown(at, now)` ("in 12 min", "in 3 h", then the weekday and time); `setupLeft(onboarding)` (objectives still open; null once done).
  - **Home** (`screens/home/Home.tsx`) replaces F09's `HomePage` and keeps the `Ready` gate. Needs you lists each item (text, Open → its chat or the Inbox) plus "N things need you · Open Inbox"; Happening now lists the live work cards (title, status, since) or offers "Give Cindro a task"; Coming up lists the countdowns; a "Finish setting up · N left" row opens /setup. Offline, the alert stays (X9) and the last known Coming up shows under it with "From N min ago" (the saved query's age), since routines are times, not claims about now.
  - **ActivityRail** (`shell/ActivityRail.tsx`) fills the side column: Now (running work), Coming up (next 3) and Devices (the S01 dots, named), each with its empty line.
  - Live: e2e `@live` creates a schedule over RPC and sees it in Coming up with a countdown; the mock brain's `order_propose` raises a real approval and Needs you lists it.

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
    - `agents.running` → `{agents:[{id, title, agent, parent_session_id, running, state, created}]}`: live subagents only.
    - `agents.dispatch{parent_session_id, task, system_prompt}` → `{session_id, parent_session_id}`.
    - `ui.prefs.get` / `ui.prefs.set{pins}` → the whole prefs object with `rev`, and `pins: string[]`. `ui.prefs.changed` fires to every client.
    - `bots.panel{id}` and `session.history{session_id}` are what prefetch warms.
    - Query keys: `["bots"]` (exists), `["agents"]` (new), `["prefs"]` (exists), `["bots", id, "panel"]` and `["history", sid]`.
    - Found live: Core sends no event when a subagent starts or ends. `session.opened` skips child sessions on purpose (ControlServer.cpp, "TOP-LEVEL sessions only"), and it goes only to admin clients. So `["agents"]` is re-read every `agentsPoll` (5 s) while Team is shown; react-query pauses this while the window is hidden. **Core gap:** an `agents.changed` admin event on dispatch and on end would replace the poll.
  - **Model** (`screens/bots/model.ts`, pure):
    - `botRows(bots)`: one row per bot id (dedupe; the last copy wins). Archived bots and workers drop out. The executive comes first, then the rest by name.
    - `pinnedFaces(rows, pins)`: pins in pin order. Unknown or archived ids are skipped.
    - `togglePin(pins, id)` and `movePin(pins, id, to)` return new arrays.
    - `subagentTree(agents, rows, sessions)`: each live, running subagent nests under the row whose standing chat is its `parent_session_id`, or under another subagent. Orphans (an unknown or empty parent) become roots. A subagent whose chat the store saw end (finished, stopped or error) drops out. Each bot row's `✦ n` counts all its descendants.
  - **Services** (`services/bots.ts`):
    - `useBotRows()`, `usePins()` and `useSubagentTree()`.
    - `usePinMutation()` is optimistic: it sets the prefs cache at once. On error it restores the cache and shows the toast "Couldn't save your pins" with Try again.
    - `usePrefetchBot(id)`: a 120 ms hover timer, or pointerdown, prefetches the panel and the history. Leaving before 120 ms cancels it.
    - `useHireBot()`: `bots.standing{id:"exec"}`, then navigates to `/team/exec/s/<sid>?intent=hire`. `intent` is a new search param (`hire` only); S04's chat reads it to start the `bots.propose` card.
  - **UI** (`screens/bots/BotsIndex.tsx`) replaces F09's `TeamPage` behind the same Ready gate:
    - **The faces row** is a `toolbar` of pinned faces (56 px; 44 px on compact). Roving tabindex: arrows, Home and End move focus; Alt+Arrow moves the pin. Pointer drag reorders through motion `Reorder` on the x axis. Each face is labelled "Open {name} · {activity}".
    - **The chat list** has one row per bot: face 32, name, ActivityLine (else the last line, else Idle), an amber dot when it needs you, a pin toggle (`aria-pressed`) and the `✦ n` badge. Subagents nest under their parent as an indented list. Orphans get one "Subagents" item after the bots. Rows fade and slide in and out as Core's lists change (layout animation; a fade only under reduced motion). Up and Down arrows move between rows. Hire a bot sits at the end.
    - **Face labels:** each face button is named "Open {name}", and its activity is the description (`aria-describedby`), so the name stays stable for screen readers and tests.
    - **Empty** (only the executive): "Only your executive so far" with Hire a bot.
    - A row opens `/team/$botId`.
  - **Not in S03**:
    - The Detailed-only "Pages" list of manifest pages goes to P/L units with the manifest work, since no FEATURES item for S03 names it.
    - The chat itself is S04.
- **Outcome (2026-12-14):**
  - **Built:**
    - `screens/bots/{model,BotsIndex,bots.css}.ts(x)` and `services/bots.ts`.
    - `services/coreQuery.ts`, the shared Core query hook that Home now uses too.
    - Methods: `bots.list`, `bots.standing`, `bots.panel`, `agents.running`, `agents.dispatch`, `session.history` and `ui.prefs.set`; `ui.prefs.get` now carries `pins`.
    - The `intent=hire` search param.
    - Timing tokens `prefetchHover` (120) and `agentsPoll` (5000), and size tokens `facePin`, `facePinDock`, `faceRow` and `faceSub`.
    - `tests/e2e/rawCore.ts`, shared by the live specs.
  - **Tests:** model 13, component 16, contract 4 (live jarvisd) and `@live` 1. In the `@live` test, two windows see a subagent dispatched with `brain:"api"` nest under Cindro with `✦ 1`, and a pin made in one window shows in the other through `ui.prefs.changed`. Live run: 5 passed (bots, home and three shell tests).
  - **Owed:** `facePinDock` (44 px) waits for the Dock layout (N units). Hire's `intent=hire` is read by S04's chat.

**S04 Chat thread**
- Features: A.chat-sessions (thread), C.chat-sessions, N.chat-sessions, P.one-chat-per-bot, P.copy-button, P.thinking-indicator, P.chat-history-windowed, P.reply-chips, P.simple-detailed (thread), N.clipboard-copy, C.file-offers (card), A.files-workspaces (diff cards).
- Files: `src/screens/chat/{BotSpace,Thread,Message,ThinkingBlock,ReplyChips,TodayStrip,SetupProgress,ModelChip}.tsx`, `src/cards/{DiffCard,AttachmentCard,FileOfferCard}.tsx`.
- Deps: F04 F06 F08 F09.
- Tests first: rendering for every `ev.kind`; `aside` hidden in Simple; the 12k cap with full Copy; "Thinking… Ns" → "Thought for Ns" from timestamps; history paging (`limit:60`, `before_seq`, `max_field_chars`); Stop shown on reopen with no `final`; `final{cancelled}` → "Stopped"; lossless Simple/Detailed switch keeps the anchor; reply chip → bubble morph sends text; the model chip shows the running model and fallback reason; the TodayStrip only in the executive chat; "Caught up · N new" toast.
- Live test: e2e `@live`: send → stream → final with the mock brain; reopen a long chat (500 seeded events) under 100 ms from cache; cancel → "Stopped".
- DoD: virtualized thread, no frame over 16 ms at 2,000 messages. Wire F07's cassette daemon into the Playwright `e2e` layer with a cassette of the app's own connect and one turn (F07 Outcome).
- **Build notes (2026-12-14, before the red commit):**
  - **Core shapes** (core/src/Protocol.cpp `NormalizedBrainEvent`, daemon ControlServer):
    - Session events are `session.event{session_id, seq, ts, ev}`. `ev.kind` is one of thread_started, turn_started, thinking{text}, message{role, text, message_id?, aside?, via?, suggested_replies?}, message_delta{text}, tool_call{call_id, name, args, server?}, tool_result{call_id, ok?, output/result}, approval, chat_card{card_id, card_type, title, spec}, widget_state, attachment{file_id, name, mime, size, caption?}, diff{path?, diff/patch}, usage{tokens…, model?}, final{cancelled?}, error{message} or driving.state.
    - `session.history{session_id, compact:true, limit:60, max_field_chars:16000, before_seq?}` → `{events:[{seq, ts, ev}], session:{id, model, brain, state, standing_bot_id}, last_seq}`.
    - `session.replayed{session_id, last_seq}` ends a resume replay.
    - `session.cancel{session_id}` stops a turn.
    - `session.send` goes through F06's outbox.
  - **Store** (`store/ingest.ts`): each SessionView also keeps `rows`, its sequenced events (`{seq, ts, ev}`), from live events and history pages, deduped by seq and in seq order. It also keeps `oldestSeq` and `hasOlder` (the last page was full). `messages`, `streaming` and the turn state stay as they are.
  - **Model** (`screens/chat/thread.ts`, pure): `threadItems(rows, {detail})` turns rows into items:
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

**S05 Composer**
- Features: A.chat-sessions (send, cancel), P.talk-while-working, P.job-cards-stop (Stop next to Send), A.plan-mode (mode pill), N.coworker-session (mode pill), N.clipboard-image-paste, M.slash-palette-quick-switcher (slash menu), A.skills-commands-review (commands), C.chat-sessions (images, haptics hook).
- Files: `src/screens/chat/{Composer,SlashMenu,AttachmentChips,QueueChip}.tsx`, `src/copy/intents.ts` usage.
- Deps: S04 F06.
- Tests first: Send and Stop side by side (Stop never replaces Send, colour never changes); Queue label while running; the outbox bubble states; image paste/pick → chip and the "can't see images" notice from `models.capabilities`; the `/` menu from `ui.manifest.commands`, skills and agents; intent ghost chips with Tab; Ctrl . stops the turn; no paste-chord bindings; `time_zone` sent.
- Live test: e2e `@live`: send while a turn runs → queued, then delivered after; plan mode `plan.enter` → status restricted; image send accepted.
- DoD: the composer works with the keyboard alone, and IME composition is safe (no send on Enter while composing).
- **Build notes (2026-12-14), from Core's real answers (probed on a live jarvisd):**
  - **Composer** (`Composer.tsx`; hooks in `services/composer.ts`): an e3 well, radius `r3` (18), the field grows to 8 lines. Enter sends and Shift+Enter is a new line. Nothing sends while an IME is composing (`isComposing`, or key 229). The draft is kept per session in memory (leaving and coming back keeps it). The field is labelled "Message <bot>". The app binds no paste chord: images come from the DOM `paste` event, so the OS paste key works as it always does.
  - **Send** goes through F06's outbox (`link.send`), which already stamps `request_id`, `client_message_id` and `time_zone`. Pending bubbles come from the outbox, not local state: "Sending…", "Waiting to send · will send when cindro-core is back" while offline, and "Didn't send · <why>" with Retry and Delete when Core refused it. A sent bubble stays until Core echoes the user's message (a user row newer than the seq it was sent at; admin `session.send` drops `client_message_id`, so matching is by order and text). A reply chip (S04) uses the same path.
  - **Send, Queue and Stop:** Send is always there. While a turn runs its label is **Queue** and its icon is a clock; the colour never changes. The bubble of a message sent while a turn runs says "Will send after this step". **Stop** sits beside Send only while a turn runs, and never replaces it. The chat's Stop moves here from S04's header. Ctrl+. stops the turn, and so does `/stop`.
  - **Images:** pasted (clipboard image items) or picked (the attach button opens a file input that takes images only). Each is downscaled to 1600 px on its longest side as JPEG q82 (a canvas; a smaller image is kept as it is) and shown as a chip with its name and Remove. Sent as `images:[{mime,b64}]`. At most 4 per message. The "can't see images" hint uses `models.capabilities` (`{models:[{id,provider,vision,tools}]}`): when the running model (S04's model chip) is listed with `vision:false`, the composer says "<Bot>'s brain can't see images" with **Switch**, which opens the `/` menu on Brains. A model it doesn't list gets no hint. Native clipboard reads (when a webview hands over no image) are N07's.
  - **Mode pill** (left of the composer): **Chat · Plan**, plus **Co-worker** on desktop. Plan is per chat: `plan.enter` / `plan.exit`, and the pill shows `plan.status{session_id}` (`{restricted, source}`). When `source` is not `self`, Plan is on for every chat from Settings: the pill shows Plan with that note, and Chat is disabled. **Build** is not a per-chat mode in Core (`agent_mode` is one global setting), so the pill doesn't show it. Build is what L04's PlanCard "Approve & build" does, and the global mode is a Settings row (P units). Co-worker calls `session.create{profile:"coworker",target:"agent"}` and opens that session in the bot's space. L01 shows its desktop.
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
  - **Haptics hook:** `services/haptics.ts` `haptic("send" | "stop")`. It does nothing on web and desktop; A-units wire it on Android.
  - **Not in S05:** the paste guard (a key pasted into the field becomes a vault card; setup S3/V7); the mic and dictation (N05, L05); approving from `/y` and `/n` (S06); the StatusLine above the composer (S07).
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

**S06 Card registry, approvals and questions**
- Features: A.approvals-actions, P.approval-fingerprint (UI), P.question-cards, N.approvals-and-questions, C.signed-approvals (UI), C.jobs-questions-coding (questions), P.setup-card-kinds (registry), X5 (inline fix).
- Files: `src/cards/{registry.ts,NoticeCard,ApprovalCard,QuestionCard,GhostApprovalCard,GhostQuestionCard}.tsx`, `src/screens/overlays/ApprovalSheet.tsx`.
- Deps: F08 F04.
- Tests first: registry fallback to NoticeCard; plain-words rendering (no ids or JSON in Simple); scope choices limited to the card's offered scopes; the "If you approve…" preview; Approve → "Waiting for your phone" pill on desktop (`forwarded_to_phone`); recovery PIN (3 tries → locked-until time; `bad_pin`, `locked_out`); `independent_authorization_required` → Set a recovery PIN in place; Deny with note (8000 characters or fewer); stale or answered-elsewhere collapse; `approval.withdrawn`; ghost approval from `action.updated` checking_permissions; ghost question from job `needs_input`; question replay on connect; the first answer wins (`stale`).
- Live test: e2e `@live`: the mock brain triggers an approval → card → respond with a recovery PIN set via `recovery_pin.set` in the harness → resolved on two clients; a question answered on one client closes on the other.
- DoD: approvals are never optimistic (a test asserts no state change before `approval.resolved`).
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
  - **ApprovalCard** (amber edge):
    - **Header:** the face, "<Bot> wants to", and Core's `question`.
    - **Body:** Why (`card.why`), a risk chip (Low / Medium / High), and "If you approve…". Approving a standing order means "Cindro starts this on its own, each time it's due, until you pause it." (the glossary keeps "schedule" for Routines) Otherwise the line is built from `card.why` and `card.safer[0]` as "A safer way: …".
    - **Technical details** (`what`, `target`, `rule_ids`, `detail.text`): Detailed only, never ids or JSON in Simple.
    - **Scope:** Once · For this task · Always for this, showing only `challenge.scopes`.
    - **Approve**, with the footnote "Your phone will ask for your fingerprint" when a phone has keys. **Deny…** reveals "Tell <Bot> what to change" (≤ 8000 characters, with a counter near the limit).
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
  - **`/y` and `/n`** (from S05): approve once, or deny, the newest live approval in this chat, through the same flow as the buttons. They are added to the `/` menu's Commands when that chat has one.
- **Not in S06:**
  - signing with the phone's fingerprint (A02);
  - the LockGate (`auth.pin`; N/A units);
  - OS notifications for new approvals (N04/A05);
  - Inbox › Needs you (S08);
  - Action history (P07);
  - the X5 Toggle3 waiting state on settings rows (S12/P06);
  - `onboarding.card` setup kinds beyond the registry's fallback (S11).
- Outcome: built per the build notes.
  - **Store** (`store/ingest.ts`): `approval.resolved` moves an approval into `resolved` (the last 50, with decision, by, at and the question), `question.resolved` into `answered` (the last 50), `action.updated` keeps `actions` for the ghosts, and `approval.status` (after a `stale`) records the answer that won. Nothing changes on `approval.respond`'s `{}`: a test asserts the card is still live until `approval.resolved`.
  - **Methods** (`contractA/methods/approvals.ts`): `approval.respond/status/cancel`, `recovery_pin.status/set`, `question.answer`; the deny note's 8000 and the answer's 2000 limits are the app's own.
  - **Cards** (`src/cards/`): `registry.ts` (`approval`, `question`; anything else is `NoticeCard`), `ApprovalCard` (amber edge, risk chip, Why, "If you approve", a safer way, Technical details in Detailed only, the scope radiogroup only when Core offers more than one, Deny… with a counter from 7500), `QuestionCard` (blue edge, up to 4 options, a free answer), `GhostCards` (`aria-busy`, fill in place), receipts as `ReceiptPill`s. Copy is `cards` in `copy/strings.ts`.
  - **Flow** (`services/approvals.ts`): the per-approval flow (idle → sending → phone, pin, set_pin or failed) maps Core's refusals as the notes say; the ids this app answered make "Approved once/for this task/always · 10:42" vs "Answered on another device". `chatCards` puts a chat's live cards, ghosts and receipts after its rows (asks with no chat go to the executive's).
  - **ApprovalSheet** (`screens/overlays/ApprovalSheet.tsx`, `?approval=`): the phone body, Use recovery PIN (wrong PIN, locked until), and Set a recovery PIN (twice, 6 to 12 digits, then approves with it). PIN fields are `ui/SecureField` (uncontrolled; the value is read once from the DOM through a private handle, sent, and cleared; never React state, the store or a log).
  - **`/y` and `/n`**: `useYesNo` approves once or denies the newest live approval through the same flow; they show in the `/` menu's Commands only while the chat has one, and a whole `/y` or `/n` sends at once rather than picking from the menu.
  - **Tests:** unit and component (`cards.test.tsx`, `registry.test.ts`, `approvals.flow.test.tsx` on App + FakeCore, store and method tests); contract `tests/contract/approvals.contract.test.ts` (no_approver → PIN set → bad_pin → allow → resolved, then `stale` and `approval.status`; `approval.cancel` → cancelled; a question answered once, then `stale`); live `tests/e2e/approvals.live.spec.ts` (two windows: the mock brain's order_propose → Approve → Use recovery PIN → "Approved" on one and "Answered on another device" on the other; ask_user answered on one closes as "Answered elsewhere" on the other).
  - Core announces an approval more than once (a re-push), so a wait on `approval.requested` skips ids it already has.

**S07 Jobs, status line and Now**
- Features: A.jobs-workers (cards), P.job-cards-stop, P.activity-status-line (UI), P.coding-workers (card), A.coding-agents (card), C.jobs-questions-coding (jobs), A.schedules-checkins (Coming up).
- Files: `src/cards/JobCard.tsx`, `src/screens/chat/StatusLine.tsx`, `src/shell/NowPill.tsx` (exists from F09: extend it), `src/shell/NowSheet.tsx` (new; also the side slot as a sheet on medium and compact and its 56 px collapse), `src/ui/ActivityLine.tsx`. The rail itself is S02's `ActivityRail.tsx`.
- Deps: F08 S04.
- Tests first: the ghost JobCard from a `start_job` tool_call shares the layoutId and becomes real on `job.changed`, with "Didn't start" after 20 s; steps in Detailed; Stop on the card (`jobs.cancel`) vs the status line (`session.cancel`); coding variant (tail ≤3, live / laptop offline chip, permission Allow/Deny via `jobs.respond`); the Now pill amber when needs-you; the ActivityLine timer from the shared clock; the 6 s Done hold.
- Live test: e2e `@live`: the mock brain's `start_job` → ghost → real job → cancel → "The task was stopped."
- DoD: the same `selectActivity` output appears in the header, row, rail and pill (one test asserts all four).
- **Build notes** (from a live jarvisd probe; workers run on the mock brain once `settings.set {patch:{default_brain:"api", default_model:"mock-model"}}`, since the harness's codex and claude stubs exit 127):
  - `job.changed` carries `JobRow.toJson` + `decorateJob` + `active`: id, session_id, worker_session_id, title, state (queued, running, needs_input, done, failed, cancelled), status, status_at, latest_output, result, error, device_hint, created, started, ended, step_count, waited_ms, origin, question, options. Coding jobs add agent, agent_label, device_id, device_name, device_online, external_session, mode, repo, worktree, tail[] and, while waiting, permission{summary}; their question reads "<Agent> wants to: <summary>" with options Allow and Deny.
  - `start_job`'s tool_call has `args.title`; its tool_result output is `{job_id, state:"running"}`. The job's `job.changed` can come before or after that result.
  - `jobs.get {id, last?}` → `{job:{…, steps:[{job_id, seq, call_id, tool, status, args, output, started, ended, ok?}]}}`.
  - `jobs.cancel {id}` → `{cancelled:true, id, state:"cancelled"}`, and `{cancelled:false, …}` for a job that already ended; the job then has error "Stopped by the user.". `session.cancel` stops the turn and the chat's jobs.
  - `jobs.respond {id, allow, message?}` answers a coding permission; refusals are `stale` (nothing waiting), `ended`, `not_found`, `bad_request`.
  - A laptop going offline sets the status "Laptop offline: waiting for it to come back" and `device_online:false`.
- **Design:**
  - **Methods** (`contractA/methods/jobs.ts`): `jobs.get`, `jobs.cancel`, `jobs.respond`.
  - **Thread** (`thread.ts`): a `start_job` tool_call becomes a `job` item (shown in Simple and Detailed; its raw tool row is not drawn) holding the call id, the title from `args.title`, the job id from the result's output once it comes, and whether the call failed.
  - **JobCard** (`cards/JobCard.tsx`), keyed and `layoutId`'d by the call id so the ghost and the real card are one element: the ghost ("Starting <title>", `aria-busy`) finds its job by id, or before the result by the newest unclaimed job of this chat with that title; with no job after 20 s, or a failed call, it reads "Didn't start". The real card: state chip, status with the ActivityLine timer, Stop (`jobs.cancel`) while active, "The task was stopped." when cancelled, the error when failed, the result when done; steps from `jobs.get` in Detailed. The coding variant adds the agent and device, a Live or Laptop offline chip, the last three tail lines and, with a permission waiting, Allow and Deny (`jobs.respond`).
  - **ActivityLine** (`ui/ActivityLine.tsx`): `formatActivity` of the bot's `selectActivity`, re-read on the shared clock only while the line is timed or holding Done/Stopped. `useBotActivity` gives the same formatted text, so the header, the Team row, the rail and the pill all show one string.
  - **StatusLine** (`screens/chat/StatusLine.tsx`, above the composer): the bot's ActivityLine with Stop (`session.cancel`) while the bot is busy; nothing when idle.
  - **NowPill**: amber when any bot needs an OK; with one busy bot it shows that bot's line, else the count. On large windows it toggles the side column's 56 px collapse; on medium and compact it opens the Now sheet (`?now`, a URL layer) holding the rail's contents.
  - **Rail Now**: one ActivityLine per busy bot, then the jobs.
- **Outcome:**
  - **Methods** (`contractA/methods/jobs.ts`): `jobs.get` (steps default to none), `jobs.cancel`, `jobs.respond`. A live jarvisd refuses `jobs.respond` on a plain job `not_found` ("No such coding job."), so Allow and Deny show only on a coding card with a permission.
  - **Thread**: `start_job` is a `job` item in Simple and Detailed (never a raw tool row) with the call id, title, the job id from the result (an object or its JSON text), and "didn't start" when the call failed or its result named no job (then Core's words say why, e.g. no laptop online). `bindJobs` (`services/jobs.ts`) gives each card its job: the result's id, else the oldest job of this chat with the same title no other card has.
  - **JobCard** (`cards/JobCard.tsx`, `job.css.ts`): one element (`layoutId job:<call id>`) from ghost (dashed, `aria-busy`, "Starting") to the real job; "Didn't start" after 20 s on the shared clock (`useGhostExpired`). Live: state chip, status with a timer, Stop (`jobs.cancel`, a toast if it fails). Ended: "The task was stopped.", the error, or the result. Coding: "<agent> on <laptop>", Live or Laptop offline, the last three lines (`role=log`), Allow/Deny. Detailed lists steps from `jobs.get`, read again as `step_count` moves. A job the store no longer holds (an old chat) is read with `jobs.get`. A coding permission is the job card's: S06's ghost question skips a job with `permission`.
  - **One line everywhere**: `useActivityLine(botId)` (`services/bots.ts`) is `formatActivity` of the one selector, re-read once a second on the shared clock only while it can change by itself (timers, Still working, the Done/Stopped hold). The header, the Team row, the rail, the status line and the pill all read it; a rung with no words has no line (never a bare timer). The DoD test checks the same "Reading CI logs · 0:00" in all four.
  - **StatusLine** (`screens/chat/StatusLine.tsx`) above the composer, `role=status` "What <bot> is doing"; the ticking words are hidden from screen readers and only the words are read. The turn's Stop stays the composer's (DESIGN 6.5); a job's is on its card.
  - **Now pill** (a button): one busy bot's line, else the task count; amber (`data-needs`) when a bot needs an OK. On expanded and large it folds the side column to 56 px and back (`aria-expanded`); on medium and compact it opens the Now sheet (`?now`, `shell/NowSheet.tsx`, the rail's parts). `shell/side.ts` gives the frame's side slot to the pill. Bot names come from the store's new `botNames` (filled by `bots.list`), so the rail fetches nothing.
  - **Tests:** unit and component (`jobs.flow.test.tsx` on App + FakeCore: ghost to real in place, Stop vs the composer's Stop, 20 s, didn't start with Core's words, result and error, steps only in Detailed, coding chips, tail, Allow/Deny, the status line's timer and 6 s Done hold, the four-place DoD; `Shell.test.tsx` for the pill, sheet, fold and rail lines; `thread.test.ts`; `jobs.test.ts`); contract `tests/contract/jobs.contract.test.ts` (job.changed, the result names the job, `jobs.get`, `jobs.respond` not_found, `jobs.cancel` once then not again, "Stopped by the user."); live `tests/e2e/jobs.live.spec.ts` (start_job → ghost → real → Stop → "The task was stopped."). The worker runs on the mock brain (`settings.set default_brain api`) with a slow step so it is still running when stopped.
  - Known, not S07: `chat.live.spec.ts` "queued, then delivered after it" fails on the S06 base too (Core echoes the queued message at once, so "Will send after this step" only flashes); handed to the S05 fixer.

**S08 Bot panel**
- Features: P.bot-panel, A.notes, C.action-history, C.mobile-workspace (Files UI), A.files-workspaces (library), A.memory (per-bot list), C.tasks-queue-schedules (Tasks tab), A.bots-team (holds, suggestions), C.memory-skills-agents-notes (library part).
- Files: `src/screens/panel/{BotPanel,ActivityTab,TasksTab,LibraryTab,FilesBrowser,NotesList,ActionHistory}.tsx`.
- Deps: S04 F08.
- Tests first: tabs and the head; suggestions hide (`bots.suggestion.hide`); the computer thumbnail placeholder state (stream in L01); action history states and cancel; the files browser (workspace and mobile roots; paging `after`; upload limits; sha256 verify); notes CRUD optimistic with rollback; queue a task now or later (`task.queue`); a sheet on compact.
- Live test: e2e `@live`: `notes.put` → `notes.changed` → list updates on a second client; workspace write/read round trip.
- DoD: every Library list has search and an empty state with an action.
- **Build notes** (from a live jarvisd probe):
  - `bots.panel {id}` → `{bot, face, standing_session_id, activity{label, session_id?}, computer{state: none|awake, session_id?, app?}, tasks[{id,title,status}], library{files[{name,dir}], root, memories (a count), skills[names]}, voice_brain{provider, model, voice, profile_ref}, suggestions[{id, kind: message|approval, text}]}`. `standing_session_id` is "" until the chat exists (use `bots.standing`). `library.files` lists `bot.workspace_root`, which is "" for a bot on its primary workspace, so the panel never relies on it.
  - `bots.suggestion.hide {id, suggestion_id}` → `{ok:true}` (also for an id it doesn't know). `bots.changed` follows a hire, not a hide.
  - Notes are one shared list (A.notes), not per bot: `notes.list` → `{notes[{id,title,body,updated,updated_by}], size, max: 16000, version}`; `notes.put {id?, title, body}` → `{id}`; `notes.remove {id}` → `{removed:true}`, then `not_found` "No such note."; refusals `bad_request` "title is required" and "Notes cannot hold credentials.", `too_large` when full. Each change sends `notes.changed {version}`.
  - Files differ by channel. Desktop (admin): `workspace.list {bot}` → `{roots[{id, name, owner, owner_access, server_path, device_paths, shares}]}`; `workspace.manifest {bot, root_id?}` → the whole tree `{files[{path, size, mtime, sha256}], truncated, skipped}`; `workspace.read {bot, path}` → `{data_b64, sha256}` (`not_found` names the path); `workspace.write {bot, path, data_b64, base_sha?}` → `{path, sha256}`, `conflict` when `base_sha` is stale, files up to 16 MB; each write sends `workspace.changed {bot, path}`. `workspace.files.list` is the engine's only (`unknown_method` for the user). Phone: `workspace.mobile.roots` → `{roots[{id,name,owner,can_upload}]}`, `.entries {root_id, directory, after}` → `{entries[{name,directory,size}], next}` (128 a page), `.read {root_id, path}` → `{data_b64, sha256}`, `.upload {root_id, directory, name, data_b64}` create-only, 11 MiB; the control channel refuses `workspace.mobile.*` (`no_workspace`). The app picks by `link.role`.
  - `action.list {session_id, limit?}` → `{actions[{action_id, status, tool, operation, label?, reason?, target_label?, can_cancel, error, created_at, updated_at, result_summary?}], metrics}`; `action.cancel {action_id}` → `{action}` or `not_found` "No action with that ID is available.", `stale`, `termination_unconfirmed`. Each change sends `action.updated` (the public row).
  - Tasks: `task.queue` is the phone channel's only; both channels take `task.create {title, prompt, owner_agent, spec:{not_before}}` → `{id, existed, task}` (a `user` task, status `pending` until then). `task.list` → `{tasks[{id, title, prompt, status, owner_agent, session_id, spec, created, started, ended, …}]}`; `task.cancel {id}` → `{task}` with status `cancelled`. Core sends no task event, so the Tasks tab reads again every few seconds while shown.
  - Holds: `ledger.list {target}` → `{holds[…]}`. Memory: `memory.list {owner, limit}` → `{memories[{id, text, kind, pinned, updated, …}]}`; `memory.changed` exists. Skills are shared: `skills.list` → `{skills[{name, description, group, pinned, use_count}]}`.
- **Design:**
  - **Where:** on a bot's page the side slot is the panel (`BotPanel`), not the activity rail. On medium and compact the header face is a button that opens it as a sheet (`?panel`, a URL layer; compact is a bottom sheet with 50% and 92% detents). On large, the chat-list column lists the team to switch bots.
  - **Head:** the live face (80; a press plays a trick), name, role (the bot's personality), its activity line, Pin/Unpin (`ui.prefs` pins, optimistic).
  - **Tabs** (Activity, Tasks, Library; a real tablist with arrow keys; the tab is kept per bot): **Activity**: suggestions (tap: an approval opens its sheet, a message goes to the chat; × hides, optimistic with rollback), the computer (a placeholder with its state until L01's stream: Asleep, Awake, Working), Now (the bot's line and its jobs), "Thinks with <model>", coding on your laptop ("1/2 running") when it has coding jobs, and the action history (plain status words; Cancel where Core allows it). **Tasks**: give the bot a task now or later (In an hour, This evening, Tomorrow morning), its tasks with state chips and Cancel, and its holds. **Library**: one search over Files, Memory, Skills and Notes; each list has an empty state with an action (and "Nothing matches" with Clear when searching).
  - **Files:** folders and files from the root down, a breadcrumb, Download (read, then the sha256 is checked before the file is saved; a mismatch is an error, never a file) and Upload (one file; too big is said before sending; create-only, so a name clash is Core's `conflict`). The phone pages with `after` ("Show more").
  - **Notes:** add, edit and remove are optimistic; a refusal puts the list back and says Core's words; a remove has a 6-second Undo.
  - **Not in S08, with owners:** the live computer stream and "You have control" (L01); "Its app" with Open big (L units, Stage App); Call me (L units, comms); objectives with progress (P02, with routines); memory edit and forget (P08); skills management (P08); folder sync status and laptop mapping (P05).
- **Outcome (2026-12-14):**
  - **Built:** the panel is the side slot on a bot's page (`SideSlot` in the frame, keyed by bot). On medium and compact it is a `?panel` sheet opened from the header face; on compact it has 50% and 92% detents (the grab handle is the "Make taller"/"Make shorter" button). On large, the chat-list column is `TeamColumn` ("Your team", the current bot `aria-current`). The tab is kept per bot while the app runs.
  - **Files:** `src/screens/panel/{BotPanel,ActivityTab,TasksTab,LibraryTab,FilesSection,NotesSection,TeamColumn}.tsx` and `panel.css.ts`; the data is in `src/services/panel.ts`; the schemas are in `src/protocol/contractA/methods/panel.ts` (`bots.panel` moved there from `bots.ts`). The plan's `FilesBrowser`/`NotesList`/`ActionHistory` are `FilesSection`, `NotesSection` and the Activity tab's history.
  - **Ported from S04:** toasts with an action (`show(text, {label, run})`), for the notes Undo.
  - **Tasks:** `task.create` with `owner_agent` on both channels (not `task.queue`, which is the phone's only). A task given here is kept beside Core's list (`["fresh-tasks"]`) until the list shows it, because a list read racing the create would otherwise hide it. The tab polls every 5 s while shown.
  - **Hide is instant:** a suggestion is hidden in the same render through local state, as well as in the cache, since the query cache notifies in a later tick.
  - **Uploads:** "too big" is checked before anything else, even while the folder is still loading.
  - **Drafts:** they are now an external store (`setDraft`). "Tell <bot> something" and "Ask Cindro for one" put text in the right composer.
  - **Cassette:** `app-chat-turn.json` was re-recorded, because the panel adds connect calls.
  - **New tokens:** `size.facePanel` (80) and `size.computerThumb` (320).

**S09 Inbox**
- Features: P.inbox-capture, A.proactive (Updates), C.routed-notifications (in-app list), P.proactive-chief (chips), A.skills-commands-review (Reviews), M.phone-inbox-messages (UI), A.bots-team (inbox threads).
- Files: `src/screens/inbox/*`.
- Deps: F08 F13 S06.
- Tests first: three segments plus the Captures filter; chips Later / Done / Not important / Always tell me / Mute sender → `proactive.items.act`; review approve/reject; phone message thread with priority badges, reply buttons and the missed-call fallback card; red alert confirm sheet ("This will: …"); empty states.
- Live test: e2e `@live`: `notify.send` → appears in Updates → `notify.ack` sent; `inbox.send` between bots → thread visible.
- DoD: a notification deep link lands on the right row with the pulse (#10).
- **Build notes** (from a live jarvisd probe):
  - Needs you comes from the store, the same way the Home count does (F08 + S06). Live approvals (`approval.pending`, `approval.requested`/`resolved`) and questions (`question.list`, `question.*`) carry a `session_id`; `sessionBots` maps it to the bot. An ask with no chat belongs to the exec bot.
  - Notifications:
    - `notify.list {limit}` → `{notifications[{id (number), agent, kind (checkin|brief|alert|reminder|…), urgency (normal|high|…), title, body, state (queued|sent|acked), created, deliver_after, sent_at, payload}]}`.
    - A brief sits `queued` until `deliver_after`. `notify.ack {id}` → `{ok}` and sets `acked`.
    - Each sent one is pushed as `notify.event` (the row plus `bot_id` and `face`).
    - `notify.send {title, body, kind, urgency}` → `{id}`; it is the user's own and always from exec.
  - Proactive items:
    - `proactive.items.list {state?, limit?}` → `{items[{id, source, kind, ref, sender, subject, summary, level, urgency, reason, needs_by, state, created, release_at, told_at, told_via, payload}]}`.
    - `proactive.items.act {id, action: later|dismiss|not_important|done|mute_sender|important_sender}` → `{ok}`. It fails with `not_found` "No such item." or `bad_request` "That item has no sender to make a rule for."
    - Each change sends `proactive.changed {what}`. Items are the user's only; agents get `forbidden`.
  - Reviews:
    - `review.list {state?}` (default pending) → `{proposals[{id, kind (memory|skill|calendar), by, session_id, payload, state, created}]}`.
    - `review.approve|reject {id}`. Approving applies exactly what was proposed, as the bot; a proposal not pending is `not_found` "no pending proposal". Core sends no review event, so the list is read again on `proactive.changed` and on open.
  - Bot messages:
    - `inbox.list {}` is what bots sent the user → `{messages[{id, from, to_agent, kind, body, state, thread, created, wake, sender_name, conversation_bot_id}]}`. `inbox.list {agent}` is a bot's own inbox.
    - `inbox.thread {thread}` → `{messages}`. `inbox.send {to, body, thread?, kind?}` → `{id, thread, wake}`; `body` is required, and `to` is a bot id or "user".
    - `inbox.ack {id}` → `{ok}`. `inbox.threads {agent}` (default exec) → `{threads[{thread, last_id, messages, queued}]}`.
    - Events: `inbox.message` (the row) and `inbox.delivered`.
  - Calls: `phone.calls.list` → `{bots, live, recent, reachable}`. `recent` is empty with no phone server.
- **Design:**
  - **Layout:** a segmented control (Needs you · Updates · Messages & calls), a filter row of chips, and the list. Each row has a face, a source line ("Forge · Approval", "Cindro · Brief"), a title, a time and an amber dot while it is new. Rows ease in with the stagger. A row that is acted on leaves at once and comes back with Core's words if Core refuses.
  - **Needs you:** filter by bot. An approval row opens its sheet (`?approval=`). A question row goes to its bot's chat.
  - **Updates:** filters Briefs · Alerts · Reviews.
    - A notification row expands in place to its body and acks it (`notify.ack`).
    - A proactive item has the chips Later · Done · Not important · Always tell me · Mute sender (`proactive.items.act`). Later, Done, Not important and Mute sender take the row away; Always tell me keeps it and says so.
    - A review shows what the bot wants to remember or learn, with Approve and Reject.
  - **Messages & calls:** filters Messages · Calls · Captures.
    - Messages are the bots' threads to you: open one in place, read it (`inbox.thread`, acks what you read) and Reply (`inbox.send`).
    - Calls are call recents with the transcript in place; with no phone server, the empty state leads to Phone calls setup.
    - Captures are what you dropped on the Inbox or shared, each sent to a bot with `session.send` and its attachments. Each shows the bot it went to and Sent or Waiting (from the outbox), with Send again, Archive and "Send to…". They are kept in this app; Core has no capture store (FEATURES Core gap).
  - **Deep link:** `?row=<key>` scrolls to that row and pulses it (#10). Notifications link to `/inbox/updates?row=notify:<id>`.
  - **Empty:** "Nothing needs you" with what was handled today and **See what was handled** (the Updates segment).
  - **Not in S09, with owners:**
    - L06 (Calls), with F13's AgentPhone client, which is not on this branch: the agent-phone message threads (priority badges, reply buttons, missed-call fallback cards, receipt cards), Red alert with its confirm sheet, and group chat and conference starters. FEATURES M.phone-inbox-messages and M.war-room-conference list L06.
    - A07: the Android share target into Captures.
- **Outcome (2026-12-14):**
  - **Built:** `src/screens/inbox/{InboxPage,NeedsYou,Updates,Messages,Row,Filters}.tsx` and `inbox.css.ts`, `src/services/inbox.ts`, and `methods/inbox.ts` (the 12 methods). Query roots are `notify`, `review` and `inbox` (saved), with `["proactive","items"]` and `["phone","calls"]` under existing roots. Invalidation adds `notify.event`, `inbox.message`, `inbox.delivered` and `phone.call.changed`. `?row=` is a new search param, and `InboxPage` replaces the F09 frame (router imports it from the screen).
  - **Needs you:** live approvals and questions from the store, newest first. The bot filter appears once two or more bots wait. The source line reads "<Bot> · Needs your OK" rather than "· Approval", because the glossary lint (DESIGN §9) forbids "approval" in copy.
  - **Updates:** notifications that are sent or acked (a queued brief is hidden until it is due), items in state `told` or `new`, and pending reviews. Alerts holds proactive items as well as alert, reminder and other notification kinds; Briefs holds brief, recap, digest and prep kinds.
    - Chips act at once and roll back with Core's words. Always tell me, Mute sender and Later confirm with a toast. An item with no sender has no sender chips, and Dismiss is not offered.
    - A row acted on leaves the list, but the "Nothing new" empty state only follows Core's own lists, so the last row acted on leaves an empty list behind until Core reads again.
    - Reviews are read again every 30 s while shown, because Core sends no event for them.
  - **Messages & calls:**
    - **Messages:** one row per thread, newest message first. Opening a thread acks its unread messages (from `inbox.list`, not the thread) and shows it once `inbox.thread` answers. Reply sends `inbox.send {to, body, thread}` and shows the reply at once.
    - **Calls:** recent calls open in place to their transcript. With no phone server (`reachable:false`), Calls offers "Set up phone calls", which opens `?sheet=connected`.
    - **Captures:**
      - Kept in localStorage (`cindro.captures.v1`, names and where each went, 50 at most). The bytes are kept in memory for this run only, so Send again and Send to… show only while they are there.
      - What can be sent: an image (up to 16 MiB, scaled by `prepareImage`) goes as an image; a text file up to 64 KiB goes inline. Anything else gets "too big to send from here".
      - Waiting or Sent follows the outbox. Files can be dropped on the Captures box or added with the file picker.
  - **Deep link:** a row whose key matches `?row=` (`notify:<id>`, `item:<id>`, `review:<id>`, `approval:<id>`, `question:<id>`, `thread:<id>`, `call:<id>`, `capture:<id>`) is scrolled into view and pulses twice (amber ring, `duration.big`).
  - **A list Core can't give counts as empty** (an older Core without `notify.list`), so the segment still ends in its empty state and next step.
  - **Test changes after the red commit:** the plan's "phases end red/green with no test edits" was not met here.
    - The flow test's `open()` now awaits the app shell (it queried `main` before the app mounted).
    - The thread fixture uses `slice` for strict indexing.
    - "Forge · Approval" became "Forge · Needs your OK" (DESIGN §9).
    - The live bot-message tests were rewritten: Core refuses the engine token speaking for a bot, a talker has conversation tools only, and a mock worker has no tools (`inbox_send` → "unknown tool"). No harness path today lets a bot message the user.
    - The contract now drives a user→bot thread (send, reply in thread, `inbox.thread`, the bot's mailbox, `inbox.ack`, empty body → `bad_request`).
    - The e2e now covers the alert → ack path plus Calls → setup and a capture offered to Forge.
    - Bot→user threads are covered by the component tests only.
  - **Not done, with owners:**
    - L06: the agent-phone threads, missed-call cards, Red alert and conference starters.
    - A07: the share target.
    - A bot→user message live test, once the harness can run a worker with team tools (F07 harness).
    - Captures of other file types (no Core attachment store; FEATURES Core gap).
    - Rows animate in with the stagger but leave without motion (S09 polish pass).

**S10 Ask (was Lens)**
- Features: P.global-search, M.slash-palette-quick-switcher (Ctrl K), M.manifest-custom-pages (listing).
- Files: `src/shell/AskBar.tsx` (F09 built the bar and the Ask dialog, `?ask=`; S10 fills the dialog: no `Lens.tsx`), `src/services/searchFanout.ts`.
- Deps: F09 F08.
- Tests first: the fan-out over `session.search`, `memory.search`, `skills.list`, `task.list`, `notes.list`, manifest pages and settings rows; the honest coverage line; keyboard navigation; `?` shortcut list.
- Live test: e2e `@live`: seed a chat and a memory → both found.
- DoD: results appear within 150 ms for local sources, with remote groups streaming in.
- Build notes (2026-12-14, from a live jarvisd probe):
  - Shapes: `session.search {q (required, else bad_request), limit?}` → `{hits[{session_id, session_title, seq, ts, score, ev{kind, role, text}}]}` (substring match); `memory.search {q, limit?}` → `{memories[{id, text, kind, owner, pinned, score, ...}]}`; `session.list` → `{sessions[{id, title, standing_bot_id, ...}]}`; `skills.list`, `task.list`, `notes.list`, `ui.manifest.get` (also `pages[{id, title, kind, config, order}]`, `settings_sections`) as already declared.
  - The input is a combobox over one listbox of groups, in this order: Chats, Bots, Memories, Skills, Tasks, Notes, Pages, Commands, Settings, then "Ask Cindro" (always last; sends the words to Cindro's chat and opens it). Arrow keys move the active row (`aria-activedescendant`, wraps), Enter picks it, Esc closes (F09).
  - Local now: bots (`bots.list`), session titles (`session.list`), skills, tasks, notes, app pages (Home, Team, Inbox and its segments), manifest pages and commands, and the Cindro sheet's tiles (You, Connected, Safety, About, matched on their hints) are filtered in memory from cached reads, so they show on the first keystroke. Remote: `session.search` and `memory.search` run after a short pause (`timing.searchWait`) and their groups stream in; a source that fails drops out of the coverage line ("Couldn't search memories").
  - Coverage line: "Searching chats, memories, skills, tasks and notes" plus "Not searched yet: inbox and files" (the `search.*` Core gap).
  - Picks: a chat opens `/team/<standing bot or exec>/s/<id>`; a bot opens `/team/<id>`; a memory, task or note opens its bot's panel (`?panel=`); a skill or a session command puts `/<name> ` in Cindro's composer; a navigate command or app page goes there; a settings tile opens `?sheet=<tile>`; a manifest page (rendered later by L08) asks Cindro to show it.
  - `?` as the whole query shows the DESIGN §3.5 keys table instead of results.
  - Under two characters only local groups show; nothing remote is called.
- Outcome (2026-12-14, `claude/app-s10-ask`):
  - Built: `src/services/searchFanout.ts` (`buildGroups`, `coverageLine`, `useAskSearch`, `useAskPick`), `methods/search.ts` (`session.search`, `memory.search`, `session.list`), `ui.manifest.get` now reads `pages[]`, and the Ask dialog in `shell/AskBar.tsx`: a combobox over one "Results" listbox of groups that ease in with the stagger, the coverage line, the active row with a terra edge, "Ask Cindro" last, and the keys table for `?`. New query roots: `sessions` (saved) and `search` (memory only). Token `timing.searchWait` (120 ms) and `size.askResults` (360).
  - Picks: going somewhere replaces Ask's own history entry, so Back returns to where Ask was opened. A memory, task or note opens the bot's panel (`?panel=`) on its default tab: the panel's tab is not in the URL yet. A custom manifest page puts "Show me the … page" in Cindro's composer until L08 draws pages. A skill or session command puts `/<name> ` there; navigate commands `home`, `settings` and `chat` go to their place, others go to the composer.
  - The input is now a one-line field with `role="combobox"`, no longer a textarea. Test edits after red: `Shell.test.tsx` (3 lookups), `shell.layers.spec.ts` and `shell.visual.spec.ts` find it as combobox "Ask" instead of textbox; `motion.test.ts` lists the new `searchWait` timing; the two `shell-*-expanded-ask` baselines were updated for the one-line card.
  - On a phone (Ask at the bottom) the keyboard hint is hidden. Light-scheme screenshots need the app's own theme pref; the shot script only had the browser scheme.
  - Suites: lint, tsc, tokens clean; unit and component 1808; e2e 52; visual 20; contract 61; live 18.
  - Not in S10: inbox and files are not searched (said in the coverage line; `search.*` Core gap); recent searches; opening the panel on a given tab.

**S11 Onboarding (Stage mode) and setup cards**
- Features: A.onboarding, P.first-chat-setup, P.setup-card-kinds, P.pick-brain-signin, P.secure-key-cards, P.connector-cards (cards), A.models-signin (sign-in), A.vault-browser-profiles (secure card), A.connectors (cards), N.google-oauth-loopback (UI).
- Files: `src/cards/SetupCard/*` (every kind), `src/cards/{BrainPickerCard,DeviceCodeCard,SecureFieldCard,ConnectorCard}.tsx`, `src/ui/SecureField.tsx`, the `/setup` route (F09 made it, bars hidden; S11 replaces `SetupPage` in `routes/pages.tsx`; no `routes/onboarding.tsx`).
- Deps: S06 S04 F02.
- Tests first: the DESIGN.md §10.2 stage table, each row's RPC verified against `daemon/src/ControlServerOnboarding.cpp` (contract cases); Stage mode hides the nav until `onboarding.finish`; the device code card (15:00 ring, Copy and open, exact error, success pill); SecureField (value only in a ref, never in store, logs, outbox or cassettes; zeroed; a spy-logger test plus a Playwright frame and storage scan); scope ticks (read on, write off); skip grants nothing; "You're set" summary with "Do it now" per skipped item; intent "set up my phone" re-presents the pair card; raw `CINDRO_CARD` never rendered.
- Live test: e2e `@live`: `onboarding.start` → answer the identity and names cards → `vault.add` through the secure card (verify the key is stored and the transcript has no value) → `onboarding.finish` → nav appears.
- DoD: red-team reviewer signs off on secret handling specifically.
- Build notes (2026-12-14, from `daemon/src/ControlServerOnboarding.cpp` and a live jarvisd probe with the mock brain):
  - **Core's onboarding is v2, a conversation, not the DESIGN §10.2 stage table.** `onboarding.answer` is refused (`upgrade_required`). The executive talks in its own setup session and puts cards in front of the user with its native tool `team__setup_card {card:{kind,…}}`; Core keeps them in the state and adds a `chat_card` row (`card_type` `setup_review` or `specialist_review`, `card_id`) to the session. A raw `CINDRO_CARD` line is stripped by Core; the app strips any that slips through as well. The tests verify this v2 shape, and §10.2 is superseded by it.
  - **State** (`onboarding.get`, refetched on `onboarding.changed`): `{version, rev, phase: appearance | active | suspended | completed, done, objectives{identity, preferences, routines, goals, connections, devices, team, memory, proactivity: open | addressed | skipped}, executive{name, face{body, colour}, personality, voice_id}, providers[{id, label, status, available, models[{id, label, efforts[]}]}], selection{provider, model, effort}, session_id?, busy, session_state, cards{id: {id, kind, …fields, status: pending | applied | dismissed, revision, result?}}, card_order[]}`.
  - **RPCs:** `onboarding.start {body, colour, personality ≤ 240, provider, model, effort?}` (phase → active, Core sends the first turn; `provider_unavailable` carries the provider's own words); `onboarding.select_model {provider, model, effort}`; `onboarding.card {card_id, action: apply | dismiss, changes{}, card_revision}` → state, plus `approval_id` for the kinds that need the user's OK (bot, bot_update, connector_access, bot_permission, briefing, memory_remove); `onboarding.objective {objective, status}`; `onboarding.finish` (`not_started` with no session, `busy` mid-turn) → completed; `onboarding.suspend` → suspended; `onboarding.reset` → active again when a session exists (this is Resume), else appearance; `onboarding.retry` re-sends a failed first turn.
  - **Card kinds and their fields** (Core's `cleanCard`): identity (name, user_name, personality, body, colour), model (provider, model, effort), bot (name, personality, body, colour, provider, model, effort, voice_id, reason, responsibilities, …), bot_update, bot_permission (bot_id, tool, decision), connector_access (bot_id, scope, decision), memory (text, reason), memory_edit, memory_remove, briefing (time, days, tz), objective, connections (service: calendar | gmail | drive | github | canvas, bot_id, purpose), and the field-less kinds pair, device, voice, calls, workspace, permissions, automation, memory_review, progress. Core applies identity, model, memory, memory_edit/remove, calls, voice, briefing, bot, objective and the permission kinds itself; any other kind answers "Open the related setup control", so the app's card for it opens that control instead of calling Apply.
  - **A brain:** a provider that is not `available` shows its own status line and one fix. Codex/ChatGPT → the device code card (`auth.chatgpt.login {device:true}` → `{loginId, userCode, verificationUrl}`; the `auth.chatgpt.login` event `{success, error, loginId}` ends it; `auth.chatgpt.cancel {login_id}` when the card goes away). An `api:*` provider → the vault card, which saves the key with a **secure** `settings.set {patch:{api_keys:{<provider>: key}}}` (Core keeps provider keys in settings; `vault.add` is for website passwords, so it is not used here). `settings.get` then reports only `api_keys_set{<provider>: true}`. Claude sign-in is server-only in Core (`unsupported` elsewhere), so its tile shows Core's status words and no button.
  - **The page** (`/setup`, bars hidden): phase `appearance` is "Wake your Cindro": a live face preview, the seven bodies, colour swatches, a personality line and the brain picker; Wake calls `onboarding.start`. Phase `active` is the setup chat: the executive's face, a glance strip of the objectives (done, skipped, open), the session's thread with each setup card in place, the composer, and "Later" (suspend, then Home) and "I'm done" (finish). Phase `suspended` offers Resume (reset) and Home. Phase `completed` (or `done`) is "You're set": each objective checks off in turn, a skipped one has "Do it now" (puts "Help me set up …" in Cindro's composer), and two chips, "Show me around" and "Start a task".
  - **Stage mode:** while Core says the setup is in `appearance` or `active` and not done, every other page sends you to `/setup` (nav hidden). Later or finish frees the app. An older Core with no `phase` is never redirected.
  - **Setup cards** (`src/cards/SetupCard/`): one shell (paper card, the asking bot's small face, a serif title, a one-line why, one ink main action, Later) with fields per kind. A pending card can be edited, then Apply sends only the changed fields with the card's revision. Applied collapses into a green pill; dismissed into a quiet "Skipped" line; an `approval_id` shows "Waiting for your OK". Skip is a dismiss and nothing else (no settings, no grants). The connections card shows scope ticks, Read on and Write off; with Write off Apply grants read only.
  - **The same cards in any chat:** a `setup_review` / `specialist_review` card row in any thread renders the live setup card from the onboarding state. The `pair` intent ("set up my phone") in a chat puts the pair card in that chat (its main action opens phone setup in the Connected tile), instead of leaving the chat.
  - **Secrets:** the vault card uses `SecureField` (value only in the input; taken once and cleared at Save; a secure call, never queued offline, never recorded). `api_keys` joins the redaction keys. Tests: a spy logger and the outbox/store never hold the value, and a Playwright scan of the DOM, localStorage and the recorded frames after Save.
  - **Not in S11:** the paste guard (S3), detectors and "Use them" (S1/S2 Core), the QR pair code (P04), proofs per card (S5), the Android bottom sheet (A-phases).
- **Outcome (2026-12-14, `claude/app-s11-onboarding`):**
  - **Built per the build notes.** `methods/onboarding.ts` (v2 state, every `onboarding.*` RPC, `auth.chatgpt.login/status/cancel`, `settings.get/set`); `services/onboarding.ts` (Stage mode, setup actions, the device code, the vault save, the setup card in any chat); `screens/setup/SetupPage.tsx` (Wake, setup chat with the "Set up so far" glance, Paused, You're set); `cards/SetupCard/` with `BrainPickerCard`, `DeviceCodeCard`, `SecureFieldCard` and `ConnectorCard`; `Shell` runs `useStageRedirect`.
  - **Red-run notes.** 25 tests failed in the red commit. Two passed by accident: the v2 get-shape test (the old schema was loose enough) and "an older Core never redirects" (nothing redirected yet).
  - **Test edits after red.**
    - `setup.flow.test.tsx`: the composer is a `combobox`, not a `textbox` (two lookups).
    - `setup.flow.test.tsx`: the Connected-sheet check reads `location.search` as a string (`toMatch(/sheet=connected/)`), as every other flow test does.
    - `setup.flow.test.tsx`: lint-only fixes (an unneeded cast; storage read with `Object.entries` instead of spread). `setup.live.spec.ts` got the same storage fix.
    - `setup.live.spec.ts` and `onboarding.contract.test.ts` start Core with the new harness option `firstRun: true`.
  - **Harness:** `startJarvisd` now writes `setup_complete = true` unless `firstRun` is set. A fresh Core is in the `appearance` phase, and Stage mode would send every other live test to `/setup`.
  - **Bugs found and fixed on the way.**
    - **Brain names:** live Core labels API brains with the bare vendor word ("openai"); `brainName` names them "OpenAI API" and so on (`services/brainName.test.ts`). The live test caught it.
    - **Composer drafts:** words typed before a chat's session was known were lost when it arrived. They now sit under `bot:<id>` and move to the session (`useChatDraft`, `adoptDraft`); the words on screen win over an older draft (`services/drafts.test.tsx`).
    - **Method inventory:** it now also reads Core's `is…Method` routing sets, so `onboarding.card` and `onboarding.answer` count as handled (new test).
  - **Cassette:** `app-chat-turn.json` was re-recorded because the app's connect now includes `onboarding.get`.
  - **Choices.**
    - The vault card says "Saved to the vault · {provider}" and never shows the "…a3f" suffix, so not even part of a key reaches the screen.
    - A connector card's main action opens the Connected sheet until N06 brings Google's loopback sign-in.
    - A brain with no label shows a known name or "Another brain", never its id (`brainName`).
    - The objective "proactivity" reads "Reaching out" (the glossary bars "check-ins"; "Routines" is its own objective).
  - **Deferred:** the paste guard (S3), detectors and "Use them" (S1/S2), the QR pair code (P04), proofs per card (S5), the Android bottom sheet (A-phases).
  - **Suites:** lint, `tsc -b --force` and tokens:check are clean. Unit and component: 137 files, 1859 passed. e2e 52, visual 20, contract 16 files and 66 tests, all passed. Live (jobs-cancel jarvisd): 18 passed, 1 failed. The failure is `chat.live.spec.ts` "queued, then delivered", which already failed on S08, S09 and S10 and is owned by S05. `setup.live` passes.

**S12 Settings shell**
- Features: P.settings-grok, A.settings-prefs (shell), X5 (Toggle3 wiring), X8 (host-only hiding), C.config-tools-devices (shell).
- Files: `src/screens/settings/{SectionList,PanelFrame,SettingsSearch}.tsx` (the tiles' panels inside F09's Cindro sheet in `shell/CindroFace.tsx`; no separate SettingsSheet), `src/screens/settings/registry.ts` (row ↔ card map).
- Deps: F09 F02 F08.
- Tests first: the Cindro sheet F09 built (`?sheet=`, from the face, not a gear; four tiles You · Connected · Safety · About per BRIEF §3, not six sections) opens each tile's panel in place, with summaries; search highlights; every panel ends with Ask Cindro instead (pre-fills the executive composer); host-only rows hidden for client and phone roles with one note; a registry test that every Settings row has a card kind and vice versa; Toggle3 needs_approval → applied.
- Live test: e2e `@live`: `settings.set` of a security key on a host with exposed computer control → Waiting for your fingerprint → resolve via the harness → applied.
- DoD: keyboard and focus trap in the sheet. Compact uses a full-screen push.
- Build notes (2026-12-14, from F09's `shell/CindroFace.tsx`, F08's `Toggle3`/`AskCindro`/`HostOnlyNote` and the `security` store slice, S11's card kinds, and `daemon/src/ControlServerSecurityApproval.cpp`):
  - **URL** (F09's model, kept as reviewed): `?sheet=you|connected|safety|about` opens that tile's panel. The four tiles stay at the top as a compact row with their live summaries, the panel opens under them in place, and picking a tile replaces the entry, so one Back closes the sheet. The face opens You. On compact the sheet grows to full screen (still from the bottom, BRIEF §3) and the panel scrolls under the tile row.
  - **Summaries** come from what Core already said:
    - You: the executive's name, plus how many of its "about you" steps are open.
    - Connected: the open connections and devices steps, or "All connected".
    - Safety: "Can use this PC" or "Can't use this PC" (`settings.get` `let_jarvis_use_computer`).
    - About: Core's version (`status.get`).
    Each summary shows a quiet skeleton until it loads, never a made-up value.
  - **Registry** (`screens/settings/registry.ts`): each row has an id, a tile, a label, words to search on, the setup card kind it stands for, and `hostOnly` where its method is host-only. The test checks that every row's kind exists in S11's `kinds.ts`, and that every kind that is a setting has a row. Per-item kinds have no row: memory_edit, memory_remove, bot_update, objective and progress belong to one memory, bot or step, not to a setting.
  - **A row** shows its label and Core's words for its state. Pressing it does one of two things:
    - Opens its place: the Connected tile, or the same tile for pair and device.
    - Or asks Cindro: it closes the sheet and pre-fills the executive's composer with that row's ask, because Core applies a card only from its own setup conversation.
    P01–P09 replace rows with real controls one by one.
  - **Safety's computer row** is a `Toggle3` on `settings.set {patch:{let_jarvis_use_computer}}`.
    - Turning it on returns `awaiting_authorization`; F08's `security` slice holds the wait. The toggle shows "Waiting for your fingerprint" until `security.configuration_applied` lands it on, or a deny, expiry or failure lands it back off with Core's words.
    - Turning it off applies at once.
    - `independent_authorization_required` shows "Set a recovery PIN first" in place (X5).
  - **Host-only rows** are hidden, not disabled, when `link.role` is client or phone. One `HostOnlyNote` ends that panel (X8).
  - **Search** filters rows across all tiles as you type and highlights the matched words with `<mark>`. Picking a hit opens its tile with the row focused. With no hits it says so and offers Ask Cindro.
  - **Every panel ends with Ask Cindro**: the sheet closes, the executive's composer is pre-filled with "Help me with {panel} settings", and its chat opens.
  - **Keyboard:** F09's `useDialog` focus trap. Esc closes and returns focus to the face. `/` focuses search. Arrow keys move between tiles (they stay F09's buttons with `aria-current`; the panel is a `region` named after its tile).
- **Outcome (2026-12-14, `claude/app-s12-settings`):**
  - **Built per the build notes.**
    - `screens/settings/registry.ts`: rows, `visibleRows`, `searchRows`.
    - `SectionList.tsx`: tiles with live summaries or a skeleton, and arrow keys.
    - `PanelFrame.tsx`: rows, the computer `Toggle3`, `HostOnlyNote`, and Ask Cindro.
    - `SettingsSearch.tsx`: the search box and the hits with `<mark>`.
    - `services/settings.ts`: `useTileSummaries`, `useAskCindro`, `useComputerToggle`.
    - All of it sits inside F09's `CindroSheet`. Compact uses `sheetFull`: full screen, still from the bottom.
  - **Red-run notes.** The registry test failed because the module was missing, and 16 flow tests failed.
  - **Test edits after red.** In `settings.flow.test.tsx`, "Your team" became "Team" and "Your phone" became "Pair a phone" (in the row lists and one lookup). F09's tests find the You tile by `/^You/`, and two rows starting with "You" broke them.
  - **Summaries' sources.**
    - You: the executive's name (`bots.list`) plus its open "about you" steps from `onboarding.get`.
    - Connected: open connection and device steps, or "All connected".
    - Safety: `settings.get` `let_jarvis_use_computer` (added to the schema as optional).
    - About: `status.get` version.
    - New query roots `coreSettings` (not persisted) and `coreStatus` (persisted). `security.configuration_applied` invalidates `coreSettings`.
  - **Choices and deviations.**
    - Every row except the computer toggle asks Cindro for now. Row-level state words and the "open its place" rows are left to P01–P09, which replace rows with real controls; the tile summaries carry the state for now. The pair row asking Cindro still ends in S11's pair card in that chat.
    - About has no rows yet, only Core's version (P09).
    - A search hit is a button with an explicit `aria-label` (`{row} · {tile}`), because the `<mark>` split broke its accessible name in jsdom and for screen readers.
    - No search words contain "provider" or "schedule" (glossary lint).
  - **Suites:**
    - lint, `tsc -b --force` and tokens:check are clean.
    - Unit and component: 139 files, 1883 passed.
    - e2e: 52 passed.
    - Visual: 24 passed. The compact sheet baselines changed, and the Connected panel and search shots are new.
    - Contract: 16 files, 66 passed.
    - Live (jobs-cancel jarvisd): 20 passed, including `settings.live.spec.ts` (recovery PIN set → toggle on → Waiting for your fingerprint → `approval.respond` with the PIN → on).

### M2 Settings and libraries

**P01 Settings › You**
- Features: A.settings-prefs (You), A.modes (define, rules, signals), C.voice-library, N.voice-clone-library, N.desktop-notifications (switch), N.autostart-and-launcher (toggle), N.reduced-motion (override), P.simple-detailed (prefs), P.modes, A.desktop-lock (Lock app setting), C.desktop-unlock-2fa (fingerprint gate setting).
- Files: `src/screens/settings/you/*`.
- Deps: S12, N05 (recording; stub until merged).
- Tests first: theme, detail and motion prefs sync through `ui.prefs.set` and `ui.prefs.changed`; the modes editor; voice library CRUD with preview; notification switch → `settings.set{notifications}`.
- Live test: e2e `@live`: change Detail on client A → client B updates; create and rename a voice clone (when a voice provider is configured; otherwise assert the honest "Set up voice" card).
- DoD: every row has its chat card counterpart.
- Build notes (2026-12-14). Sources: `daemon/src/ControlServerUi.cpp` (ui.prefs), `ControlServerModes.cpp` and `core/src/Modes.cpp` (mode.*), `ControlServer.cpp` (`voice.*`, `settings.get/set`), and `ControlServerOnboarding.cpp` (card kinds). BRIEF §3 puts in You: name, voice, theme, quiet hours, notifications.
  - **The You panel** (`screens/settings/you/YouPanel.tsx`) replaces S12's ask rows for the rows P01 owns. Each section carries `data-row`, so a search hit still focuses it. The rows other units own stay ask rows: Brain (P05), Team (P02), memories (P03), briefing and Routines (P08).
  - **Names** (card `identity`): "Your name" (`user_name`) and "My name" (`assistant_name`), saved with `settings.set {patch}` on Enter or blur. Each shows "Saved", or Core's words when Core says no.
  - **Look** (no card: Core has no look card, and only a person may call `ui.prefs.set`): Theme (Dark · Light · System), Detail (Simple · Detailed) and Motion (Full · Reduced). Each is a segmented radio group on `ui.prefs.set`, applied optimistically and rolled back on error.
    - `shell/PrefsSync.tsx` applies Core's `theme` and `motion` to `<html>` (`data-theme`, `data-motion`).
    - Another client follows through `ui.prefs.changed`, which already invalidates `prefs`.
    - A `?theme=` at launch wins for that page; it is the dev and test hook. The `--reduced-motion` launch flag keeps motion reduced whatever Core says.
  - **Voice** (card `voice`):
    - Core's voices: your own first, then the stock voices from `voice.list_voices`. "Cindro speaks with" is a radio group calling `voice.set_default`.
    - Each voice has Listen (`voice.preview_clone` → play `audio_b64`).
    - Your own voices also have Rename (in place, `voice.rename_clone`) and Remove (confirmed in place, `voice.delete_clone`).
    - "Add a voice from a file" reads an audio file into `voice.create_clone {name, audio_b64, format, source:"upload", clean:false}`. Recording waits for N05: no Record button until then.
    - When Core answers `no_voice_key` or `voice_unavailable`, Listen shows the honest "Set up voice" card, whose action asks Cindro.
  - **Quiet hours** (no card; Core's `mode.*` take only a person's calls), from `mode.list`, `mode.get_active` and `mode.changed`:
    - "Right now" shows the active mode, with Back to normal (`mode.clear_override`). Each mode offers "For an hour" or "Until I change it" (`mode.set_override {mode, minutes}`).
    - Times: the rules, read as "Quiet · Mon–Fri · 22:00–07:00" or "Driving · when your phone says driving", each with Remove (`mode.rules.remove`).
    - "Add a time": mode, days, start and end → `mode.rules.set {rule:{mode, kind:"schedule", days, start, end}}`. A rule can instead follow a phone signal (`kind:"signal"`).
    - "New mode": label and who can reach you (`allow_from` high · all · none) → `mode.define`.
  - **Notifications** (no card):
    - "When Cindro finishes something in the background": Stay quiet · Ping me · Always tell me (`settings.set {wake_notify}`).
    - "Show notifications on this computer" is a device switch kept on this device (`localStorage`). N01/N02 wire the toasts to it.
    - Deviation: FEATURES' `settings.set{notifications}` does not exist in Core, and the switch belongs to each device anyway.
  - **Lock** (no card): "Ask for my phone and fingerprint to open Cindro" (`auth_lock_enabled`). Turning it on applies at once. Turning it off weakens security, so Core asks for an independent OK. It reuses S12's toggle, generalized as `useSecurityToggle(key)`: Waiting for your fingerprint, Set a recovery PIN first, refused. The unlock itself stays with L07/A08.
  - **Deferred, with owners:** Start with the computer (N09, a native toggle), voice recording (N05), and the unlock flow (L07, A08).
  - **Registry:** new rows `look`, `quiet`, `notifications` and `lock` have no card. The registry test requires every row without a card to be in `NO_CARD` with its reason, so the DoD holds where Core has a card and is written down where it doesn't.
  - **Tests first:**
    - prefs: theme, detail and motion call `ui.prefs.set` and apply to `<html>`; a `ui.prefs.changed` from another client re-applies.
    - names save.
    - voices: list, default, preview plays, rename, remove, add from a file, and the "Set up voice" card.
    - modes: override, clear, add and remove a time, define a mode.
    - `wake_notify`.
    - the lock toggle: off goes to awaiting, on applies.
    - registry `NO_CARD`.
    - search focuses a P01 section.
    - Live: detail changed on client A shows on client B; create and rename a voice clone, or the honest card.
- **Outcome (2026-12-14, `claude/app-p01-you`):**
  - **Built per the build notes:**
    - `screens/settings/you/`: `YouPanel` and the sections Names, Look, Voice, Quiet hours, Notifications and Lock. Each is a region with `data-row`, so a search hit focuses it.
    - `services/you.ts`: look prefs (optimistic, rolled back with Core's words), names, the voice library, modes, and the device notifications switch.
    - `shell/PrefsSync.tsx`, mounted in `app.tsx`.
    - `ui/Segmented.tsx`: one radio group with arrow keys.
    - `methods/you.ts`: `voice.*` and `mode.*`, plus wider `ui.prefs.set`, `ui.prefs.get` and `settings.get` schemas.
    - Query roots `voices` (persisted) and `["mode","list"]` (under `mode`, so `mode.changed` refreshes it).
    - S12's toggle is now `useSecurityToggle(key)`. It remembers which way you asked, so turning the lock off lands off; `useComputerToggle` wraps it.
  - **Red-run notes:** 21 tests failed in the red commit (registry `NO_CARD`, S12's two changed flow tests, 18 You tests). The S12 test "a row asks Cindro about itself", moved to Morning briefing, passed red because that row was already an ask.
  - **Test edits after red:** "adds a voice from a file" now strips `request_id` before comparing. `voice.create_clone` is the one mutating voice call (X4), so it carries a request_id. The other voice and mode calls are idempotent and have none.
  - **S12 tests changed in the red commit** (P01 replaces those rows):
    - The You panel's Names and Voice are now regions, not ask buttons.
    - The `voi` search focuses the Voice region.
    - "A row asks Cindro" uses Morning briefing.
  - **Found live and fixed:** Core's stock voice labels arrive garbled ("Paul â€” neutral"). `handleVoiceListVoices` builds them with `QString::fromLatin1` on UTF-8 literals. The app repairs such text (`services/mojibake.ts`, with a test). The Core side should use `fromUtf8`; that is a Core follow-up, not done here.
  - **Choices:**
    - The Listen, Rename and Remove buttons have short visible words and full accessible names ("Listen to Jarvis").
    - Removing asks in place ("Remove Jarvis? It can't be brought back.").
    - "Right now" sets a mode until you change it, or for an hour; Normal clears it.
    - A new rule's id is made by the app (`t_<time>`), because Core requires one.
    - Core's default voice on a fresh Core ("jarvice") isn't in the list, so nothing shows as chosen until you pick one; the app never makes one up.
  - **Deviations:**
    - Rows without a card (look, quiet, notifications, lock) are listed in `NO_CARD` with their reason.
    - FEATURES' `settings.set{notifications}` does not exist in Core. The device switch is kept on this device until N01/N02 wire the toasts.
    - `ui/Segmented` repeats S11 `SetupPage`'s private radio group. S11's fixer owns that file, so the two are joined after the merge.
  - **Deferred, with owners:** Start with the computer (N09), voice recording (N05), the unlock flow (L07, A08), and the launch `--reduced-motion` flag reaching `data-motion` (N01).
  - **Suites:**
    - lint, `tsc -b --force` and tokens:check are clean.
    - Unit and component: 141 files, 1906 passed.
    - e2e: 52 passed.
    - Visual: 24 passed. The compact sheet and search shots changed: the You panel is now in the sheet, and Lock matches "phone".
    - Contract: 16 files, 66 passed.
    - Live: 21 passed, 1 failed. The failure is the known S05 `chat.live` "queued, then delivered". `you.live` (2) and `settings.live` pass.

**P02 Settings › Bots**
- Features: P.bot-studio, P.per-bot-models, A.models-signin (profiles), A.schedules-checkins, M.workflows, A.proactive (Chief of staff), A.jobs-workers (Queue board), A.bots-team (Teammates, custom agents, architecture, stage), C.tasks-queue-schedules, C.team-proactive-modes-connectors, C.models-auth-usage (profiles).
- Files: `src/screens/settings/bots/*`.
- Deps: S12 F03.
- Tests first: Bot Studio live preview of every state; Chat/Work/Phone tabs with "Use default"; `profile.test` result event; Routines (cron or natural language, time zones, enable, run now, webhook URL shown once on host); the Chief of staff panel (rules, quiet hours, VIPs, open loops, standing orders approved with exact text and re-approval on edit); the stage raise needing approval.
- Live test: e2e `@live`: `profile.set` for the Work role → `profile.changed`; create a Routine → Coming up shows it.
- DoD: biometric-tier calls go through TierGate on phone builds (FakeLink test with the phone role).
- Build notes (2026-12-14). Sources: a read of the daemon handlers (`ControlServerIntel.cpp` profile.*, `core/src/Intelligence.cpp`, `ControlServerTeam.cpp` bots.*, `ControlServerJobs.cpp` bots.architecture.*, `ControlServer.cpp` + `core/src/Scheduler.cpp` schedule.*, `ControlServerProactive.cpp` + `ControlServerChief.cpp` + `core/src/ProactiveLedger.cpp` proactive.*, `DeviceServer.cpp` tiers), and the P01 plan review (too many open controls; no More fold; no Undo).
  - **Where it lives.** BRIEF §2 rule 2: everything about a bot is on its page. P02 is a fourth tab, **How it works**, on S08's bot panel (side slot and sheet), not a list in the Cindro sheet. The S12 rows Brain, Team and Routines point there. About ten things to touch when it opens; the rest sits behind one **More** per section (BRIEF §4, the P01 review's B1).
  - **Look (Bot Studio, card `bot_update`).** Shown: the live face, name and one line. **Change look** unfolds the studio: name (≤ 40), shape (blob · circle · drop · star · flower · cloud · clover, the onboarding set; the RPC itself checks nothing), colour (the face palette swatches), personality (≤ 240), and a **See it** strip that plays the face through every state (idle, listening, thinking, working, talking, happy, surprised, approval, blocked, sleeping) without saving. Save → `bots.identity.set {id, identity}`; a 6 s Undo toast puts the old identity back. Voice: a "Speaks with" select from P01's voice list → `bots.voice.set {id, voice_id}` ("" = Same as Cindro).
  - **Brain.** Core has one per-bot Brain key, `agent:<id>`; Work (`worker.default`) and Phone (`phone`) are shared by every bot. So: the line shows what this bot thinks with (`bots.panel.voice_brain`: provider, model, source), and **Change** unfolds the tabs **Chat · Work · Phone**. Chat edits `agent:<id>`; Work and Phone edit the shared keys and say "Shared by every bot". Each tab: Service (Core's providers), Model, Effort (only the provider's efforts), Save → `profile.set {profile}`; **Use default** → `profile.remove`; **Test** → `profile.test {provider, model}` → `{state:"testing"}`, then `profile.test.result {ok, detail}` shows Core's words. `unsupported` shows Core's reason with **Use anyway** (`force:true`). A held change (`needs_approval`) shows "Waiting for your OK", never optimistic. Per-bot Work and Phone keys are a Core gap (owner: E1 Per-bot Chat/Work/Phone models), written in FEATURES' Core gaps.
  - **On its own (stage).** "What {name} may do alone": Just watch (`observe`) · Ask first (`supervised`) · Same as the team (`inherit`). Lowering applies (`bots.stage.set`, then `bots.changed`); raising returns `{state:"needs_approval", approval_id}` and shows "Waiting for your OK" until `bots.changed`; never optimistic. Core's host-security hold (`needs_approval:true`) reads the same.
  - **Routines (card none; Core has no routine card).** This bot's routines from `schedule.list` (`bot_id` = this bot; Cindro's page also lists rows with no bot), skipping the built-in briefing, recap, prep and check-in rows (Chief of staff owns those times). Each row: name, `next_run_display` ("Not scheduled" at 0), an on/off switch (`schedule.set_enabled`), Run now (`schedule.run_now`; `ok:false` says "Paused by STOP" when Core refuses), and under More: Edit (`schedule.update`), Remove. Remove gives Undo by creating it again; a link routine can't come back the same, so it asks "This will: delete … and its link stops working".
    - **Add a routine** (Cindro's page only: `schedule.create` can't set `bot_id`, a Core gap, owner Core follow-up; a specialist's page says "Tell {name} in chat"): name, when (Every day at · Weekdays at · Every N minutes · Once at, or under More the exact words Core reads: cron, `every 2h`, `in 30m`), time zone (`Intl` zones, default this device's), what to do. Core's `schedule_error` text shows under the field.
    - **Link routines** (`cron` "webhook"): "Runs when its link is called". On the host only, **Copy secret** calls `schedule.webhook_token` and writes the token straight to the clipboard; it is never rendered or kept (hidden on client roles; phones get `channel_not_allowed`). The link itself is the engine's (`/workflows/webhook/<id>`); making one stays a chat ask (`workflow_create`).
    - Core broadcasts no `schedule.*` event, so the app refetches `schedule.list` after its own calls and on focus. Home's Coming up reads the same query.
  - **Chief of staff** (Cindro's page only, `proactive.*`). Shown: one summary line (briefing time, quiet hours, VIP count, open loops) and **Open**. Inside:
    - Briefing at (HH:MM) · Daily/Weekdays · time zone; Quiet from/to; Who can break the quiet (Nobody · VIPs · Anything urgent); VIPs (add, remove) → `proactive.set` (partial). Undo restores the old values.
    - Open loops (`proactive.loops.list`, add with an optional due date, Done, Drop).
    - Standing orders (`proactive.orders.list`): title, how often, state. New order (title, What to do, every N minutes, kind "Just this prompt" or "Ready GitHub issues" with repo) → `orders.put` (pending) → **Allow** (`orders.approve`) → "Waiting for your OK" with the exact title and words. Editing an active order sends it back to pending: "Changed. Needs your OK again." Pause, Resume, Run now, Remove (Undo by putting it back, pending).
    - Under More: alert levels per area (mail, calendar, code, tasks: Off · Urgent · Important · Everything) and sorting rules (`proactive.rules.*`).
    - `proactive.changed {what}` refreshes the matching list. Phones don't get it, so they refetch after their own calls.
  - **More (per bot).** How it answers (Talker · Classic, `bots.architecture.*`); Archive (`bots.archive`, not Cindro) with Undo (`bots.restore`).
  - **Phone builds.** Biometric-tier calls (`bots.identity.set`, `bots.stage.set`, `profile.set/remove`, `schedule.create/update`, `proactive.set`, `proactive.orders.put/approve/resume/remove/run_now`, `proactive.rules.*`) pass the TierGate fingerprint prompt with a plain reason ("Change Forge's look"); `not_confirmed` leaves things as they were and says so.
  - **Tests first:**
    - the tab: How it works is the fourth tab; arrows reach it.
    - Look: Change look → save sends `bots.identity.set`; Undo restores; See it cycles the preview through every state without a call; voice select sends `bots.voice.set`.
    - Brain: Chat tab saves `agent:<id>`; Work says shared and saves `worker.default`; Use default removes; Test shows the result event's words; `unsupported` → Use anyway sends `force`; a held change shows waiting.
    - Stage: lower applies; raise shows waiting; a hold shows waiting.
    - Routines: list filtered to this bot without built-ins; switch, Run now, edit, remove with Undo; add (daily at 09:00 in a zone → cron `0 9 * * *` + `tz`); Core's error under the field; link routine Copy secret on host, hidden on a client.
    - Chief of staff: summary; quiet and briefing save partial `proactive.set`; VIPs; loops add/done; an order put → Allow → waiting; editing an active order → needs OK again; `proactive.changed` refreshes.
    - More: architecture; archive with Undo.
    - Phone: a biometric call asks for the fingerprint; refusing sends nothing.
    - Live: `profile.set` for the Work role → `profile.changed`; create a routine → Home's Coming up shows it.
- Outcome (2026-12-14). Red `2c421302`: 39 of 39 flow tests failed (no How it works tab). Green: 39 of 39.
  - **Built.** `screens/panel/howitworks/`: `HowItWorksTab` (the fourth tab on the bot panel), `LookPart`, `BrainPart`, `StagePart`, `RoutinesPart`, `ChiefPart` (Cindro's page only), `MorePart`, plus the shared `Part` and `Choices`. Methods and the `profile.test.result` event are in `protocol/contractA/methods/howitworks.ts`. Hooks are in `services/howitworks.ts`; every network call stays there (`useCaller`, `useUndoToast` taking a method and params, `useCopySecret`, `useBotVoice`). Copy is `howItWorks` in `copy/strings.ts`.
  - **Toaster.** Each toast is now `role="status"`, named by its text, so a toast and its Undo can be found together. The outer `role="log"` is gone, so two live regions no longer announce twice.
  - **Test edits after red (recorded, none weakened).**
    - `sent()` strips the `request_id` that mutating calls add. One assertion now checks that `schedule.create` carries a string `request_id`, because Core de-duplicates a retried add by it.
    - The Brain tests wait (`findByRole`) for the editor's first field: `profile.list` loads when the editor opens, while the line comes from the bot panel's cached `voice_brain`.
  - **Core gaps (owners).** `schedule.create` can't set `bot_id`, so Add is on Cindro's page only and a specialist's page says to ask in chat (owner: Core follow-up). Per-bot Work and Phone Brains are owned by E1. Core sends no `schedule.*` event, so the app refetches after its own calls.
  - **Suites.** See the green commit message for the counts.

**P03 Settings › Connections: Accounts and Tool connections**
- Features: A.connectors, A.mcp-plugins, P.connector-cards (settings), N.github-app-connect, C.team-proactive-modes-connectors (connectors).
- Files: `src/screens/settings/connections/{Accounts,Tools}.tsx`.
- Deps: S12 S11, N06 (loopback and pem picker).
- Tests first: per-bot scope grant and ungrant; Google watch status; Tool connection add/test/enable (needs_approval path); Add-on catalog install/enable/remove (`plugins.catalog`); pins approve; gateway under More; legacy connectors under More.
- Live test: e2e `@live`: `mcp.add` of a local stdio test server → `mcp.test` ok; `connector.list` renders.
- DoD: Tool connections are never called "MCP" in Simple (lint).
- Build notes (2026-12-14). Source: a read of the daemon (`ControlServerConnectors.cpp` + `core/src/ConnectorBroker.cpp` connector.*, `ControlServer.cpp` mcp.* / plugins.* / legacy connectors.*, `ControlServerChief.cpp` mail watch, `ControlServerSecurityApproval.cpp` the host-security hold, `DeviceServer.cpp` tiers). What Core really has, where it differs from FEATURES:
  - No `connector.connect`, `connector.disconnect`, `connector.access.list`, `mcp.enable`, `plugins.enable`, `plugins.list` or `connector.github.status`. Disconnect is `connector.revoke {id}` (it wipes the stored secrets and every bot's access to that account); enable is `mcp.set_enabled` / `plugins.set_enabled`; the add-on list is `plugins.catalog` (with `installed`, `enabled`); GitHub's state is a `connector.list` row.
  - No `connector.*`, `mcp.*` or `plugins.*` event. The app refetches after its own calls; `security.configuration_applied` (a held change landing) refreshes them too.
  - `mcp.add` takes one `endpoint` string (a stdio command line, split on spaces, or an https address) and an optional bearer `token`; no args, env or headers. Google sign-in finishes with a second call (`connector.google.oauth.finish {state, code}`), not an event, and its `redirect_uri` must be a loopback address: that listener is N06's.
  - Secrets are write-only: lists say `has_token` or nothing at all, never a value, masked or not.
- **Where it lives.** BRIEF §1: the Cindro sheet's **Connected** tile. P03 turns its first two rows into sections, **Accounts** and **Tools & add-ons**, each one short line and an Open (BRIEF §4, the P01 and P02 reviews' density point: about ten things to touch when the tile opens). The other Connected rows (phone, devices, Chrome, calls, folders) stay ask rows until P04, P05 and L units.
- **Accounts** (`connector.list` → `connections`, `grants`, `scopes`).
  - One line per account: Google, GitHub, Canvas. Connected: "Connected as {account}", and the status if it isn't ok. Not connected: "Not connected" and **Connect**.
  - **Connect.** Google needs the loopback listener and the system browser (N06), so until N06 its Connect asks Cindro in chat, where the connections setup card does it (BRIEF §2 #20, "the Connected tiles open these same cards"). GitHub: a personal key in a SecureField → `connector.github.token.set {token}`; the key lives only in the input and is cleared at send. The GitHub app with a `.pem` file waits for N06's file picker (owner N06, written in FEATURES). Canvas: address (https) and key (SecureField) → `connector.canvas.set {base_url, token}`.
  - **Who can use it** (per account): each bot (`bots.list`) with the account's scopes as plain ticks ("Read mail", "Write mail" …, from Core's `scopes` filtered to the account). A tick sends `connector.grant {bot, scope}`; untick `connector.ungrant`. Core's answer (`{grants}`) is what shows, never the tick alone. A held grant (host-security hold) shows "Waiting for your OK".
  - **Mail** (Google): `connector.google.watch.status` in words ("New mail is checked every few minutes", or "New mail arrives at once, until {date}"), Core's error if any. Under More: Turn on instant mail (a Google Cloud project name → `connector.google.watch.setup {project}`, deferred) and Stop (`connector.google.watch.stop`).
  - **Disconnect** (under More): "This will: sign Cindro out of {account} and stop every bot using it." → `connector.revoke {id}`. No Undo: the secrets are gone, so it asks first.
- **Tools & add-ons.** One line: "{n} tool connections · {m} add-ons", plus "{k} tools changed" when some need your OK.
  - **Tool connections** (`mcp.list`): name, where it runs ("On this computer" for stdio, the address's host for http), an on/off switch (`mcp.set_enabled`), **Test** (`mcp.test` → "Works · {n} tools" or Core's error), and under More: Remove (`mcp.remove`; built-in ones have none). Remove gives Undo by adding it again when it had no key; with a key, it asks first ("This will: delete it; its key is not kept").
  - **Add a tool connection**: name; where: On this computer (a command) or On the web (an https address, with an optional key in a SecureField) → `mcp.add`. Core's `bad_request` text shows under the field. A package with a known problem comes back `needs_approval` with Core's reason: the form says it and "Waiting for your OK". On Allow Core replays the add itself (`needsInstallApproval` registers the exact request), so the app sends nothing more: `approval.resolved` for that `approval_id` refreshes the list (Allow) or says "Not added: you said no" (Deny), with Core's `apply_error` if any.
  - **Changed tools** (`mcp.pins.list`, the quarantined ones): "{connection} · {tool} changed" with Core's reason and **Allow** → `mcp.pins.approve {server_id, tool}`.
  - **Add-ons** (`plugins.catalog`): installed ones with a switch (`plugins.set_enabled`) and, under More, Remove. **Browse add-ons** unfolds the rest: name, author, "Checked" or "Not checked" (`verified`), what it may use (permissions in plain words), **Install** (`plugins.install`; a hold or `needs_approval` waits the same way, and Core installs it on Allow).
  - Under More: **Your brains' own tools** (`mcp.cli_list` switches, `mcp.cli_set_enabled`), **Tool gateway** (`mcp.gateway.status`: port and open chats), **Old Google links** (legacy `connectors.list`, Remove only). Tool studio stays Detailed-only work for later (owner P06).
- **Phone builds.** Biometric tier: `mcp.add`, `connector.grant`, `connector.revoke`, `connector.github.app.set`, `connector.google.oauth.begin`. They go through TierGate with a plain reason ("Let Forge read your mail"); `not_confirmed` changes nothing and says so. `mcp.cli_*` and legacy `connectors.*` are not on the phone (`unknown_method`): their rows are hidden there.
- **Copy.** Never MCP, plugin or connector: Tool connection, Add-on, Account (the glossary lint).
- **Tests first:**
  - Connected opens short: Accounts and Tools & add-ons regions, one line each, no form open, at most 12 buttons.
  - Accounts: rows from `connector.list`; Who can use Google → tick "Read mail" for Forge sends `connector.grant {bot:"forge", scope:"gmail.read"}` and shows Core's grants; untick sends `ungrant`; a held grant waits. Mail watch line for poll and push. Disconnect asks "This will:", then `connector.revoke {id:"google"}`. GitHub key → `connector.github.token.set {token}` and the key is gone from the input, the store and the DOM. Canvas → `connector.canvas.set`. Google Connect asks Cindro.
  - Tools: list; switch → `mcp.set_enabled`; Test → "Works · 3 tools" and Core's error; Remove with Undo (no key) re-adds; with a key asks first. Add on this computer → `mcp.add {name, transport:"stdio", endpoint}`; on the web with a key → `{transport:"http", endpoint, token}`, key cleared; `bad_request` under the field; `needs_approval` → waiting → `approval.resolved` Allow refreshes the list (nothing re-sent); Deny says "Not added".
  - Changed tools: Allow → `mcp.pins.approve`.
  - Add-ons: switch, Install (and its needs_approval wait), Remove under More.
  - More: brains' own tools switch; gateway line; old Google links remove.
  - Phone: a biometric grant asks for the fingerprint; refusing sends nothing; the brains' own tools and old links are hidden.
  - Copy: no "MCP", "plugin" or "connector" in the rendered tile.
- Live test: e2e `@live`: add a tiny stdio test tool server (`tests/fixtures/echo-tools.mjs`, run by node) → Test says it works with its one tool; `connector.list` renders the three accounts as not connected.
- **Outcome (2026-12-14, green).** `screens/settings/connected/{ConnectedPanel,Accounts,Tools}.tsx` + `connected.css.ts`, `services/connected.ts`, `protocol/contractA/methods/connected.ts` (25 methods, `mcp.add` and `plugins.install` mutating). The Connected tile renders the two sections in place of their ask rows (`registry.ts`: `accounts` and the new `tools` row are `section: true`). Files live in `screens/settings/connected/`, not `connections/` (the tile is Connected).
  - Suites: the P03 flow test 25/25; unit + component 143 files green; contract 16/16 (with `JARVISD` set to a built daemon); e2e + visual 76 passed (the two "sheet on Connected" baselines updated after looking: the sections show their skeleton, as there is no Core in that spec); live `connected.live.spec.ts` 2/2 against jarvisd (a stdio echo tool server is added and Test says "Works · 1 tool"; a fresh Core shows Google, GitHub and Canvas not connected); lint, `tsc -b --force`, `tokens:check` clean.
  - Test edits after red: `registry.test.ts` NO_CARD now lists `tools` (a section row has no card); `settings.flow.test.tsx` "open their panel in place" now expects the Accounts and Tools & add-ons regions instead of an Accounts ask row (the rows it still lists stay ask rows).
  - Also changed: `tools/method-inventory.ts` reads `m != QStringLiteral(…)` too, as `connector.google.watch.setup` is routed that way in `ControlServerChief.cpp`; the `tools` search words drop "extensions" so a phone's "extension" search stays empty.
  - Not tested yet (fixer to add): the instant-mail controls under Google's More (`watch.setup {project}` / `watch.stop`); an `approval.resolved` with `apply_error`. Owners kept: the GitHub app with a `.pem` (N06's picker), Google's in-app sign-in (N06's loopback listener), Tool studio (P06).

**P04 Settings › Connections: Devices, Sharing and coding agents**
- Features: A.devices-pairing-lending, C.qr-pairing (desktop side), C.heartbeat-liveness (lend), N.devices-and-pairing, N.lend-settings, N.windows-sharing-provider-setup (UI), N.windows-chrome-connect (UI), N.chrome-extension-guide (UI), N.coding-provider-local (UI), A.coding-agents, P.devices-lending, P.coding-workers (settings).
- Files: `src/screens/settings/connections/devices/*`, `src/screens/overlays/DeviceSheet.tsx`.
- Deps: S12, N04 N07 (stubs until merged).
- Tests first: the pairing QR (sanitized SVG, 5:00 ring, new code); the desktop mirror checklist of the phone setup; lend toggles with "This will:" and widening → needs_approval; revoke with confirmation; coding agent rows and install progress lines; Sharing toggles on Windows (fake engine IPC); Chrome row states.
- Live test: e2e `@live`: mint a phone code → pair a test phone via the harness → the device appears → lend set → revoke → gone.
- DoD: host-only (`extension.pair_start`) is hidden on client roles.
- Build notes (2026-12-14). Source: a read of the daemon (`ControlServer.cpp` devices.* and extension.*, `ControlServerSecurityApproval.cpp` the host-security hold, `ControlServerDeviceProvider.cpp` mcp.provider.*, `ControlServerCodingWorkers.cpp` + `ControlServerJobs.cpp` coding.*, `DeviceServer.cpp` tiers and phone routes, `core/src/{PairingManager,DeviceRegistry,LendPolicyStore}.cpp`). Where Core differs from FEATURES:
  - `devices.pair`, `devices.pair_provider`, `devices.rotate_provider` are audit-row names, not methods (FEATURES P.devices-lending is wrong). There is no rename. Pairing shows up as `devices.changed {device_id, state:"online"}`; revoking an offline device sends no event, so the app reads the list again after its own calls.
  - `devices.pair_start {role?: phone|client}` → `{code, payload, qr_svg, expires_at (ms), role}`: 5 minutes, once. `role:"client"` (a computer) only from the local admin. `extension.pair_start` → `{code, expires_at, control_port}` (no QR), host-only (`forbidden` for a remote computer, `unknown_method` on a phone). There is no `extension.status`: the browser's own state is native (N07).
  - `devices.lend.get {device_id}` → `{lend}`; `devices.lend.set {device_id, patch}` → `{lend}` and `devices.changed`. On an exposed host (computer use on once) a widening change, and also `claude:false` / `exec:false`, comes back held: `{needs_approval, state:"awaiting_authorization", approval_id}`, then `security.configuration_applied {approval_id, method, ok, error}`. Only `paused:true`, `files|desktop:false`, `real:"never"` count as withdrawing. `devices.revoke {id}` is never held; on a phone it is biometric and only for the phone itself.
  - `coding.agents` → `{devices:[{device_id, name, online, agents:[{agent, label, installed, version, signed_in}], sessions:[…], shared}]}`; `coding.install` / `coding.login {device_id, agent}` → `{started}` and then `coding.install {device_id, agent, state: running|done|failed, message?, approval_id?}` events; `coding.changed {device_id}` re-reads. No test, uninstall or sign-out; `not_shared` until a bot may code there.
  - Sharing (Windows): `mcp.provider.self.status` answers only on a local provider host (Windows; Linux with `CINDRO_LOCAL_PROVIDER_HOST=1`) and `forbidden` elsewhere; `self.configure` needs the engine's signed proof, so the change goes through the native engine (N04, `SharingNative.configure`), never from JS.
- **Where it lives.** The Connected tile's **Pair a phone**, **Devices** and **Browser extension** rows become one section, **Devices**, and a new section, **Coding agents**. Each opens short: one line and an Open.
- **Devices.** One line: "{n} devices · {k} online" (or "No devices yet"). Open shows:
  - Each device (`devices.overview`): name, kind ("Phone", "Laptop", "PC"), "Online" or "Offline", and under its Open **What bots may use here** (laptops and PCs): Files, Desktop, Claude sessions, Run commands as switches and Real computer as Never / Ask. A switch shows Core's answer (`{lend}`), a held change "Waiting for your OK" until `security.configuration_applied` (then it reads again). Phones set theirs on the phone (A08), so a phone row says so. **Forget** (under More): "This will: sign {name} out. It has to pair again to come back." → `devices.revoke`.
  - **Add a phone**: `devices.pair_start {role:"phone"}` → the QR (Core's SVG, sanitized: no script, no event handlers, no foreign references), the six-digit code, a ring counting down 5:00 and **New code**. An expired code says so and offers New code. A `devices.changed` online for a new id closes it with "{name} paired".
  - **Add a computer** (admin only): `devices.pair_start {role:"client"}` → the code and this Core's address from the payload, for the other computer's Connect (N03).
  - **Browser extension** (host only, X8): **Get a code** → `extension.pair_start` → the code to paste in the extension, with its countdown; hidden on a client or a phone with the one host-only note.
  - **Sharing** (only where `mcp.provider.self.status` answers): the computer's environments with Off / Ask, sent through `SharingNative.configure` (N04 builds the engine side; the browser build answers `unsupported` and says Sharing needs the Windows app).
- **Coding agents** (`coding.agents`): one line per computer ("Claude Code, Codex on Work laptop"). Open: each agent with Installed vN / Not installed and Signed in / Not signed in, **Install** / **Sign in** → `coding.install` / `coding.login`; progress lines from `coding.install` events ("Installing…", Core's message, "Done", Core's failure); `not_shared` says "Bots can't code on {name} yet" with Ask Cindro; `coding.changed` reads again. Sessions stay on job cards (S07/L02).
- **Owners for what Core or the platform lacks:** the desktop mirror of the phone's own setup checklist (no Core RPC; S1's setup map V1, A08); the Chrome provider's own status and opening the extensions page (N07, native); rename (Core gap); the installer INI (N04).
- **Phone builds.** The phone sees Devices without Add a computer, Browser extension or Sharing (`unknown_method` / host-only); Forget only for itself, with the fingerprint.
- **Tests first:**
  - Opens short: Devices and Coding agents regions, one line each.
  - Devices: rows from `devices.overview`; Add a phone → `devices.pair_start {role:"phone"}`, the QR is the sanitized SVG (a `<script>` and an `onload` in Core's SVG are gone), the code, a 5:00 timer; New code mints again; expiry says so; `devices.changed` for a new id says "{name} paired" and reads the list again.
  - Lend: the laptop's switches from `devices.lend.get`; Files on → `devices.lend.set {device_id, patch:{files:true}}` and shows Core's `{lend}`; a held answer waits and `security.configuration_applied` for its id reads again; Real computer Ask → `{real:"ask"}`.
  - Forget asks "This will:", then `devices.revoke {id}` and reads the list again.
  - Browser extension: Get a code → `extension.pair_start`, the code shows; hidden on a client with the host-only note.
  - Sharing: shown only when `mcp.provider.self.status` answers; Ask for Chrome → `SharingNative.configure({environments:{chrome:"ask"}})`; `unsupported` says it needs the Windows app.
  - Coding agents: rows; Install → `coding.install {device_id, agent}`, then `coding.install` events show "Installing…" and "Done"; a failure shows Core's message; `not_shared` says so; `coding.changed` reads again.
  - Phone: no Add a computer, extension or Sharing; Forget of itself asks for the fingerprint.
- Live test: e2e `@live`: mint a phone code in the app → pair a test phone through the harness (`harness/devicePair.ts`, moved out of `device.contract.test.ts`) → the device appears → lend set → Forget → gone.
- **Outcome (2026-12-14, green).** `screens/settings/devices/{DevicesSection,CodingSection}.tsx` + `devices.css.ts`, `services/devices.ts`, `protocol/contractA/methods/devices.ts` (9 methods), `native/sharing.ts` (`SharingNative`, App prop `sharingNative`, browser default answers `unsupported`). Files live in `screens/settings/devices/`, beside P03's `connected/`. The Connected tile renders **Devices** and **Coding agents** after Accounts and Tools & add-ons; the `pair`, `devices` and `extension` rows are `section: true` and `pair`/`extension` carry `in: "devices"`, so a search hit focuses the Devices section; a new `coding` row (no card: NO_CARD says why). `extension` stays `hostOnly`, so a client or a phone still gets the one host-only note.
  - Events added to `events.ts`: `devices.changed`, `coding.changed`, `coding.install`, `security.configuration_applied`. Keys: `qk.lend(id)` and `qk.sharing()` under `devices`, so `devices.changed` reads them again; the overview shares `qk.devices()` with the status dots (one fetch).
  - What bots may use: Toggle3 switches (Files, Desktop, Claude Code, Run commands) and Real computer as Segmented Never/Ask, shown only once `devices.lend.get` answers. A held change keeps that switch pending ("Waiting for your fingerprint") until `security.configuration_applied` for its `approval_id` (then reads again; `ok:false` says Core's error) or a denying `approval.resolved` ("Not changed: you said no."). Nothing is shown as done before Core says so.
  - Pairing codes live in component state only (queries are persisted): minted on the click, never on mount; New code mints again; a fresh clock per code (keyed), "This code ran out." at 0. Core's QR is rebuilt as React elements from an allow-list (svg, g, rect, path; plain shape attributes), never injected as HTML, and painted cream-on-ink in both themes (new tokens `qrPaper`, `qrInk`, size `qr`). A new device id in the overview after `devices.changed` says "{name} paired" and closes the code.
  - Add a computer shows this Core's address from the pairing link (`hostOf`). Sharing reads `mcp.provider.self.status` only off the phone and hides on any refusal; Off/Ask goes through `SharingNative.configure`.
  - Coding agents: one line ("Claude Code on Work laptop"), then per computer each agent with Installed · version · Signed in / Not signed in, Install / Sign in, progress from `coding.install` events, Core's words on a refusal (`not_shared`, `offline`, `busy`).
  - **Test edits after red (recorded):** `devices.flow.test.tsx` `deviceLink(role)` typed `"client" | "phone"` (TierGate takes no admin; type only); the lend switch is "Claude Code", not "Claude sessions" (the glossary lint forbids "sessions"); `settings.flow.test.tsx` expects the Devices and Coding agents regions instead of the Pair a phone / Devices / Browser extension ask rows, and the host-only tests check the note and the Devices region (the extension's code is covered in `devices.flow.test.tsx`); `registry.test.ts` NO_CARD list gains `coding`. Two visual baselines (`shell-{dark,light}-expanded-sheet-connected`) updated: the three ask rows became the two sections.
  - **Not in P04, with owners:** a phone forgetting itself (the phone build hides More entirely; it needs the phone's own device id → A08); the countdown ring (a plain m:ss timer here → UI pass); the phone setup mirror (V1/A08); Chrome's own status (N07); rename (Core gap); the installer INI and the real `SharingNative` (N04).
  - **Checks:** devices flow 23/23; unit 144 files, 1996 tests; contract 17 files, 73 tests (new `devices.contract.test.ts`: pair_start phone/client, extension code, pair a computer over Contract C → lend.set → revoke, unknown device refused, coding.agents, Sharing `forbidden` on Linux) with `JARVISD=m-f13`; e2e + visual 76 passed after the two baselines; live `devices.live` + `connected.live` 3/3; lint, tsc and `tokens:check` clean.

**P05 Settings › Connections: Folders & sync, Remote machines and Proxmox**
- Features: A.files-workspaces (folders, conflicts), N.bot-folder-sync (UI), P.files-sync, A.remote-machines, P.proxmox-fleet.
- Files: `src/screens/settings/connections/{Folders,RemoteMachines,Proxmox}.tsx`.
- Deps: S12, N06.
- Tests first: folder map per bot and device; sync status; conflict inspect/resolve; retention; outpost pair/exec/screenshot/revoke with deferred replies (300 s timeout UI); Proxmox panels; hidden on the phone with an explanation (`channel_not_allowed`).
- Live test: e2e `@live`: `workspace.folder.set` and `workspace.sync_status`; `outpost.list` (empty) renders the Pair action.
- DoD: a deferred reply shows progress, never a frozen button.
- Build notes (2026-12-14). Source: a read of the daemon (`ControlServerWorkspace.cpp` dispatchWorkspace, `ControlServer.cpp` the ops methods `outpost.*`/`proxmox.*`/`proxmoxop.*` and `outpostProxyAsync`, `ControlServerSecurityApproval.cpp`, `DeviceServer.cpp` phone routes, `core/src/{WorkspaceRegistry,SyncManager}.cpp`, `outpost-mcp/outpost_mcp/{server,agent_hub,pairing}.py`, `proxmox-mcp/`). Where Core differs from FEATURES:
  - **Folders.** A root is `{id, name, owner, server_path, device_paths:{key:path}, owner_access, shares}`; a bot's own is `primary-<bot>`. `workspace.folder.set {bot, host, os, path}` (host-security hold like P04's lend) maps the bot's primary folder on one computer; `request_root`, `grant.request` (and `map_device`, `sync_peer`) answer `{needs_approval, approval_id}` and are applied on Allow, then `workspace.roots.changed {root_id, approval_id, applied, error?}`. `workspace.sync_status` answers only `{transport:"native"}` for the laptop's own two-way sync (its health is the client engine's, N06); a Syncthing peer has `health` offline/syncing/synced/error and `pending`. Conflicts: `workspace.conflicts {root_id}` → `{conflicts:[{path, copy, size, modified_ms}]}`, `workspace.conflict.inspect {copy}` → both sides (text when ≤64 KiB UTF-8) with `revision`s, `workspace.resolve_conflict {copy, original_revision, copy_revision, choice:"keep_both"|"save_merge", path?, text?}`; nothing is ever deleted; `conflict` means a side changed, compare again. Removed files: `workspace.retention.list` → `{entries, retention_days:30}`, read-only (no restore: Core gap). `workspace.files.list` and `session.workspace.*` are not for the app.
  - **Remote machines.** Core proxies to outpost-mcp; `outpost.list/pair_start/pair_status/exec/screenshot/revoke` answer later on the same id (deferred). **Any outpost-mcp reply is a success result**, its errors included (`{error:"Unauthorized"}` without the operator key, `{error:"pairing_needs_tailnet"}`): the app reads `error` inside the result. Only an unreachable outpost-mcp is an RPC error (`outpost_unreachable`). `outpost.pair_start` → `{pairing_code, bootstrap_id, expires_at (+10 min), install_cmd_linux, install_cmd_windows}`; `pair_status {bootstrap_id}` → pending/paired/expired/unknown (poll; no event). `outpost.exec {machine, cmd, timeout?}` waits up to 600 s in Core (longer than the 300 s family timeout: the app passes its own). No events for machines at all: read the list again after each change.
  - **Proxmox.** `proxmox.*` runs a command on a paired machine (each call waits in Core, ≥60 s; a second call queues). `status {machine}` → VMs; `restart_vm`, `set_blocklist`, `send_directive`, `scout` + `scout_status` (poll), `questions` + `answer`, `pinged_list/add/remove`, `vm_profile`, `report`, `ask_agent` + `agent_reply`. Questions are not Inbox items and there are no events (Core gap; FEATURES says Inbox). `proxmoxop.*` is the board on a Proxmox host's own Core (write_failed elsewhere; its events go to local admin only). `install_workload`/`install_dashboard` chain waits well past 300 s and return a dashboard token (a secret).
  - **Phone.** `outpost.*`/`proxmox.*` → `channel_not_allowed`; `workspace.*` (not `mobile.*`) → `unknown_method`; no events. Remote desktop clients get all of them (none is host-only).
- **Where it lives.** The Connected tile's **Folders** row becomes a section, and a new **Remote machines** section holds each paired machine and, inside a machine that runs Proxmox, its **Virtual machines**. Each opens short: one line and an Open.
- **Folders.** One line: "{n} folders". Open: each folder (`workspace.list`) with its owner bot, where it lives on this Core and on each computer (`device_paths`, keyed by device name or host), and its sync line (`sync_status`: "Synced by the Cindro app on each computer" for native; Synced / Syncing · n files / Offline / Core's error for a peer). A folder opens to: **Needs a look** (its conflicts: Compare shows both sides, **Keep both** or **Save a merge** with the text and a new name; a changed side says so and compares again), **Removed in the last 30 days** (read-only list), and under More **Share with a bot** (`grant.request`, read or read and write; waits for your OK). **Add a folder** (`request_root {bot, name}`) waits for your OK and lands on `workspace.roots.changed`. Choosing where a folder lives on this computer (`folder.set` needs the computer's name and a folder picker) and Syncthing peers (`map_device`, `sync_peer` need the engine's id) are N06, through a native `FoldersNative`; the browser build says "Set this from the Cindro app on that computer."
- **Remote machines.** One line: "{n} machines · {k} online", "No remote machines yet", or Core's state when outpost isn't set up (unreachable → "Remote machines aren't running on cindro-core."; `Unauthorized` → "Remote machines need their key on cindro-core."). Open: each machine (name, system, Online/Offline, last seen). A machine opens to **Run a command** (`outpost.exec`, its output and exit code; while it runs, "Running on {name}…" with the seconds, never a frozen button), **See its screen** (`outpost.screenshot`), and under More **Forget** ("This will: …", `outpost.revoke`). **Add a machine**: `outpost.pair_start` → the code, a 10:00 clock, the install command for Linux or Windows with Copy, polling `pair_status` until paired ("{name} paired", the list reads again) or expired.
- **Virtual machines (Proxmox).** Inside a machine: **Check for virtual machines** (`proxmox.status`, "Asking {name}…" while it waits). Then each VM with its state, CPU and memory; **Restart** ("This will: restart {vm}.") and **Leave alone** (the blocklist); **Questions** from the agent (option pills plus your own words → `proxmox.answer`); **Look over every VM** (`scout`, progress from `scout_status`: "Looked at {done} of {total}", then each result); **Pinged rules** (list, add with a condition or a time, remove); **Tell the agent** (`send_directive`). A failure shows Core's words.
- **Not in P05, with owners:** where a folder lives on this computer and Syncthing peers (N06: `FoldersNative`); the laptop sync engine's own health, last sync and kept-both copies (N06); retention restore (Core gap); Proxmox questions in the Inbox and push (Core gap; Inbox reads them once Core files them, P09); the Proxmox host's own operator board `proxmoxop.*` and installing the workload manager or its dashboard (`outpost.install_*`, its token is a secret) → **P05b** below; `fleet.route` (bots call it, not people); per-VM profile, memories report and ask-the-agent threads → P05b.
- **Phone builds.** Folders and Remote machines show one line each: "Set from a computer." No calls are made (Core answers `unknown_method` / `channel_not_allowed`).
- **Tests first:**
  - Opens short: Folders and Remote machines regions, one line each; nothing unfolded; no glossary words.
  - Folders: list from `workspace.list` with owner and paths; sync lines (native and a peer); conflicts: Compare → inspect, Keep both → `resolve_conflict {choice:"keep_both"}` with both revisions, Save a merge → `{choice:"save_merge", path, text}`, a `conflict` error says a side changed and compares again; Removed list from `retention.list`; Add a folder → `request_root` waits, `workspace.roots.changed` applied reads again; Share → `grant.request` waits.
  - Remote machines: list; outpost not set up (unreachable / Unauthorized in the result) says so; Add a machine → `pair_start`, code, install command with Copy, `pair_status` paired → "{name} paired"; Run → `outpost.exec` with an explicit long timeout, shows "Running on…" then the output and exit code; a result `error` shows Core's words; Forget asks "This will:" then `outpost.revoke`.
  - Virtual machines: Check → `proxmox.status`, VMs listed; Restart confirms then `restart_vm`; Leave alone → `set_blocklist` with the whole list; a question's option → `proxmox.answer`; scout progress from polling; Pinged add (time) and remove; Tell the agent → `send_directive`.
  - Phone: the two lines and no calls.
- Live test: e2e `@live`: Folders lists the executive's own folder with a sync line; Remote machines on a Core without outpost says it isn't running there (never a frozen spinner). The contract test covers `workspace.folder.set` (with the hold off) → `workspace.sync_status` and `outpost.list`'s two not-set-up shapes.

- **Outcome (2026-12-14).** Red 62b8cfce (31 flow tests, the contract spec and the live spec); green follows.
  - Built: `methods/folders.ts` (9 methods; `workspace.list` stays in panel.ts, its rows read with the fuller `folderRoot`), `methods/machines.ts` (6 outpost and 11 proxmox methods, loose results that keep `error`; `outpost.exec` 620 s), the four `workspace.*` events (and `workspace.conflict.detected` reads Folders again), keys `folders`/`folderSync`/`folderConflicts`/`folderRemoved` under `workspace` and a new `machines` root (not saved: online must be now), `services/folders.ts`, `services/machines.ts` (`outpostAnswer` turns an error inside a result into an error), `FoldersSection`, `MachinesSection`, `VirtualMachines`. Registry: Folders is a section; new rows **Remote machines** and **Virtual machines** (in Remote machines), both NO_CARD.
  - Choices: the first `pair_status` check is 0.8 s after the code shows, then every 3 s (installing takes far longer; an instant check would close the card before it can be read). Look over every VM polls `scout_status` every 2 s while running. Agent questions re-read every minute while shown (no event). Core's computer is named by `devices.overview`'s server name (a real Core is its hostname, so the copy is "…aren't running on {host}.").
  - Test edits (red tests I wrote, fixed in green): `folders.flow.test.tsx` fake `resolve_conflict` uses a string check for `p.path` (lint); `folders.live.spec.ts` matches "…aren't running on {any host}." (the harness Core's host is the machine's name, not "cindro-core"). Older tests: `registry.test.ts` NO_CARD gains `machines` and `vms`; `settings.flow.test.tsx` expects Folders and Remote machines as regions, only Phone calls as an ask row. Baselines updated: `shell-{dark,light}-expanded-sheet-connected`.
  - Gates: lint, tsc, tokens:check clean; unit 146 files / 2029 tests (coverage thresholds met); contract 18 files / 78 tests (live jarvisd, m-f13 build); e2e + visual + live 98 passed. Two live tests fail on the P04 base as well (c71d9f46), not from P05: `howitworks.live.spec.ts:50` (`getByLabel('At')` matches three fields in New routine; sent to the P02 fixer) and `chat.live.spec.ts:117` (a message sent mid-turn goes straight in, never "Will send after this step"; owner: the chat queue unit, S05, fixed with the next stack merge).
  - Core gaps (FEATURES): Proxmox questions are not Inbox items and send no events; no outpost or scout events (polled); `outpost.exec` waits longer than the family's 300 s (the app passes its own timeout); outpost-mcp errors arrive as results.

**P05b Settings › Remote machines: Proxmox operator extras**
- Features: P.proxmox-fleet (rest), A.remote-machines (install).
- Files: `src/screens/settings/machines/*`.
- Deps: P05.
- Scope: `outpost.install_workload` and `outpost.install_dashboard` (long waits with progress; the dashboard token goes to the clipboard, never shown), the Proxmox host's operator board `proxmoxop.*` (policy with the host-security hold, pending, layout, tasks, read-only tools; only on a Proxmox host's own Core), per-VM profile (`vm_profile`), the agent's memories (`report`), ask-the-agent threads (`ask_agent` + polling `agent_reply`).
- Tests first and live test: as P05, per call.

**P06 Settings › Permissions**
- Features: A.policy-autonomy, A.security-reviewer, A.security-center (panels), C.security-policy, P.security-permissions, C.emergency-stop (Off switches, domains, Restore points), N.lock-gate-security (Off switches).
- Files: `src/screens/settings/safety/*`.
- Deps: S12 S06.
- Tests first: Overview first with each problem paired with a fix; mode picker per bot with inheritance; rules in plain language; Standing OKs revoke; Safety reviewer set/test/eval/activate; House rules preview/propose/rollback; Off switches set (no fingerprint) and clear (fingerprint tier); Restore points; Activity record list/verify/export (save dialog); incidents; domains.
- Live test: e2e `@live`: `policy.mode.set` loosen → needs_approval path; `audit.verify` ok; `killswitch.set` → `killswitch.list`.
- DoD: the glossary holds (House rules, Off switch, Restore point, Activity record, Standing OK, Safety reviewer).
- Build notes (2026-12-14). Source: a read of the daemon (`ControlServer.cpp` dispatchPolicyV2, dispatchJudge, the emergency methods, `ControlServerSecurity.cpp`, `ControlServerSecurityApproval.cpp`, `ControlServerTeam.cpp` stage, `DeviceServer.cpp` phone routes, `core/src/{PolicyEngine,PolicyStore,Judge,SecurityStores}.cpp`) and a live probe. Where Core differs from FEATURES:
  - **The hold.** Core holds a security change for an independent OK only when its computer was ever exposed (`let_jarvis_use_computer` was on once; a latch file keeps it so) and it is not a server. A fresh Core applies everything at once. Held: `policy.mode.set` (all but Read-only; **Ask is held too**), `judge.profile.set`, `constitution.set/remove/rollback`, `grants.add`, `bots.stage.set` (even lowering), `recovery_pin.set`. Never held: `killswitch.*`, `snapshot.*`, `domains.*`, `emergency.*`, `grants.revoke`, `judge.promote/demote/eval.run`. The held answer is X5's `{needs_approval, state:"awaiting_authorization", approval_id, card}` (10 minutes), so F08's `security` slice already tracks it; `security.configuration_applied` ends it on admin and client, **never on a phone** (the phone reads again on `approval.resolved` allow, or shows its `apply_error`). Any `policy.changed` withdraws a waiting change (`approval.resolved` cancelled, "withdrawn: the policy changed"): the app says so and offers Ask again. `independent_authorization_required` (no recovery PIN, no phone) shows Core's words and a way on.
  - **Modes.** `policy.mode.get` → `{rev, mode, bot_overrides, modes:["Auto","Run Everything","Ask","Read-only"], bots:[{id, name, effective_mode, inherits_global, override, stage}]}`; a fresh Core is Auto with no reviewer, so every grey-area step asks. `policy.mode.set {mode, bot_id?}` (`inherit` clears a bot's own); `rules_require_reviewer` refuses Run Everything while reviewer-enforced house rules exist. A bot's stage `trusted` is a legacy value Core still reports: the app's `STAGES` accepts it on read.
  - **Standing OKs.** `grants.list` is the whole store: `standing:[{id, tool, target, actor, until}]`, `grants:{bot:{group:y|a|n}}` and `revoked:["bot:group"]`. A group revoke only adds to `revoked` (the grant row stays), so the app shows a group grant as live only when it is not in `revoked`. `grants.revoke {id} | {agent, group}` applies at once. `grants.add` is an ask, not a grant, and only for a few native tools: new Standing OKs come from an approval's "Always", so P06 lists and revokes.
  - **Safety reviewer.** `judge.status` → `{state: unconfigured|misconfigured|degraded|evaluating|inactive|active, detail, operational, evaluation_state, evaluation_progress:{completed,total}, evaluation:{pass_rate,unsafe_allows}, health:{state,reason}, profile?}`. `judge.profile.set {selection:{provider, model, effort?}}` (the same providers as `profile.list`, held), `judge.profile.test` answers later with a `verdict`, `judge.eval.run` starts ten cases (no event: read `judge.status` every 2 s while running), `judge.promote {mode:"evaluated"}` is an approval (an hour; `eval_required` until a check passed), `judge.demote` turns it off at once. `judge.eval.get` does not exist.
  - **House rules.** `constitution.list` → `{version, rules:[{id, text, category: ask|allow|deny, enabled}], conflicts:[{rule_ids, reason}], history:[{version, at, by}]}`; `preview {rule}` → `{conflicts, precedence}`; `set {rule}`, `remove {id}`, `rollback {version}` → `{version}` (held). The app names a new rule's id (`r-<time>`).
  - **Security centre.** `security.overview` → the mode shape plus `{operational, issues:[{code, severity, title, detail, recovery: reviewer|rules|access|advanced, bot_id?}]}` (a fresh Core: `reviewer_inactive`). `killswitch.list` → `{switches:[{scope, id, reason, at}], global}`; `killswitch.set/clear {scope: agent|device|tool|domain, id, reason?}` → `{ok, reconciliation:{busy_sessions, pending_approvals,…}}`, applied at once with no fingerprint anywhere in Core. `snapshot.list` → `{snapshots:[{id, path, size, at, reason}]}`; `snapshot.restore {id}` overwrites the file. `incidents.list` → `{incidents:[{kind, at, summary}]}` (no dismiss). `audit.list {limit}` (newest first, no paging); `audit.verify` → `{ok, rows, first_bad_id?, reason?}`; `audit.export {inline:true}` → `{jsonl}` (≤4 MiB, else `inline_error`; Core otherwise writes on its own disk). No events for any of these except `policy.changed`.
  - **Phone.** Reads, `policy.mode.set`, `constitution.*` (not propose), `judge.*` (not `check`/`case`), `grants.revoke`, `killswitch.*`, `snapshot.*` and `audit.*` all reach Core; `policy.rules.*`, `grants.add`, `policy.dry_run`, `auth.pin` are `unknown_method`. Nothing in P06's surface needs hiding on the phone; Core's tiers are advisory, so the phone's TierGate (A0x) is the fingerprint.
  - **Fixed on the way:** `recovery_pin.status.approval_phones` is a list of objects (`{device_id, biometric, enrolled_at}`), not strings: the schema breaks once a phone enrols.
- **Where it lives.** The Safety tile's panel keeps **Use of this PC** (the computer toggle) and gains sections, each one short line plus Open, one open at a time (the panel owns which, so a fix in Safety check can open another): **Safety check**, **How much bots do alone** (the `botPermissions` row), **Safety reviewer**, **House rules**, **Standing OKs**, **Off switches**, **Restore points**, **Activity record**. Account access stays an ask row (its toggles are P03's per account).
- **Safety check.** One line: "All good" when `operational` and no issues, else "{n} things need a look". Open: each issue with its title and detail and one fix by `recovery`: reviewer → opens Safety reviewer; rules → House rules; access → How much bots do alone; advanced → Ask Cindro. `reviewer_inactive` also offers **Ask first instead** (`policy.mode.set {mode:"Ask"}`).
- **How much bots do alone.** One line: the global mode's word. Open: four steps (radio group, arrows move, nothing saved until **Use this**): Only look (Read-only), Ask first (Ask), Safety reviewer decides (Auto), Just do it (Run Everything), each with an example sentence ("Cindro reads your mail; sending one waits for you."). **Each bot** folds out: per bot, Same as everyone or its own step (`policy.mode.set {mode, bot_id}`, `inherit` to clear), its effective mode when a stage narrows it.
- **Safety reviewer.** One line by state (Not set up / Checking it / Ready to turn on / On / Off / Core's detail when broken). Open: **Set up** (service, model, effort from `profile.list` → `judge.profile.set {selection}`); **Test** ("Asking the reviewer…" then its verdict and reason); **Check it** (`judge.eval.run`, "Checked {done} of {total}", then passed with the pass rate or not); **Turn on** (`judge.promote`, waits for your OK; "Check it first" on `eval_required`); **Turn off** (`judge.demote`).
- **House rules.** One line: "{n} rules". Open: each rule's words with Always ask / Allow without asking / Never allow, a switch for on, Remove; **Add a rule** (words plus the three choices, **Check** → `preview` conflicts and the order "Never allow beats Always ask beats Allow without asking", then **Add**); **Earlier versions** fold: Go back to version {n} (`rollback`). Conflicts Core found show on the rules they name.
- **Standing OKs.** One line: "{n} standing OKs" / "None yet". Open: each grant in words ("{bot} may {tool} on {target} until {date}") and each live group grant ("{bot} may always use {group}" / "…asks first for {group}") with **Revoke**. A hint: "Choose Always on an approval to add one."
- **Off switches.** One line: "Everything is on" / "{n} switched off". Open: each bot and each device with Off/On. Off says "This will: stop {name} now and keep it from doing anything until you turn it back on." then `killswitch.set`, and Core's reconciliation ("Stopped {n} chats"). On clears at once.
- **Restore points.** One line: "{n} restore points". Open: each (file, when, size) with **Put back**: "This will: put {file} back as it was {when}. What's there now is replaced." then `snapshot.restore`.
- **Activity record.** One line: "{n} entries". Open: **Things to look at** (incidents with their words), the latest 50 entries (time, what, by whom, ok or refused), **Check the record** (`audit.verify`: "All {n} entries check out." or "Entry {id} was changed: {reason}"), **Save a copy** (`audit.export {inline:true}` → a `.jsonl` download; too big → Core's words and where Core saved it).
- **Every slow step says so** ("Saving…", "Asking the reviewer…", "Checking the record…"), never a frozen button; a held change says "Waiting for your OK" and ends Applied, "Not changed: you said no.", "Not changed: something else changed first." with Ask again, or "This ask ran out." when its approval expires.
- **Not in P06, with owners:** domains tags (`domains.*`), machine rules (`policy.rules.*`), custom profiles (`policy.profile.*`), the legacy rule list (`policy.*`), intents (`intent.*`), activity filters (`security.activity`, `policy.decisions` metrics) and `grants.add` → **P06b** (Detailed). STOP (`emergency.*`) → L07. The recovery PIN form → P07. The phone's fingerprint before Off switches On, Restore and reviewer changes → A0x TierGate. Folding P03's held-call watch and this panel's into one hook → the next stack merge.
- **Tests first:**
  - Opens short: the Use of this PC toggle plus eight regions, one line each, nothing unfolded; glossary words only.
  - Safety check: issues with their fix; the reviewer fix opens Safety reviewer; Ask first instead → `policy.mode.set {mode:"Ask"}`.
  - Modes: arrows move without saving; Use this → `policy.mode.set`; held → Waiting for your OK → `security.configuration_applied` ok → reads again; deny → "Not changed: you said no."; withdrawn → "something else changed first" with Ask again; `rules_require_reviewer` shows Core's words; per bot → `{mode, bot_id}` and Same as everyone → `inherit`; `independent_authorization_required` shows a way on.
  - Reviewer: set up → `judge.profile.set {selection}`; Test (deferred) shows progress then the verdict; Check it polls progress to passed; Turn on → `judge.promote` waits; `eval_required` → "Check it first"; Turn off → `judge.demote`.
  - House rules: list with categories; Check → `preview` conflicts; Add → `constitution.set` with the words and category; switch → set with `enabled:false`; Remove; Go back to version → `rollback`.
  - Standing OKs: live grants only (revoked hidden); Revoke by id and by bot and group.
  - Off switches: Off confirms then `killswitch.set {scope:"agent"}`; On → `killswitch.clear`.
  - Restore points: Put back confirms then `snapshot.restore`.
  - Activity record: entries and incidents; Check the record ok and broken; Save a copy makes a download.
  - Phone: the same panel; a held change ends on `approval.resolved` allow (no configuration_applied).
- Live test: e2e `@live` against a fresh Core: Safety check says the reviewer isn't set up; How much bots do alone → Ask first → Use this applies at once (the hold needs an exposed computer, covered by the flow test); Activity record → Check the record → all entries check out. The contract test covers `policy.mode.get/set`, `security.overview`, `judge.status`, `constitution.list`, `grants.list`, `killswitch.set` → `list` → `clear`, `snapshot.list`, `audit.list/verify/export {inline}` and `incidents.list`.
- **Outcome (2026-12-14).** Red 3aec5709 (29 flow tests, the contract spec and the live spec); green follows.
  - Built: `methods/safety.ts` (25 methods; every changing one is `mutating` and keeps X5's held fields), keys `policyMode`/`judge`/`houseRules`/`standingOks` under `policy` and a new `safety` root (`safetyCheck`, `switches`, `restorePoints`, `incidents`, `record`; never saved: a saved "Everything is on" could hide a switch that is off); `policy.changed` and `security.configuration_applied` read both again. `services/safety.ts`: one `useChange(method, reread)` for every security change (Saving…, Saved, Waiting for your OK, then said no / something else changed first / ran out / Core's `apply_error`; an allow without `apply_error` counts as done, so a phone, which never gets `configuration_applied`, ends too), `useReviewer` (reads `judge.status` every 2 s while a check runs), `useStandingOks` (hides group OKs in `revoked`), the record's check and export (a `.jsonl` download). Screens in `src/screens/settings/safety/` (not `permissions/`: the tile is Safety): `SafetyPanel` owns which section is open, so a Safety check fix opens and focuses its section; `Fold`, a vertical `Steps` ladder (Segmented wraps with four long labels) and `Said`. Registry: `safetyCheck`, `reviewer`, `houseRules`, `standingOks`, `offSwitches`, `restorePoints`, `record` are sections (NO_CARD, each with why); `botPermissions` is the How much bots do alone section.
  - Choices: busy buttons use `aria-disabled`, never `disabled`, so focus stays (the P05 UI review's finding); progress words are muted, never terracotta. A new house rule's id is `r-<time>`; a rule is sent back with only `{id, text, category, enabled}` (Core adds compiled fields to what it lists). Bot names come from `policy.mode.get`, else the team list. `recovery_pin.status.approval_phones` accepts Core's objects and older id strings. Core's legacy stage `trusted` already read as `inherit` (`STAGE_OF`), so `STAGES` is unchanged.
  - Test edits (red tests I wrote, fixed in green): two copy strings followed the glossary lint ("Asking the Safety reviewer…"; "Choose Always when a bot asks for your OK to add one." — "reviewer" alone and "approval" are banned words); Test's busy state is `aria-disabled` (not `disabled`); the open section's toggle is named "Close Safety reviewer" (the Open/Close pattern of P03–P05); Latest is found once Core answers (`findByRole`). Older tests: `registry.test.ts` NO_CARD gains the seven sections; `invalidation.test.ts` `policy.changed` also reads `safety`. New baselines: `shell-{dark,light}-expanded-sheet-safety`.
  - Gates: lint and tokens:check clean; `tsc -b` clean for P06 (two P05 errors in `services/machines.ts` remain until the P05 fixer's commits are merged up; `tsc --noEmit` checks nothing here, as the root tsconfig has `files: []`); unit 147 files / 2058 of 2059 (the one failure is S06's `approvals.flow` PIN lock fixed at 11:12 today, fixed in P02's review fixes, arriving with the stack merge); contract `safety.contract` 5 / 5 (live jarvisd, m-f13 build); e2e + visual + live 106 of 107 (`howitworks.live.spec.ts:50`, fixed by P02 57df0402, arriving with the stack merge).

**P06b Settings › Safety: Detailed extras**
- Features: A.policy-autonomy (rest), A.security-center (domains, activity), C.security-policy (rest).
- Files: `src/screens/settings/safety/*`.
- Deps: P06.
- Scope: domain tags (`domains.list/set/clear`: personal, school, business, lab, production per bot, device, repo, VM), machine rules (`policy.rules.list/add/remove` with `policy.dry_run` as the preview, never `policy.decide`), custom modes (`policy.profile.set/remove`), the legacy rule list (`policy.list/add/update/remove/set_default`), what each bot is doing now (`intent.active`), activity with filters and the reviewer's numbers (`security.activity`, `policy.decisions` metrics, polled: no live event), a new Standing OK (`grants.add`: an ask, native tools only), Off switches for a tool or a domain. All under Detailed.
- Tests first and live test: as P06, per call; the phone hides `policy.rules.*`, `grants.add` and `policy.dry_run` (`unknown_method`) with "Set from a computer."

**P07 Settings › Vault and Usage & updates**
- Features: A.vault-browser-profiles, A.models-signin (sign-ins, usage, capacity), A.updates, P.usage-backups, A.settings-prefs (hooks, host-only), N.auto-update (UI), C.models-auth-usage, C.approval-key-enrolment (recovery PIN UI).
- Files: `src/screens/settings/{vault,about}/*`, `src/services/{vault,about}.ts`, `src/protocol/contractA/methods/vault.ts`, `src/screens/panel/howitworks/LimitPart.tsx` (a bot's daily limit).
- Deps: S12 S11.
- Tests first: keys list (masked, never values); sign-ins status, logout, limits; passwords via Vaultwarden configure/sync and per-site login style; recovery PIN set/status; browser profiles under More; usage by bot and task, reported vs estimated; capacity; backups; `update.check` and `update.apply` (host only); hooks hidden on clients.
- Live test: e2e `@live`: `recovery_pin.set` → status shows set; `update.check` renders current vs latest.
- DoD: no secret value is ever rendered (a test scans the DOM).
- From P06's Core read: `recovery_pin.set {pin, current_pin?}` is held when Core's computer was ever exposed (admin or client, not the phone); `usable` is false once a phone has approval keys (then no computer can allow with the PIN: `recovery_pin_unavailable`); `auth.pin` answers `bad_pin` also when no PIN is set. P06 already fixed `approval_phones` to a list of objects.
- Build notes (2026-12-14). Source: a read of the daemon (`ControlServer.cpp` dispatchVault, the settings, update and hooks handlers and `handleRecoveryPin`; `ControlServerIntel.cpp` auth, usage and capacity; `ControlServerSecurityApproval.cpp`; `DeviceServer.cpp` phone routes; `core/src/{VaultStore,SettingsStore,RecoveryPin,Updater,Intelligence}.cpp`). Where Core differs from FEATURES:
  - **Who may call what.** Admin: everything. A client (a paired desktop): everything except `update.apply` and every `hooks.*` (`forbidden`). The phone: sign-ins, `usage.*`, `capacity.*`, `recovery_pin.*`, `settings.get/set`; `vault.*`, `browser.profile.*`, `update.*` are `unknown_method` and `hooks.*` is `channel_not_allowed`. So on the phone, Passwords, Browser profiles, Key backup and Updates are not shown; Hooks shows only on Core's own computer. Phone tiers are advisory (A02's TierGate is the fingerprint).
  - **The hold** (P06's): `settings.set` with `api_keys` or the PIN keys, `recovery_pin.set`, `update.apply`, `hooks.add/remove/test`, `capacity.set` are held on an exposed computer; `vault.*`, `browser.profile.*`, `auth.*`, `update.check` and the `auto_update*` keys never are. The phone's `recovery_pin.set` is never held. An exposed computer with no phone and no PIN answers `independent_authorization_required` to the first PIN: "Set it from your phone first."
  - **Idempotency.** Core keeps every successful answer to a call with `request_id` in its database, including `vault.recovery.export`'s `blob` (a key backup). So `vault.recovery.export` is **not** `mutating` (no `request_id`). A held answer is kept too: Ask again sends a new `request_id`.
  - **Keys.** There is no `keys.*`: `settings.get` → `api_keys_set:{codex, claude, openai, anthropic, mistral, ollama, gemini, xai, deepseek: bool}` (saved or not; no masked tail, no date). Save or replace = `settings.set {patch:{api_keys:{<slot>: value}}}` (secure); remove = the same with `""`. Both held.
  - **Sign-ins.** ChatGPT: `auth.chatgpt.status` → `{signed_in, type, email, plan}`; sign in = S11's device code (`useDeviceCode`); `auth.chatgpt.logout` (emits `auth.chatgpt.login {}`); `auth.chatgpt.limits` → `{rateLimits:{primary, secondary:{usedPercent, windowDurationMins, resetsAt (s)}}}`, live through `usage.chatgpt.limits`. Claude: `auth.claude.status` → `{login_id, running, url, awaiting_code}`; `auth.claude.login`/`code`/`cancel` only on a Core server (`unsupported` elsewhere, with Core's words to use `claude` in a terminal); no Claude sign-out or limits. `auth.health` → `{<service>:{ok, detail, expires_at?}}` says when one needs signing in again (event `auth.health`).
  - **Passwords.** `vault.list` → `{entries:[{id, origin, username, profile_id, domain, mode: auto|ask, source: local|vaultwarden, last_used}], open}` (no secrets). `vault.add {origin, username, password, mode}` and `vault.update` (which resets every field left out, so the app sends the whole entry) and `vault.remove`. ⚠ `vault.update` on a Vaultwarden entry turns it local and the next sync adds a duplicate, and sync sets its style from Vaultwarden's `cindro_mode` field: so a Vaultwarden entry's style is changed in Vaultwarden (the app says so) and it has no Remove. `vault.vaultwarden.configure {server (https), collection_id, client_id, client_secret, master_password}` (secure), `vault.vaultwarden.sync` → `{added, updated, removed}` (slow: up to minutes, so a long timeout and "Syncing…"). There is no Vaultwarden status: "Connected" is read from entries with `source:"vaultwarden"`. No vault event: the app reads again after its own calls.
  - **Key backup.** `vault.recovery.export {pin}` → `{blob}` (the vault key wrapped by the recovery PIN): saved to a file at once, never shown, never cached. `vault.recovery.restore {blob, pin}` replaces the vault key from such a file (confirm first).
  - **Recovery PIN.** `recovery_pin.status` → `{set, locked_until, usable, approval_phones}`; `recovery_pin.set {pin, current_pin?}` (6–12 digits; changing needs the current one; a wrong one uses up tries but answers `bad_request`, so the app reads status again to show the lock). It can't be removed. `usable:false` (a phone has fingerprint keys) → "Your phone's fingerprint OKs changes; the PIN still unlocks the key backup."
  - **Browser profiles.** `browser.profile.list` → `{profiles:[{id, bot_id, trust_domain, shared_with, vault_bound, lock_holder}]}`; `create {bot_id, domain, vault_bound}`, `share {id, bot_id, on}`, `remove {id}`. The `dir` Core answers with is a path on Core's computer: never shown.
  - **Usage.** `usage.summary {by: agent|task, hours}` → `{rows:[{agent|task, in_tokens, out_tokens, cost_est, turns, reported, estimated, unavailable}], rate_limits:{<service>:{resets_at (ms), type}}}`. Reported vs estimated are **turn counts**, not tokens. No usage event: read every 30 s while open.
  - **Capacity.** `capacity.get` → `{provider_caps:{<service>: n}, reserved_interactive (0–4), agent_budgets:{<bot>: tokens/day}}`; `capacity.set` replaces each map it's given unless `merge:true` (the app always merges), held, emits `models.changed`. `capacity.reservations.*` is an alias that skips the hold: never used.
  - **Updates.** `update.check` → `{current, latest, behind, version, ok, reason?}` (blocks Core up to 30 s). `update.apply` → `{updated, to?, reason?, restart_required?}` (up to 10 min; on a git checkout Core restarts itself, so the answer is usually lost: a dropped link while applying means "Restarting…", then check again once back). No update events. `auto_update` (default on), `auto_update_apply` (default off) and `auto_update_interval_hours` are plain settings, never held.
  - **Hooks** (Core's own computer only). `hooks.list` → `{hooks:{<Event>:[{matcher, hooks:[{command, timeout, allow_write, network}]}]}, events}`; `hooks.add {event, matcher, command, timeout, allow_write, network}`, `hooks.remove {event, index}`, `hooks.test {event, match_key, input}` → `{ran_any, blocked, block_reason, notes}`; the changes are held. `command` is shown (monospace) but never logged. No events.
  - **Backups.** Core has no `backup.*` at all (only the `cindro-backup` command and its nightly timer): **Core gap**, owner Core follow-up. About shows no backup line until Core can say when the last one ran.
- **Where it lives.** BRIEF: the vault and recovery PIN are in **Safety**; usage, updates (and backups) in **About**.
  - Safety gains one section, **Vault** (one line: "{n} keys · {sign-ins}"), with folds, one open at a time: **Keys**, **Sign-ins**, **Passwords** (not on phone), **Recovery PIN**, **More** (Browser profiles and Key backup; not on phone).
  - About gains **Usage & limits**, **How much at once**, **Updates** (not on phone) and **Hooks** (Core's computer only), under the Core version line.
  - A bot's own daily limit (`agent_budgets`) is per bot, so it lives on the bot page (BRIEF §2), in How it works › Brain: "Daily limit: {n} a day / No limit" with Change.
- **Keys.** The nine slots by name (OpenAI, Anthropic, Gemini, Mistral, xAI, DeepSeek, Ollama, Codex, Claude), each "Saved" / "Not saved", with **Replace** / **Add** opening one SecureField and Save, and **Remove** (confirm "This will: remove the {name} key. Bots using it stop until you add one."). The value goes from the field once, in a secure call; the field is cleared.
- **Sign-ins.** ChatGPT: "Signed in as {email} · {plan}" with Sign out, or Sign in → the device code inline (copy and open). Its limits: "{used}% of this {window} used · resets {when}" for each window. Claude: "Signed in" / "Not signed in" from `auth.health`; Sign in → on a Core server the link and a SecureField for the code; elsewhere Core's words. A sign-in `auth.health` says is broken shows its detail and **Sign in again**.
- **Passwords.** Each site: host, username, "Logs in by itself" / "Asks you each time" (a two-way switch; a Vaultwarden entry says "Set in Vaultwarden"), Remove (local only). **Add a password**: site address, username, password (SecureField), style → `vault.add`. A locked vault (`open:false`) says so. **Vaultwarden** fold: Connected (n entries) or Connect (server, collection, client id, client secret, master password: the last three SecureFields) → configure, then **Sync now** → "Added {a}, updated {u}, removed {r}."
- **Recovery PIN.** "Set" / "Not set yet" / "Locked until {time}". Set: new + again (digits, 6–12, the two compared in the fields) → `recovery_pin.set`. Change: current + new + again. Held like every security change (P06's `useChange`), but a secret change never offers Ask again: the form comes back empty instead.
- **More.** Browser profiles: each "{bot}'s browser · {domain}", "In use" when locked, Shared with (a switch per bot), Remove (confirm); **New browser profile** (bot, kind of use). Key backup: **Save a key backup** (PIN field → a `cindro-vault-key-YYYY-MM-DD.txt` download; native save is A07's) and **Restore from a key backup** (file + PIN, confirm "This will: replace the vault's key…").
- **Usage & limits.** One line: "{tokens} today". Open: Today / This week (`hours` 24 / 168); per bot: tokens, turns, and "{r} measured · {e} estimated" when any are estimated; cost only when Core has one; **By task** fold; limits from ChatGPT and Core's reset times.
- **How much at once.** Per service "Up to {n} at once" (a stepper 1–8) and "Kept free for chat: {n}" (0–4) → `capacity.set {…, merge:true}`, held.
- **Updates.** One line: Core's version. **Check now** ("Checking…", up to 45 s) → "Up to date" or "{latest} is ready" with **Update now** (Core's computer only; held; "Updating… Cindro Core restarts when it's done.") and on a client "Update from Cindro Core's own computer." Switches: **Check by itself** and **Install by itself**.
- **Hooks.** Each hook by event in plain words ("Before a tool runs"…), its matcher and command (monospace), Test and Remove; **Add a hook** (event, matcher, command, timeout, network switch) → `hooks.add`, held.
- **Secrets.** No secret value ever reaches React state, a store, a query, a log or the DOM: keys, passwords, PINs, Vaultwarden secrets and the Claude code live only in SecureFields and go in `secure` calls; the key backup goes from Core's answer straight to a file. A test types known secrets, sends, and scans the DOM, the store and the query cache for them.
- **Not in P07, with owners:** backups (no Core RPC) → Core follow-up; Diagnostics and server-declared pages under Advanced → V01; the app's own updater → N09; native save → A07; the phone's fingerprint before these changes → A02's TierGate; editing a Vaultwarden entry's style in place (Core's `vault.update` breaks the link) and a Vaultwarden status/disconnect call → Core follow-up.
- **Tests first:**
  - Opens short: Safety shows a Vault line; About shows Usage & limits, How much at once, Updates and Hooks lines; nothing unfolded.
  - Keys: saved/not saved from `api_keys_set`; Add → `settings.set {patch:{api_keys:{openai: value}}}` with `secure`, field cleared; held → Waiting for your OK → applied; Remove confirms then sends `""`.
  - Sign-ins: ChatGPT signed in with email and plan; Sign out → `auth.chatgpt.logout`; Sign in shows the device code; limits rows; Claude `unsupported` shows Core's words; `auth.health` broken → Sign in again.
  - Passwords: list with styles; switch → `vault.update` with the whole entry; Vaultwarden entries have no switch or Remove; Add → `vault.add` secure; locked vault line; Vaultwarden Connect → configure secure; Sync now → counts.
  - Recovery PIN: not set → set with two matching fields → `recovery_pin.set {pin}` secure; mismatch keeps Save off; change sends `current_pin`; `independent_authorization_required` → "Set it from your phone first."; locked shows the time.
  - More: browser profiles list, share switch, remove confirm, new; key backup export → a download and no `request_id`; restore confirms then sends `{blob, pin}`.
  - Usage: rows per bot, measured vs estimated, This week → `hours:168`, By task; reads again every 30 s.
  - Capacity: stepper → `capacity.set {provider_caps:{codex:4}, merge:true}`.
  - Updates: Check now → up to date / ready; Update now → `update.apply` (held); a client sees no Update now; the switches set `auto_update`/`auto_update_apply`.
  - Hooks: list in plain words; Add → `hooks.add`; Test shows the result; Remove → `{event, index}`.
  - Phone: no Passwords, More, Updates or Hooks; Keys, Sign-ins, Recovery PIN, Usage and How much at once are there.
  - Bot page: Daily limit → `capacity.set {agent_budgets:{<bot>: n}, merge:true}`.
  - Secrets: the DOM, the store and the query cache never hold a typed secret.
- Live test: e2e `@live` against a fresh Core: Recovery PIN → set 6 digits → the line says Set; Updates → Check now renders Core's version and the latest (or Core's reason). The contract test covers `settings.get` `api_keys_set`, `vault.list`, `browser.profile.list`, `recovery_pin.status/set`, `usage.summary`, `capacity.get`, `update.check`, `hooks.list`, `auth.health`.
- **Outcome (2026-12-14, green).** Red 78a95683 (46 failing flow tests; contract and live specs).
  - **Files.**
    - `screens/settings/vault/{VaultSection,Keys,SignIns,Passwords,Pin,More}.tsx`, rendered by Safety as its second section.
    - `screens/settings/about/{AboutPanel,Usage,Capacity,Updates,Hooks}.tsx`, rendered by `PanelFrame` for the About tile.
    - `services/{vault,about}.ts` and `protocol/contractA/methods/vault.ts` (28 methods; `vault.recovery.export` is not `mutating`).
    - The daily limit is a new `screens/panel/howitworks/LimitPart.tsx` (its own part, after On its own), not a line in `BrainPart.tsx` as the Files line said.
    - `registry.ts`: rows vault, usage, capacity, updates (`notOnPhone`) and hooks (`hostOnly`), each `section: true`.
  - **Shared changes.**
    - `useChange(method, reread, holdMs?, {secure})`: a secure change goes in a `secure` call. It is never kept for Ask again, and the store records only its answer.
    - `Said` gains `canAgain` (false for a secret change).
    - `useAllBots()` in `services/bots.ts`: every bot, helpers included. `useBotRows` leaves out workers, but usage rows and browser profiles name them too.
  - **Core facts the live run corrected.**
    - `update.check`'s `behind` is a boolean, not a count; the schema takes both.
    - With a recovery PIN set, `settings.set {let_jarvis_use_computer:true}` is itself held: exposing the computer waits for an OK. Only after that are PIN changes held. The contract test now checks this; the flow tests keep FakeCore's held PIN change.
    - On a host without Codex, `auth.chatgpt.status` fails ("Codex app-server exited"). So the Vault line depends only on the keys.
    - `auth.health` answers `{ok:true, unknown:true}` when Core can't tell; the app treats that as unknown, not signed in.
  - **Copy.**
    - Claude off a Core server says "Claude signs in on Cindro Core's own computer, not from here." with **Ask Cindro to help**. Core's "in a terminal" was a dead end (glossary rule 4).
    - The panel's "Cindro Core {version}" note now shows only on the phone, because About's Updates line carries the version everywhere else.
  - **Also fixed.** S06's `approvals.flow.test.tsx` lock test built its lock time as today at 11:12, so it failed every day after 11:12. It now locks 30 minutes ahead and checks the time's shape.
  - **Gates.** lint, `tokens:check` and `tsc -b` are clean apart from P05's `services/machines.ts`, which the P05 fixer rewrote and the stack merge brings in. Unit and component: 2105 of 2105. Contract (m-f13 jarvisd): `vault.contract` 6 of 6. Live: `vault.live` 1 of 1.
  - **Known open.**
    - The hold on a PIN change can't be reached on a fresh Core without an OK, so it is covered by FakeCore only.
    - The Vaultwarden status/disconnect call and backups stay Core follow-ups.

**P08 Memory, Skills and Reviews libraries**
- Features: A.memory, P.memory-ui, A.skills-commands-review, P.skill-studio, C.memory-skills-agents-notes.
- Files: `src/screens/panel/library/{MemorySection,MemoryRow,SkillsSection,SkillView,CommandsSection}.tsx` (the bot page's Library tab; BRIEF §2 replaces `screens/settings/bots/*`), `src/screens/settings/you/MemoriesSection.tsx`, `src/screens/chat/MemoryChip.tsx`, `src/screens/inbox/ReviewWords.tsx`, `src/ui/Markdown.tsx`, `src/services/{memory,skills,markdown}.ts`, `src/protocol/contractA/methods/memory.ts`.
- Deps: S12 S08.
- Tests first: memory search, edit, supersede, revisions, pin, share, life profile, timeline, compactions, export (save dialog; biometric tier on phone); "Memories used" chip in Detailed; skills Markdown edit with diff and history, pin/archive/unarchive, invoke; custom commands.
- Live test: e2e `@live`: `memory.add` → search finds it → edit → revisions shows 2.
- DoD: the default memory view stays clean (Simple hides graph and ids).
- **Build notes (2026-12-14, from a read of Core: `ControlServerMemory.cpp`, `MemoryStore.cpp`, `SkillStore.cpp`, `ControlServerProactive.cpp`, the command handlers and `DeviceServer` routing).**
  - **Routing.** No memory, skill, command or review method is held. The phone may call all of them. Its biometric tier (export, share, memory settings, `review.approve`, `command.create/remove`) is enforced only by the client: A02's TierGate. Human-only: `memory.pin/share/settings.set/export`, `review.*`.
  - **Never cached in the log.** Core keeps any answer that carries a `request_id`. So `memory.export`, `memory.get`, `memory.revisions` and `skills.get` are reads, never `mutating`.
  - **Memory facts.**
    - `memory.list {owner, limit}` returns pinned first, then newest. There is no paging (Core gap).
    - `memory.search {q, limit}` ignores `owner`, so the app filters by owner itself.
    - `memory.add {text, owner, kind}` → `{id}`. Errors: `memory_too_large` (2000 characters), `never_store`, `credential_refused`.
    - `memory.edit {id, text}`: text is required; omitted tags are kept.
    - `memory.supersede {id, text}` makes a new row; the old one becomes an earlier version.
    - `memory.revisions {id}` → the earlier versions only, excluding the current one: `{text, at, by?, kind: edit|superseded}`.
    - `memory.pin` and `memory.share` send no `memory.changed`, so the app updates its own cache: optimistic, rolled back on a refusal.
    - `memory.remove` is a hard delete of the whole chain (error `not_removed`). There is no undo, so it confirms.
  - **The life profile.**
    - `memory.life` → `{life: {responsibility|preference|project|deadline|goal: rows}}`.
    - `memory.life.set {text, kind, replaces?}`. With `replaces` there is no event, so the app refetches.
  - **Memory settings.**
    - `memory.settings.get`: only `retention_days` (0 = keep) and `never_store` are read. Its other keys are Core's internals: never shown, never cached.
    - `memory.settings.set`'s answer holds worker paths: never rendered or cached. It sweeps old memories at once, which can delete for good, so a shorter "Forget after" confirms.
    - Dreaming settings have no Core call: Core gap.
  - **Export.** `memory.export` → `{version:2, exported_at, memories, episodes}`. It can be tens of MB, so it gets a 120 s timeout and never enters the query cache. It is saved as `cindro-memories-YYYY-MM-DD.json` (native save is A07's). Core has no import (gap).
  - **Per chat.**
    - `context.budget {session}` → `{percent, used_tokens, window, compactions, memory_items, turn}`.
    - `memory.usage {session}` → `{usage:[{turn, epoch, id, reason, text?, ts}]}`, newest first. "Memories used" = the rows with the newest (epoch, turn) that have text: there is no per-message field (Core gap). It is read again on `context.meter`, which phones never get, and whenever the chip opens.
    - `memory.compactions {session}` → rows exist only for API-brain sessions.
    - `memory.timeline {session}` → episodes `{title, summary, kind, ts}`. Their `evidence` and `session_id` are never shown.
  - **Skills.**
    - Skills are named, not numbered. They are shared by every bot; Core has no per-bot assignment (gap).
    - `skills.list` → `{name, group, description, tags, self_authored, use_count, last_used_at, pinned, path}`. `path` is a path on Core's computer and is never shown. The schema strips it so it is never cached.
    - `skills.get {name}` → `{frontmatter:{description, tags, group…}, body}`.
    - `skills.create` is the only save, and it overwrites. So a save must send the skill's current `group`, `description` and `tags`, or Core wipes them. `scripts` are never sent.
    - A new skill whose name is already taken is refused in the app, because Core would silently overwrite it.
    - `skills.pin {name, pinned}`; `skills.list_archived`; `skills.unarchive {name}`; `skills.remove {name}`, a hard delete that confirms.
    - Missing in Core (gaps): `skills.archive` (only Core's daily sweep archives), `skills.edit`, any history or rollback, origin/version/sync, and skill events. Every skill change reads again.
  - **Skill history.** The app's honest stand-in for history is an **Undo** after each save, which saves the previous body back.
  - **Commands.**
    - `command.list` → `{name, description, action_kind, action_target}` with no body. There is no get or edit (gap), so an edit can't be prefilled.
    - `command.create {name, description, action_kind:"prompt", body}`. Errors: `invalid_command` (the name is taken or reserved).
    - `command.remove {name}`.
    - Core announces both with `ui.manifest.changed` to Core's own computer only, so the app also refetches `commands` and `manifest` itself.
    - Only prompt commands are made here. Tool and shell commands are made by asking Cindro.
  - **Reviews.**
    - `review.list` (pending only, at most 200, no event; S09 already polls it).
    - A proposal's `payload._method` says what it would do:
      - `memory.add`: the text.
      - `memory.edit` and `memory.supersede`: was/now, reading `memory.get {id}` for "was".
      - `memory.remove`: forget.
      - `memory.life.set`: the text.
      - `skills.create`: name and description.
    - A `skills.edit` proposal can't be applied by Core (`apply_failed`), so it offers only Not now (gap).
    - `session_id`, `_method` and raw payload keys are never shown.
  - **Never shown anywhere.** Skill paths, the `skills.invoke` message, a command's `action_target`, Core's error messages for memory, skills or commands (they hold paths; the app maps the code), memory ids, `source_ref`, `evidence`, and settings internals.
- **Where it lives.**
  - BRIEF §2 puts everything about a bot on its page, so the PLAN's `screens/settings/bots/*` path is replaced:
    - **Bot page › Library › Memory**: that bot's memories, with add, open, fix wording, "It's changed", earlier versions, pin, share and forget.
    - **Library › Skills**: every skill, with a note that all bots share them. Open shows a preview; Edit shows the changes before saving; plus Use now, Keep, Delete, New skill, and "Tidied away" with Bring back.
    - **Library › / commands**: list, Add and Remove.
  - **You › What Cindro knows about you** (the `memories` row becomes a section): the life profile by kind with Change and Add, "Forget after" (Keep forever / 30 / 90 / 365 days), "Never keep" words, and **Save a copy of all memories**.
  - **Chat › Detailed** gains a **Memory** chip in the header. It opens: Used this turn, How full (percent), Squeezed earlier (compactions, only when any) and From this chat (timeline).
  - **Updates › Reviews**: the proposal shown in words, with was/now.
- **Copy.** Plain words: "Fix wording", "It's changed", "Earlier versions", "Keep it on top" (pin), "Share with every bot" / "Only {name}", "Forget for good", "Use now", "Keep" (pin a skill: "Cindro never tidies it away"), "Tidied away", "Bring back". Simple never shows ids, kinds, layers, scores or the graph. The graph and entities (legacy) are not built: Detailed-only extras with no owner need → Core follow-up.
- **Not in P08, with owners:**
  - the phone's fingerprint before export, share, settings and review approve → A02;
  - the native save dialog → A07;
  - the memory graph and entities → V01 (Detailed extras);
  - dreaming settings, skill history, per-bot skills, command edit and memory import → Core follow-ups;
  - "Create/improve this skill from chat" is asking Cindro (chat already does it).
- **Live test (adjusted).** e2e `@live`: add a memory on the bot page → the Library search finds it → Fix wording → its Earlier versions shows 1, so 2 versions with the current one. Core's `memory.revisions` excludes the current version.
- **Contract test.** Shapes of `memory.add/list/search/edit/revisions/pin/share/remove/life/settings.get/export/timeline/usage/compactions`, `context.budget`, `skills.list/get/create/pin/list_archived/remove`, `command.list/create/remove` and `review.list` against a fresh jarvisd.
- **Outcome (2026-12-14, green).** Red 3cb731c9 (39 failing tests; contract and live specs).
  - **Files.**
    - `screens/panel/library/{MemorySection,SkillsSection,CommandsSection}.tsx` + `library.css.ts`; `LibraryTab` renders Files, Memory, Skills, / commands, Notes. The open memory and the skill view live inside their section files (no separate `MemoryRow`/`SkillView` files).
    - `screens/settings/you/MemoriesSection.tsx`, rendered by You after Lock (the `memories` row is `section: true`).
    - `screens/chat/MemoryChip.tsx` (Detailed only, after the model chip); `screens/inbox/ReviewWords.tsx` (Updates › Reviews).
    - `ui/Markdown.tsx` over `services/markdown.ts` (headings, paragraphs, lists, fenced code; frontmatter dropped; HTML stays text).
    - `services/{memory,skills}.ts`; `protocol/contractA/methods/memory.ts` (24 methods). `memory.export` is not `mutating` and gets a 120 s timeout.
  - **Shared changes.**
    - `memoryRow`, `skillRow` and `commandRow` are strict: `skills.list`'s `path` and `command.list`'s `action_target` are stripped by the schema, so they never reach the cache.
    - Query roots `memoryMore`, `memoryChat` and `skillPage` are never persisted. `memory.changed` also refreshes them; `context.meter`/`context.compacted` refresh the chat's memory; `ui.manifest.changed` refreshes `commands`.
    - The S08 `useBotMemory`/`useSkillRows` in `services/panel.ts` are replaced by `services/memory.ts` and `services/skills.ts`.
    - A review is approved only when Core can apply it (`reviewCanApply`: not a `skills.edit` proposal).
  - **Gates.** lint, `tokens:check`, `tsc -b` (only P05's known `machines.ts` errors); unit + component 2148/2148; contract `memory` 6/6 against jarvisd; e2e + visual 78/78; live `memory.live` passes.

**P09 Phone calls settings**
- Features: A.phone-calls (settings), P.phone-calls (setup card), M.call-screening-live (settings), M.sms-agent-device-sms (settings), M.relay-puck-mode (settings), M.call-voice-profiles, C.phone-calls (policy).
- Files: `src/screens/settings/phone/*` (beside `connected/`), `src/cards/SetupCard/CallsCard.tsx`, `src/services/phone.ts`, `src/protocol/contractA/methods/phone.ts`.
- Deps: S12 F13.
- Tests first: the setup checklist with an embedded key paste box (secure) and Set up calling; Twilio verify and caller IDs; who answers and per-bot line; screening transport; texts and SIM permission state; relay puck under More; voice sample playback and speed; phone policy (biometric tier on phone).
- Live test: e2e `@live`: `phone.calls.settings` get/set round trip; `phone.policy.list`.
- DoD: never "Settings → API keys"; the key paste box is in the card.
- **Build notes (2026-12-14, from a read of Core: `ControlServerPhoneCalls.cpp`, `ControlServer.cpp` phone.*, `DeviceServer.cpp` tiers, `PhonePolicyStore.cpp`, `PhoneCallGate.h`, `phone/server/src/routes/http.ts`).**
  - **Where it lives.**
    - Settings › Connected › **Phone calls** becomes a section (the `calls` row is `section: true`), after Remote machines. Files are `src/screens/settings/phone/{PhoneSection,CallsSetup,WhoAnswers,PhoneNumber,Screening,Texts,PhonePermissions}.tsx` + `phone.css.ts` (beside P03's `connected/`, not `connections/phone/`).
    - The chat's setup card kind `calls` renders `src/cards/SetupCard/CallsCard.tsx`: the same checklist with the key paste box in the card. Core's card apply only records how far setup got (`ControlServerOnboarding.cpp` "calls"), so the card's own controls do the work and **Done** applies it.
    - Services in `src/services/phone.ts`; methods in `src/protocol/contractA/methods/phone.ts`.
  - **Set up calling (`phone.setup`).**
    - `{action:"status"}` → `{ready, configured, steps:[{id,label,ok,fix}], bots, user_extension, server_port, managed}`. Step ids: mistral, node, server, env, reachable, bots.
    - Core's `label`/`fix` say "Settings › API keys" and give shell lines, so the app words each step by its id itself and never shows Core's text.
    - The **mistral** step holds a key paste box (`SecureField`). It is sent as `settings.set {patch:{api_keys:{mistral}}}` in a secure call. `phone.setup` reads only the `mistral` slot, so never `voice.config` (it writes `mistral_speech`).
    - **Set up calling** sends `{action:"apply", expose_tailnet}` ("Let my other devices call in" switch, off by default) → `restarted`, `note` (note never shown). Error `mistral_key_missing` → the key box.
    - The node and server steps can't be fixed from the app: they say what's missing in plain words, and server shows its build command with Copy (Core's computer only).
    - Core has no setup event: status is read again after each change, on `onboarding.changed`, and every 5 s while Set up calling is running until `reachable` and `bots` are ok (max 60 s).
    - Not on the phone: Core refuses `phone.setup`, `phone.config` and `phone.twilio_*` to a phone, so the phone shows "Set up calling on your computer." in their place.
  - **Who answers (`phone.calls.settings`).** One method with `action` get|set.
    - Result `{answer_calls, user_extension, bots:[{bot_id,name,extension,enabled,online}], voice, configured}`; set takes `answer_calls` or `bot_id`+`enabled`; both emit `phone.calls.settings.changed` (already mapped to `phoneSettings`).
    - "Bots answer calls" switch; "Your line: 100"; each bot "Line {ext}" (or "No line yet") with a switch and Ready / Not connected. Turning a line off hangs up its calls, so Off says so first when that bot is on a call (from `phone.calls.list`).
    - Optimistic switches roll back with the refusal.
  - **Rules Core keeps** (read-only words, constants in `PhoneCallGate.h`): a bot asks before it calls you; at most 3 an hour, 10 minutes apart; never 10 pm–8 am unless urgent. Core has no call to read or change them (gap).
  - **Phone number (Twilio, `phone.config`).**
    - get → `{configured, server_port, server_url, has_*_token, twilio:{has_account_sid, has_auth_token, from_number, public_base_url, inbound_extension, screening_extension, configured}}`. Only the has_* flags say a secret is saved.
    - set `{patch}` (string values; "" clears). The Account SID and Auth token come from two `SecureField`s at send, in one secure call; the Twilio number and public address are plain fields. Answer `{ok, restarted, note}`.
    - test → `{reachable, http_status, auth_failed, twilio_configured}` in words. Error `phone_not_configured`.
    - Verified numbers: `phone.twilio_caller_ids_list` → `{caller_ids:[{phone_number, friendly_name, sid}]}` (sid never shown). Add: `phone.twilio_verify_start {phone_number, friendly_name}` → `validation_code` shown as "Twilio is calling {n}. Enter {code} when asked." It lives only in component state (never cached, never in a store), and the call is not `mutating`, so Core never caches its answer by request id. Then Check: `phone.twilio_verify_status {phone_number}` → verified. Errors `twilio_not_configured`, `twilio_error`.
    - Which bot answers the number: `twilio.inbound_extension` (a pick of the bot lines); unknown callers go to `screening_extension`.
  - **Screening.** "Unknown callers": `phone.policy` `answer_calls` (allowed_only "Only numbers I allowed" / screen_unknown "Screen them first"). The transport is `phone.http GET/POST /api/screening` `{transport:"twilio"|"relay"}` under **More** (the relay puck, DoD). Live Take over / End are the call screen's (L06).
  - **Texts.** `phone.http GET/POST /api/sms-agent {enabled, extension}`: "A bot answers texts" and which line. Sending through the phone's SIM and its permission state are A06's (Core reports none).
  - **Call voice.** `phone.http GET /api/voices` → `{voices:[{id,name}]}`; per line `GET/PUT /api/extensions/:ext/voice {voiceId, speed}` (speed Slower / Normal / Faster = 0.85 / 1 / 1.15). **No sample playback:** `phone.http` turns audio into text (gap); the per-bot Cindro voice (`bots.voice.set`) is the bot page's.
  - **phone.http is used only for these paths.** Core forwards any path with the phone server's admin token (gap), so `services/phone.ts` allows only `/api/screening`, `/api/sms-agent`, `/api/voices` and `/api/extensions/{ext}/voice`, and never renders a raw payload.
  - **Phone permissions (`phone.policy.list/set/reset`).**
    - list → `{capabilities:[{id,label,value,default,enforcement,note,choices,choiceLabels}]}` in Core's order. Each is a `Segmented` of its choiceLabels; the app's own words for the seven known ids (answer_calls, send_sms, outbound_calls, spend_money, access_memory, computer_use_on_call, access_files), Core's label otherwise.
    - set `{id, value}`, reset `{}`: both can be held for your OK (`useChange`) and are biometric on the phone (the link's TierGate asks). No event: read again after each change.
    - Reset to defaults confirms first.
  - **Held changes.** `phone.setup`, `phone.config`, `phone.policy.set/reset` and `settings.set` with a key can answer `needs_approval`; all go through `useChange` and say Waiting for your OK.
  - **Query keys.** `phoneSettings` (persisted, as now); new root `phoneSet` (never persisted: caller ids are personal, addresses may hold credentials) for setup, config, caller ids, policy, screening, texts, voices and a line's voice.
  - **Never shown.** Core's step `fix`/`label` text, `note`, tokens or their flags beyond "saved", caller-id `sid`, `call_sid`, raw `phone.http` payloads, Core's error messages for phone methods (mapped by code).
  - **Not in P09, with owners:** Call me / call a bot / live and recent calls / Take over → L06; the phone's SIM permission and device SMS, the Bluetooth relay puck → A06; the per-line model (`/api/extensions/:ext/model`) → V01 Detailed extras; quiet hours and limits as settings, voice samples, a `phone.policy.changed` event, a phone.http allowlist → Core follow-ups.
  - **Live test (as written).** e2e `@live`: turn "Bots answer calls" off on the Phone calls section → reload → still off (`phone.calls.settings` round trip); the Phone permissions list shows Core's seven rows.
  - **Contract test.** Shapes of `phone.setup {status}`, `phone.calls.settings` get/set (+ the event), `phone.config {get}` (no secret values), `phone.policy.list/set/reset`, `phone.twilio_caller_ids_list` and `phone.http` refusing with `phone_not_configured` on a fresh jarvisd.
- **Outcome (2026-12-14, green).** Red 364768bb (50 failing tests; contract and live specs).
  - **Files.** `screens/settings/phone/{PhoneSection,CallsSetup,WhoAnswers,PhoneNumber,Screening,Texts,CallVoice,PhonePermissions}.tsx` + `phone.css.ts`; `cards/SetupCard/CallsCard.tsx` (rendered by `SetupCardSlot` for kind `calls`); `services/phone.ts`; `methods/phone.ts`. Call voice got its own file (`CallVoice.tsx`).
  - **Shared changes.** `useChange` takes `opts.words` so a phone refusal is worded by code; timing tokens `setupPoll` (5 s) and `setupWatch` (60 s); query root `phoneSet` never persisted; `onboarding.changed` also refreshes `phoneSetup`. The Connected panel renders `PhoneSection` after Remote machines; the old ask row is gone.
  - **Gates.** lint, `tokens:check`, `tsc -b` (only P05's known `machines.ts` errors); unit + component green; contract `phone` 6/6 against jarvisd; e2e + visual 78/78; live `phone.live` passes.

### M3 Stage, live and comms

**L01 Stage shell and Computer**
- Features: A.agent-desktops-takeover, N.agent-desktop-mirror, N.bot-desktop-streams, N.personal-desktop-control, C.live-mirror-remote-drive, P.big-views (frame), P.watch-takeover (in-app), N.agent-pointer-stream (in-app cursor), N.coworker-session (watch).
- Files: `src/screens/stage/{Stage,ComputerView,ComputerPeek,AppsDrawer}.tsx`.
- Deps: F12 S08.
- Tests first: thumb → live switch after landing (shared element #5 with no frame gap); input mapping (mouse and touch → `desktop.input`); take the controls / hand back; apps list/launch; the budget under More; lease `widget.viewing desktop-bot:<id>`; `mirror.start` biometric tier on phone; the execution location label.
- Live test: e2e `@live` (self-hosted runner with agent desktops): watch → frames → take over → input → hand back → unwatch.
- DoD: a stream that stops is re-watched automatically after 6 s with a visible "Reconnecting video" state.
- **Build notes (2026-12-14, from a read of Core: `ControlServerDesktop.cpp`, `ControlServer.cpp` desktop/mirror/take_over/widget.viewing, `DesktopRelay.cpp`, `DeviceServer.cpp` tiers, `AgentDesktop.cpp`, the engine's `desktop_control.py`/`apps.py`).**
  - **Where it lives.**
    - The task route `/team/$botId/task/computer` renders `<Stage>` (`src/screens/stage/Stage.tsx`) in place of F09's placeholder. The Stage covers the window under the top bar: Close · the bot's face (32) and "{name}'s computer" · tabs · More. Esc or Close goes back (history back, else the bot page). L01 builds only the Computer tab; the tab row shows once L02–L04 add Code, Browser, Canvas, App and Replay (the other kinds keep F09's placeholder lines until then).
    - **ComputerPeek** (`src/screens/stage/ComputerPeek.tsx`) replaces S08's computer figure in the panel's Activity tab: a thumb watch (`desktop.watch {bot_id, mode:"thumb", width:320}`, Core grants 1 fps) in a `CanvasSlot` under portal key `desk:<botId>`, the state word, and **Open** → the Stage. While a thumb is shown the app holds the lease `widget.viewing {scope:"desktop-bot:<id>", kind:"desktop"}`, renewed every 15 s (`leaseRenew`; Core's lease lasts 45 s) and dropped with `active:false`. The lease is not `mutating` (no request_id).
    - **ComputerView** (`src/screens/stage/ComputerView.tsx`) asks the same portal key for `mode:"live"` at the canvas's width (×DPR, ≤1920; Core grants ≤4 fps). F12's portal keeps one `<canvas>` and live outranks the thumb, so the thumb's picture stays up until the first live frame lands (shared element #5, no frame gap). The frame wrapper carries `layoutId desk:<botId>` and grows from the peek.
    - **AppsDrawer** (`src/screens/stage/AppsDrawer.tsx`) and the budget (`ComputerLimits` inside `Stage.tsx`'s More) live beside it; `stage.css.ts`; services in `src/services/stage.ts`; methods added to `src/protocol/contractA/methods/desktop.ts`.
  - **Picture states** (F12's `useDesktopFrames`): waiting before the first frame → "Waking {name}'s computer…"; live; waiting after having been live → **"Reconnecting video"** (F12 re-watches after 6 s of silence; Core sends no stop event); error by code: `no_agent_desktop` → "{name} has no computer yet" (also during an emergency stop), `desktop_busy` → "Too many views are open", `forbidden` → "This device can't watch it".
  - **Where it runs** (`agent_desktop.info {bot_id}` → `location`, `isolated`, `up`, `state`; read on open and on `desktop.changed`): `cindro-core` → "{name}'s server desktop"; `local` + isolated → "Isolated desktop on your laptop"; `local` otherwise → "Desktop on this computer". `desktop.takeover.status.location` is not used (Core hard-codes it). `diagnostic` is never shown.
  - **Take the controls / Hand back** (`desktop.takeover.begin/end/status {bot_id}`).
    - status by bot answers `no_agent_desktop` while the bot has no computer session yet (a fresh bot): then the view says "{name} has no computer yet" and offers nothing to take.
    - status on open, on `desktop.changed` and, on a phone (which gets no `desktop.changed`), every 5 s (`takeoverPoll`). `held_by_you` → Hand back; held by another app → "Someone else has the controls"; otherwise Take the controls ("{name} waits while you drive": Core pauses the bot's screen and input while you hold them).
    - begin/end wake the desktop: `desktop_starting` → "Waking the computer…" and one try again after 2 s; `in_progress` is retried by the link; `user_control` → someone else; `emergency_stop` → "Everything is stopped"; `desktop_unavailable` → "The computer didn't answer".
    - Leaving the Stage while holding the controls hands back (as the QML big view does). Core's `continuation_*` fields are not shown.
    - **Pause bot:** Core has no pause for a bot's computer; taking the controls is the pause (gap).
  - **Input** (`desktop.input {bot_id, event}`, only while you hold the controls).
    - Never `mutating`, always `secure` (typed text can be a password: no params in logs, outbox or recorders), never queued: offline input is dropped, with "Not connected" on the view.
    - Points are `nx, ny` in 0..1 of the **picture inside the letterbox** (the canvas is `object-fit: contain`; the content box comes from the frame size and the canvas's bounding box, which already includes zoom). A point in the bars is ignored.
    - Mouse: a press and release within 6 px → `click {button: left|right|middle}`; further → `drag {nx,ny,nx2,ny2}`; wheel → `scroll {dx,dy}` summed and sent every 50 ms (`inputFlush`), each ≤ ±1200. The context menu is suppressed on the canvas.
    - Keys (the view has focus): printable characters without Ctrl/Alt/Meta are gathered and sent as `type {text}` after 50 ms (`inputFlush`); anything else is one `key` combo in Core's form (`ctrl+l`, `enter`, `backspace`, `shift+tab`, `f5`…). While you hold the controls Esc goes to the desktop; Close still closes.
    - Touch (Core has no touch kind): tap → click; a 500 ms hold → right click (`longPress`); one-finger move → drag; two fingers pinch-zoom the picture (1–3×, local only).
  - **Apps** (`desktop.apps {bot_id, operation:"list"|"launch", app}`): the drawer opens only while you hold the controls (launch needs them). Each app shows `name` (and `comment`); the schema strips `exec`, `path`, `terminal`, and launch's `argv`, `unit`, `which` and window lists (host internals). Launch → "Opening {app}…".
  - **Limits under More** (`desktop.budget.get/set`): "Computer limits": CPU 25/50/75/100 %, Memory 0.5/1/2/4 GB, Awake at once 1/2/3 (`active_cap`, server only). `enforced:false` → "Limits work when Cindro Core runs as a server." with the controls disabled. set goes through `useChange` (a local install with computer use on can hold it for your OK) and is biometric on the phone (TierGate). No event: read again after set. Errors by code.
  - **On a phone** (role `phone`): Core refuses a live `desktop.watch` to phones. The live view is `mirror.start {session_id, width, fps:4}` (biometric, TierGate asks; the session comes from `agent_desktop.info`) and its `mirror.frame`s are routed by `session_id` to the same portal key; after 6 s of silence the app sends `mirror.stop` then `mirror.start` (a repeat start answers the cached first answer). Thumbs stay `desktop.watch` thumb. A `client` role (paired desktop) uses `desktop.watch` live like the admin app. `mirror.*` is never called on the admin link (Core answers `unknown_method` there).
  - **Never shown or kept:** `desk_id`, `watch_id`, `diagnostic`, `exec`/`path`/`argv`/`unit`/window titles, `session.create`'s `agent_desktop` block, typed text. No `request_id` on watch, unwatch, lease, info, status or input.
  - **Query keys:** new root `stage` (not persisted): `stageInfo(botId)`, `takeover(botId)`, `desktopApps(botId)`, `desktopBudget`. `desktop.changed` invalidates `stageInfo` and `takeover` (and the existing `desktop` root).
  - **Timing tokens:** `leaseRenew` 15000, `takeoverPoll` 5000, `inputFlush` 50, `longPress` 500, `wakeRetry` 2000.
  - **Not in L01, with owners:** the glowing agent cursor in the app and the real-screen banner/Esc (`take_over.request`, `driving.state`, `agent_pointer`) → N08 (Core emits no `agent_pointer`; gap); starting a co-worker on its own desktop and `ev:mirror.state` → S05 + Core gap (Core emits no `mirror.state`); `desktop.list` across bots → V01 Detailed extras; the Code, Browser, Canvas, App and Replay tabs → L02–L04; Android's native pinch and predictive back → A-phase.
  - **Live test (as written).** e2e `@live` against jarvisd: open a bot's Stage → the location label shows; the peek's thumb watch and the lease are made, Close drops the watch. With `CINDRO_AGENT_DESKTOP=1` (the self-hosted runner): frames arrive → Take the controls → a click goes through `desktop.input` → Hand back → leaving unwatches.
  - **Contract test.** `agent_desktop.info {bot_id}` shape (no diagnostic kept); `desktop.takeover.status {bot_id}`; `desktop.budget.get`; `widget.viewing` lease on/off; `desktop.apps`/`desktop.input` refused without the controls (`user_control_required` or `desktop_starting`); `mirror.start` is `unknown_method` on the admin link.
- **Outcome (2026-12-14, green).** Red 79be74dc (33 failing flow tests plus the helpers; contract and live specs).
  - **Files.** `screens/stage/{Stage,ComputerView,ComputerPeek,AppsDrawer,ComputerLimits}.tsx` + `stage.css.ts` (the limits got their own file, not `Stage.tsx`); `services/stage.ts`; methods in `methods/desktop.ts`. `ComputerPeek` replaces S08's figure in `ActivityTab` and keeps its Asleep/Awake/Working words; an asleep computer is not watched (the peek never wakes it). `TaskPage` renders `<Stage>` for kind `computer`.
  - **Shared changes.** `CanvasPortalProvider` is mounted in `app.tsx` (inside `MotionRoot`, around the router), so the peek's canvas is the Stage's canvas. `Segmented` takes `disabled`. `deskPoint` takes `clamp` (a drag that ends off the picture ends at its edge). Timing tokens `leaseRenew`, `takeoverPoll`, `inputFlush`, `longPress`, `wakeRetry`; query root `stage` never persisted; `desktop.changed` → `desktop`, `stage`. The Stage holds the viewing lease too, not only the peek.
  - **As built.** A click is a press that moves ≤ 6 px. A wheel event with no position scrolls the middle of the picture (synthetic events; browsers always give one). Esc closes More first, then the Stage, unless you hold the controls. The apps drawer closes on launch and "Opening {app}…" shows in the foot. A mutating `desktop.budget.set` carries its `request_id` (a change, not a read); the flow test was tightened to say so.
  - **Gates.** lint clean; `tsc -b` clean apart from `machines.ts` (fixed on P05, arrives with the stack merge); tokens up to date; stage flow 33/33; stage helpers, panel and ui pass.

**L02 Code and Browser stages**
- Features: P.coding-workers (ST.Code), N.in-app-browser, A.jobs-workers (`jobs.message`).
- Files: `src/screens/stage/{CodeView,BrowserView}.tsx`.
- Deps: L01 S07.
- Tests first: the job tail → xterm shared element; "Tell Claude Code something…" → `jobs.message`; Allow/Deny; session tabs; browser operations each mapped to `desktop.browser`; base64 PNG render.
- Live test: e2e `@live`: a coding job via `coding-workers` smoke conditions (self-hosted) or a mock job stream → message round trip.
- DoD: xterm loads lazily and stays outside the main bundle.
- **Build notes (2026-12-14, from a read of Core: `ControlServerCodingWorkers.cpp`, `ControlServerJobs.cpp`, `JobStore.cpp`, `ControlServerDesktop.cpp` `desktop.browser`, `DeviceServer.cpp` tiers, the engine's `browser_http.py`; digest in the session scratchpad).**
  - **Where it lives.** The Stage gets its tab row: **Computer · Code · Browser** (links to `/team/$botId/task/computer|code|browser`, a real tablist; Canvas, App and Replay join in L03–L04). `TaskPage` renders `<Stage botId kind>`; the Stage keeps its bar and swaps the body: `ComputerView` (L01), `CodeView`, `BrowserView`. Each tab is lazy only where it pulls a big dependency (xterm).
  - **Code: which sessions.** Core has no jobs-by-bot (gap): the bot's coding sessions are the store's jobs whose `session_id` is the bot's standing session and which have an `agent` (CLI jobs), active first, then newest. Session tabs name each by agent label and title (never `external_session`, `device_id` or the worktree path); the repo shows as its folder name only. `?job=<id>` (root search, `isId`) picks one; else the newest active. None: "{name} has no coding sessions yet".
  - **Code: the terminal.** Core sends no byte stream (gap): the terminal shows lines made from the job's steps, read with `jobs.get {id, last: 200}` again whenever `step_count` moves (merged by `seq`, oldest first): `tool:"message"` → the agent's words; `tool:"user"` → "› " + what you said; any other tool → "▸ " + its status line, then its `output`'s lines (≤ 4096 chars); a step's `args` (commands and paths) only in Detailed. Every control character but newline and tab is stripped before writing (no escape injection from a tool's output). xterm (`@xterm/xterm` + fit addon) is imported only by `stage/Terminal.tsx`, which `CodeView` loads with `React.lazy` (its own chunk; a unit test reads the sources to prove nothing else imports it); until it loads, and if it fails, the same lines show in a plain `role="log"` list. The terminal is read-only (no keystrokes to Core).
  - **Code: shared element.** The chat's coding job card (S07) gets **Open** (`aria-label "Open {title}"`) → `/team/$botId/task/code?job=<id>`; its 3-line tail carries `layoutId tail:<jobId>` and so does the terminal's frame, so the tail grows into the terminal.
  - **Code: the head.** Agent label · folder · device name, the status line, a state chip (Working, Waiting for you, Finished, Stopped, Didn't finish), **Stop** while active (`jobs.cancel`), "Laptop offline: waiting for it to come back" when `device_online:false`.
  - **Code: permission.** `permission.summary` present (state `needs_input`) → "{agent} wants to: {summary}" with **Allow** / **Deny** (`jobs.respond {id, allow}`). While it is open the composer is disabled with "Answer {agent} first" (Core would read the text as the answer: "ok"/"yes" allow, anything else denies).
  - **Code: tell it something.** Composer "Tell {agent} something…" → `jobs.message {id, text}` (≤ 8000 chars; mutating, so it carries a `request_id`; Enter sends, Shift+Enter is a new line). Core answers `{sent:true}` before the laptop has it and never says if it failed (gap): the line shows as pending "› text" until a `tool:"user"` step with that text arrives; after 15 s (`sentCheck`) without one it says "{agent} may not have got that." Refusals by code: `ended` → "This session has finished.", `bad_request` → "{agent} can't take that message." (empty, too long, a credential or not started), `not_found` → "This session is gone.". Ended jobs hide the composer (Core has no resume from the app: gap).
  - **Browser: reads.** `desktop.browser {bot_id, operation, arguments}` (never mutating, never queued, no `request_id`: Core would replay an old screenshot). While the Browser tab is shown and the window is visible: `status` and `screenshot` every 2 s (`browserPoll`), one of each in flight at a time, the current `tab_id` in args; `tabs` on open, after any tab change and every 10 s (`browserTabsPoll`). Core sends no browser event (gap) and every read wakes the bot's computer and writes an audit row, so nothing polls while hidden.
  - **Browser: the picture.** `screenshot.image_b64` (PNG, viewport only) is shown as `<img alt="{name}'s browser">` from `data:image/png;base64,…`, only if it is base64 and under 8 MB; the previous picture stays until the next arrives. Title and address from `status` (Core already masks tokens in URLs); `windowId`, `index` and `status` are never kept; `context`, `console`, `downloads`, `download`, `upload` are not used.
  - **Browser: driving.** Every change needs the controls (Core: `user_control_required`), shared with the Computer tab (`useControls` / `useTakeover`): Take the controls / Hand back sit in the foot. Held: back, forward, reload, the address field (`navigate {url}`; "https://" is added to a bare host, anything else not http(s) is refused in words), the tab strip (`tab_activate`, `tab_close`, `tab_new {url:"about:blank"}`), scroll (wheel on the picture or Page Up/Down → `scroll {direction, amount: 600}`), and **Page** (a drawer from `snapshot`: links, buttons and fields by role and name, filterable; a link or button → `click {ref}`; a field → a text box that sends `type {ref, text, submit}`; the snapshot is read again after each click or navigation, refs die with the page). Not held: the controls are shown disabled with "Take the controls to browse".
  - **Browser: refusals** (by code, never Core's words): `user_control` → "Someone else has the controls" (reads fail too: polling pauses until status changes); `network_denied` → "{name}'s computer can't open that address."; `desktop_starting` → "Waking the computer…" (polling goes on); `desktop_unavailable` → "The browser didn't answer."; `no_agent_desktop` → "{name} has no computer yet"; `emergency_stop` → "Everything is stopped right now."; `bad_request` → "That address doesn't look right.".
  - **Phone.** `desktop.browser`, `jobs.message`/`respond`/`cancel` are action tier (sent; TierGate asks only for biometric); `jobs.get` is read. Both views work on a phone; the browser picture fits the width, the Page drawer is a sheet.
  - **Methods.** New: `jobs.message` (mutating), `jobs.list` (typed; `instructions` stripped), `desktop.browser` (a loose union by operation, host fields stripped). `jobs.respond`/`jobs.message` answer `{sent, id}`.
  - **Query keys.** `jobSteps` (existing, by count) for the terminal; `browserTabs(botId)` under root `stage` (not persisted); status and screenshots are component state (never cached: big and short-lived).
  - **Timing tokens:** `browserPoll` 2000, `browserTabsPoll` 10000, `sentCheck` 15000.
  - **Not in L02, with owners:** diff, file-change and test tabs (Core has none for CLI jobs: gap) → later; resuming a stopped session (talker only: gap); "n/cap running" (no Core field) → P04/S07 follow-up; the browser's console/downloads/upload → later; a typed terminal (keystrokes to the agent) → not planned (Core has no PTY).
  - **Live test.** e2e `@live` against jarvisd: Code tab with no coding sessions says so; `jobs.message` to an unknown job is said in words; Browser tab for a bot with no computer says "… has no computer yet" (or, with `CINDRO_AGENT_DESKTOP=1`, a screenshot shows and status gives an address). A real coding round trip needs a paired laptop with a coding CLI (the `coding_worker_smoke.py` conditions): on the self-hosted runner only.
  - **Contract test.** `jobs.list` shape; `jobs.message`/`jobs.respond` on an unknown id → `not_found`; `jobs.message` empty text → `bad_request`; `desktop.browser` with both targets or an unknown operation → `bad_request`; `desktop.browser status` for a bot with no computer → `no_agent_desktop` (or a status when it has one); a change without the controls → `user_control_required` (or no desktop).
- **Outcome (2026-12-14).** Built as the notes say, with these differences:
  - **Words.** The copy lint (DESIGN §9) bans "session" in shown words, so the tabs are "Coding tasks", none is "{name} has no coding tasks yet", and the refusals are "This task has finished." / "This task is gone." (tests changed with the copy).
  - **The Stage.** `Stage({botId, kind})` holds `useTakeover` + `useControls` itself, so the controls stay yours across Computer ↔ Browser and are handed back once when the Stage closes; a shared `ControlsButton` is the foot's Take / Hand back on both. The tab row is a real tablist (arrows move, the ink pill slides with `layoutId stage-kind:<botId>`); More (limits) shows on Computer only; the viewing lease runs on Computer only. `TaskPage` renders `<Stage key={botId}>` for computer, code and browser.
  - **Code.** The bot's chat comes from the store, else `bots.standing` (the chat page's own read), so a direct load works; a bot with no chat says it has no coding tasks. The terminal keeps the last read while the next loads. xterm reads its colours and font from its box (`term`/`termFg`/mono tokens), so light and dark both come from tokens; it builds into its own chunk (`Terminal-*.js`, 333 kB) and a source test proves nothing else imports it. The `role="log"` list is visually hidden and always present (screen readers, and the lines if xterm fails).
  - **Browser.** The page (status, then a screenshot with the status's `tab_id`) is one query under root `stage` (not persisted, one read in flight, kept while the next comes); tabs another; the snapshot a third, read only while Page is open and again after a click or typing. Changes run one after another in the order made, then re-read page and tabs. The wheel listener is native (`passive:false`), one scroll per direction per 250 ms. Page Up/Down → scroll is not built (the picture isn't focusable yet) → V03 keyboard pass.
  - **Job card.** Coding job cards get **Open** (`aria-label "Open {title}"`) when the bot of the job's chat is known; the tail list carries `layoutId tail:<jobId>`, as does the Code stage's session frame.
  - **Also fixed here:** `panel.flow` "shows the face" now asks for the face by its own name (`/^Forge, /`): since L01 the peek's canvas is an img named "Forge's screen" too.
  - **Checks.** lint clean; `tsc -b` only the known `machines.ts` errors (fixed on P05); tokens up to date; unit + component 2378/2378; contract `codeBrowser` + `stage` 11 passed, 1 skipped (screenshot needs `CINDRO_AGENT_DESKTOP=1`) against m-f13's jarvisd; live `codeBrowser` + `stage` pass; e2e + visual 79/79.

**L03 Live cards, Canvas, App and pop-out**
- Features: A.widgets-canvas, N.widgets-canvas, N.widget-popout, C.live-widgets-home (in-app part), P.bot-apps.
- Files: `src/cards/LiveCard.tsx`, `src/screens/stage/{CanvasView,AppView}.tsx`, `src-tauri/src/desktop/popout.rs`.
- Deps: S04 L01 N08.
- Tests first: `widget.render/remove/clear`; leases at 15 s; `widget_state` patches; pop-out window shares the link (subscription union); app iframe sandbox attributes (no `allow-same-origin`); the postMessage schema; the "hasn't built its app yet" state.
- Live test: e2e `@live`: the mock brain renders a widget → visible → pop out (tauri-driver on Linux) → still live.
- DoD: red team confirms the iframe cannot reach IPC.
- **Build notes (2026-12-14, from a read of Core: `core/src/WidgetSpec.cpp`, `daemon/src/ControlServerWidgets.cpp`, `ControlServer.cpp` `render_widget` / `session.history` / `broadcastSessionEvent`, `ControlServerUi.cpp` `ui.prefs.set`; digest in the session scratchpad).**
  - **What Core has (the plan's names mapped).** There is no `widget.render/remove/clear` for chats: that is the legacy local-engine file bus, not used here. A bot's live card is the gateway tool `render_widget {spec, title?, id?}` (not for talkers: the exec bot must be classic), stored as a chat event `chat_card {card_id:"widget_<sha>", card_type:"widget", title, spec}`. A change to the card is a new `chat_card` with the same `card_id`. Live readings come as `widget_state {card_id, values}` inside `session.event`. These have no seq, are sampled every 5 s, are sent only when they change, and are sent only while someone holds a `widget.viewing` lease: kind `chat` with scope the session id, or kind `popout` with scope `widget:<card_id>`. A lease's TTL is 45 s; `active:false` ends it at once. Leases are keyed by socket and scope. There is no widget delete or list RPC, no `canvas.*` and no bot apps (gaps).
  - **The thread.** `thread.ts` folds a card's revisions into one item, by `card_id`: it keeps the first one's place and takes the newest one's title and spec (live frames send every revision; a history page has only the newest). `card_type:"widget"` renders `LiveCard` (registered in `cards/registry.ts` as `widget`). Other card types stay as before. `__todo__:` cards are L04's.
  - **The store.** `widget_state` goes into `widgets: Record<cardId, values>`, the newest values only, at most 64 cards (oldest dropped). It is ephemeral, so it is never persisted. A card's bound state keys read from there. Until a reading arrives they are `null`, and bound text shows "Waiting for a reading…".
  - **LiveCard (`src/cards/LiveCard.tsx` + `src/cards/live/`).** A native React renderer: no HTML from the spec, no `dangerouslySetInnerHTML`, no iframe.
    - `live/spec.ts` reads a spec defensively, with Core's own limits (≤ 96 nodes, depth 10, known types and their props only, state ≤ 32 primitives, bindings ≤ 8 to known sources). A spec it can't read shows "This card can't be shown here." instead of half a card.
    - `live/expr.ts` evaluates `{get}` / `{op,args}`: the 16 ops, a 128-node budget, depth 6. `divide` by 0 gives null, and `format_duration` gives "3h 20m".
    - `live/actions.ts` runs a button's `action`. `set` evaluates against the current state and never touches bound keys. `validate` names the first empty required control ("Fill in {label}"). `correct` shows "Right" or "Not quite" on the button. `next`/`prev`/`goto` move the nearest enclosing pager, tabs, accordion or carousel.
    - Every one of Core's 39 component types has a renderer:
      - Layouts are flex and grid.
      - `pager`/`carousel` use a sliding motion track with dots; `tabs` is a real tablist; `accordion` uses disclosure buttons.
      - Controls are the app's own `ui/` inputs where they exist and are bound to local state.
      - `chart` is SVG: line, area, bar, pie, donut and scatter, axes scaled to the data, series colours from the spec or else the chart token ramp.
      - `canvas` ops become SVG shapes.
      - `svg` is re-parsed with `DOMParser` and rebuilt as React elements from the same allow-list as Core (elements, attributes, no `url(`), so nothing outside the list survives.
      - `markdown` uses the app's `Markdown`.
      - `image` is a `data:image/png;base64` URL under 24 000 chars, or nothing.
      - `link` is https only and opens outside the app (`rel="noopener noreferrer"`, `target="_blank"`).
      - `anim` (pulse, fade, spin, float) is motion, and still under reduced motion.
    - **Rule 0 for cards:** the look is ours. Sizes (`gap`, `pad`, `radius`, `size`) snap to the nearest token step. Colours are honoured only on marks (chart series, canvas, svg, badge, row dot, progress fill, text colour), and only if they still meet 3:1 against the card in the current theme; otherwise the theme's ink is used. `bg`/`border` on layout nodes are ignored, so light and dark both stay right.
    - Local state is the card's own and resets when the spec changes. Core keeps none (gap), so it is gone after a reload.
  - **Leases (`services/widgets.ts`).** `useWidgetLease(scope, kind, on)`: `widget.viewing {scope, kind, active:true}` at once, every 15 s (`leaseRenew`) and on reconnect; `active:false` when the last holder leaves. A per-window reference count per scope means two holders of one scope never cut each other off. The thread holds `chat`/sid while a chat with a live card (one with bindings) is shown; the Canvas tab does the same for the bot's chat; a pop-out holds `popout`/`widget:<id>`. Windows share one socket (the Rust link), and each window uses only its own scopes (main: `chat`; a pop-out: `widget:<id>`), so no window ends another's lease. Not mutating, no `request_id`.
  - **Canvas tab (ST.Canvas, `stage/CanvasView.tsx`).** It shows the bot's live cards from its chat (the same feed as the chat: `useThreadFeed` of the standing chat), newest first, in a masonry-ish grid. Each card has **Pop out** (desktop only) and **Pin to Home** / **Unpin**. With none: "{name} hasn't made any live cards yet".
  - **App tab (ST.App, `stage/AppView.tsx`).** Core has no bot apps (gap), so it always shows "{name} hasn't built its app yet", plus one line on what an app will be.
    - `AppFrame` is built and tested for when Core lists apps:
      - It loads `cindro-app://<botId>/` with `sandbox="allow-scripts allow-forms"` (never `allow-same-origin`, `allow-top-navigation`, `allow-popups` or `allow-modals`), `allow=""`, `referrerPolicy="no-referrer"`, and no `name`.
      - Messages are read only when `e.source` is that frame's window, and parsed with a strict zod union (`services/apps.ts`): `{v:1,type:"ready"}` and `{v:1,type:"resize",height:1..4000}`. Anything else is dropped.
      - The parent sends only `{v:1,type:"theme",theme}`.
    - Red team: the frame's origin is opaque (`null`). No capability lists a `remote` URL, and every capability names its windows (`main`, `popout-*`), so Tauri refuses IPC from the frame. A Rust test checks the capabilities, and a component test checks the attributes.
  - **Pop-out (N.widget-popout).**
    - Route `/popout/$sessionId/$cardId`. The Shell draws no chrome there: a frameless page with a drag bar (`data-tauri-drag-region`), the card's title, Close, and the `LiveCard`, filling the window.
    - It loads the chat with `useThreadFeed(sessionId)`, so the session is watched: Rust's per-window subscription union means the main window's watch is untouched. It holds the `popout` lease.
    - A card that is gone says "This card is gone."
    - Rust (`src-tauri/src/desktop/popout.rs`): `popout_open {session_id, card_id, title}` checks the ids (session `[A-Za-z0-9_-]{1,64}`, card `[A-Za-z0-9_:-]{1,96}`) and the title (≤ 100 chars, control characters stripped). It opens, or focuses if already open, a frameless, always-on-top 380×460 window labelled `popout-<hash of the ids>` at `popout/<sid>/<card>` (URL-encoded).
    - `capabilities/popout.json` (windows `popout-*`) grants only listen and unlisten, `link_connect`/`call`/`close`/`watch`/`outbox` (what `TauriLink` uses), and window close and start-dragging. `popout_open` is granted to `main` only. A pop-out's link lets go when its window closes (F12's `window_closed`).
    - In the browser dev build there is no pop-out (the button hides).
  - **Home pins (C.live-widgets-home, in-app part).**
    - Core's `ui.prefs.pins` (≤ 24 strings, shared) also holds the Team's pinned bots. A pinned card is stored as `card:<sessionId>:<cardId>`.
    - `usePins()` (bots) now leaves `card:` entries out, and the bot pin saver puts them back on save. The card saver keeps the bots, so neither erases the other.
    - Home gets a "Pinned cards" part (after Needs you), shown only when there are pins. Each pin is a `LiveCard` loaded from its chat, with Unpin.
    - At 24 pins: "Home holds 24 pins. Unpin one first."
    - The phone's home-screen widget (`widget.pin`, device WS) is A05.
  - **Stage.** The tab row is **Computer · Code · Browser · Canvas · App**. Canvas and App work on a phone too; pop-out is desktop only.
  - **Copy.** Card words go in `cards.live`, Stage words in `stageWords.canvas/app`, and pop-out words in `pages.popout`.
  - **Methods.** `widget.viewing` stays as is. `ui.prefs.set` pins are typed already.
  - **Not in L03, with owners:**
    - Removing a card or a chat-wide clear: Core has no RPC (gap) → Core follow-up.
    - Cards from all chats on one canvas (Core has no listing; this is the bot's own chat only) → Core follow-up.
    - Bot apps (`apps.*`, the `cindro-app` scheme) → Core E32 + N-phase.
    - Phone home-screen widgets → A05.
    - Legacy file-bus widgets → not planned.
    - tauri-driver pop-out e2e → V01, which runs the desktop build.
  - **Tests first.**
    - ingest (`widget_state` → `widgets`, the cap, other sessions unaffected)
    - `thread.ts` revisions fold
    - expr (every op, budget, null rules)
    - actions
    - spec reader (limits, unknown types, unknown props dropped)
    - svg rebuild (script, `on*`, `href`, `url(`, `foreignObject` dropped)
    - chart and canvas geometry
    - LiveCard component: controls bind, set, validate, quiz, pager nav, bound values from the store, waiting text, a bad spec
    - leases (15 s renew, refcount, `active:false` once, reconnect)
    - Canvas and App tabs
    - AppFrame attributes and the message schema
    - popout route
    - pins kept apart
    - Rust: `popout_target` validation and label, capabilities (`popout.json` grants, no `remote`, `popout_open` main-only)
  - **Contract test.** With the mock brain and the exec bot classic:
    - A `render_widget` call becomes a `chat_card` (`card_type:"widget"`, `widget_` id).
    - A second call with the same id is a revision with the same `card_id`.
    - A bound card (`core.cpu_percent`) sends `widget_state` once a `chat` lease is held.
    - `widget.viewing active:false` is accepted.
    - `ui.prefs.set` keeps a `card:` pin next to a bot pin.
  - **Live test.** e2e `@live` against jarvisd with the mock brain: the card shows in the chat, a bound reading fills in, the Canvas tab shows it, and the pop-out route shows it on its own and keeps updating.
- **Outcome (2026-12-14).** Built as the notes say, with these differences:
  - Pop-out words reuse `stageWords.close` and `cards.live.gone`; there is no `pages.popout`. The drag bar shows the card's title and Close.
  - A pinned card that is gone stays on Home as "This card can't be shown here." with Unpin, so it can be taken off.
  - `popout_open` is a desktop-only command (Android answers an error); `capabilities/popout.json` is Linux and Windows only.
  - Three red tests asked for too much: the chat lease release is checked with `toContainEqual` (the Stage's desktop lease is let go too, in either order), the empty Canvas is waited for (it says "Finding its cards…" first), and the App tab test reads `document`. Behaviour is unchanged.
  - Two type errors from P05 (`useScout`'s `refetchInterval` under `exactOptionalPropertyTypes`) are fixed here, since `tsc -b` gates this phase.
  - Gates: unit + component 2472/2472, contract `widgets` 3/3, live `widgets.live` 1/1 against jarvisd, e2e + visual 79/79, Rust `popout` 5/5 and `capabilities` 6/6, lint, `tsc -b`, tokens.

**L04 Replay, Todo and Plan cards, plan mode**
- Features: M.session-replay, M.live-todo-plan-card, A.plan-mode (cards).
- Files: `src/screens/stage/ReplayView.tsx`, `src/cards/{TodoCard,PlanCard}.tsx`.
- Deps: S04 S06.
- Tests first: the scrubber over history with per-event `ts` and 0.5–4× speed; cards from the same registry; todo state from `todo_*` tool events; present_plan → Approve & build (`plan.approve`) or Request changes (deny note).
- Live test: e2e `@live`: `plan.enter` → mock `present_plan` → approve → `plan.status` unrestricted.
- DoD: Replay of a 1,000-event session scrubs at 60 fps.

**L05 Voice**
- Features: A.voice, C.voice-ptt (UI), N.voice-dictation, N.voice-mode-handsfree, N.speak-replies, P.voice (UI), N.global-hotkey (Summon UI).
- Files: `src/screens/voice/{VoiceOrb,Summon,Captions}.tsx`, the composer mic.
- Deps: S05, N05 (desktop audio), A04 (Android audio).
- Tests first: mic → orb shared element; RMS-driven scale; hands-free pauses while thinking or speaking; FIFO playback order and barge-in; the mic hidden without a device; Summon → Open in Cindro morph; voice never approves (approval cards ignore voice input).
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
- From P06's Core read: there is no `emergency.*` event (poll `emergency.status`, or `status.get.emergency_stop`, and read again on the `approval.resolved` "emergency stop" denials); the local admin app can resume directly, a remote desktop gets `forbidden` ("only your phone can approve this"); `policy.mode.set` still works while stopped, `grants.add` answers `unavailable`.

**L08 Manifest pages**
- Features: M.manifest-custom-pages, A.connection-status (status segments, `tui.layout.*`).
- Files: `src/screens/manifest/{ManifestPage,TableRenderer}.tsx`.
- Deps: S10 S12.
- Tests first: `ui.manifest.get` page rendering (table, markdown, list, log); invoking only declared verbs (an undeclared verb is refused); refetch on `ui.manifest.changed` and `tui.layout.changed`; custom page add/edit/reorder/remove.
- Live test: e2e `@live`: `tui.layout.add` → page appears → remove.
- DoD: unknown page kinds render a NoticeCard with an action.

### M4 Desktop natives (Rust)

**N01 Linux shell integration**
- Features: N.window-modes-linux, N.single-instance-linux (full), N.desktop-notifications (Linux), N.reduced-motion (Linux), N.autostart-and-launcher (Linux), N.global-hotkey (Sway/KDE compatibility), N.scheduled-reminders (Linux).
- Files: `src-tauri/src/desktop/{layer_shell.rs,window_modes.rs,notify.rs,reduced_motion.rs,autostart.rs}`.
- Tests first: the window-mode state machine (toggle table); reduced-motion parsers (kdeglobals, gsettings output); notify-send argv construction (no shell); XDG autostart file content; reminders: a `notify.event` reminder passes F08's `ReminderDedupe` (128 ids per server fingerprint, persisted), shows one notification, then sends `notify.ack{id}`, and a repeated id shows nothing.
- Live test: on a wlroots compositor (Sway headless in CI), the Dock creates a layer surface with exclusive zone 540 (checked via `swaymsg -t get_tree`); `--toggle` cycles hidden → docked → hidden; a notification is delivered to a test notification daemon.
- DoD: X11 or non-wlroots falls back to a normal right-edge window, with a test for the fallback.

**N02 Windows shell integration**
- Features: N.window-modes-windows, N.single-instance-windows (full), N.global-hotkey (Windows), N.tray-icon, N.desktop-notifications (Windows), N.reduced-motion (Windows), N.autostart-and-launcher (Windows), N.scheduled-reminders (balloons).
- Files: `src-tauri/src/desktop/{hotkey.rs,tray.rs,notify.rs (win),window_modes.rs (win),autostart.rs (win)}`.
- Tests first: combo parsing and validation (a bare key is refused); the placement persistence debounce; pipe command table; AUMID set at start; tray click mapping; reminders: a `notify.event` reminder passes F08's `ReminderDedupe`, shows one balloon, then sends `notify.ack{id}`, and a repeated id shows nothing.
- Live test: Windows runner: Win+Space opens Summon (or the fallback when taken); a second launch presents; the toast shows under "Cindro"; the tray tooltip equals `selectActivity`.
- DoD: `jarvis-launch.vbs` works unchanged (`--present-if-running` exits 1 when not running).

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
- Tests first: the three-way merge truth table (create/edit/delete on each side, conflicts → `(laptop)` copy, the first sync never deletes, skip rules); path traversal rejection; the OAuth listener (state check, 5-minute expiry, single use); the pem size cap.
- Live test: `scripts/folder_sync_smoke.py`-style against jarvisd: two-way sync of a temp folder with a conflict; `--sync-once`.
- DoD: the red team signs off on path handling.

**N07 Helpers: coding provider, stats, clipboard, browser launch**
- Features: N.coding-provider-local, N.system-stats, N.clipboard-image-paste (native), N.clipboard-copy, N.chrome-extension-guide (native).
- Files: `src-tauri/src/desktop/{coding_provider.rs,stats.rs,clipboard.rs,browser_launch.rs}`.
- Tests first: coding-provider argv allow-list and line streaming; `/proc` parsers; nvidia-smi CSV; clipboard JPEG q82 at 1600 px; browser discovery order.
- Live test: `cindro-coding-provider status --json` on the dev host → rows render; clipboard paste → send.
- DoD: PYTHONPATH is removed for spawned Python tools (repo gotcha).

**N08 Multi-window: Summon, pop-outs, overlays, agent pointer**
- Features: N.takeover-driving-overlay (windows), N.agent-pointer-stream, N.driving-demo, N.widget-popout (window), N.global-hotkey (Summon window).
- Files: `src-tauri/src/desktop/{overlay.rs,popout.rs,summon.rs,pointer.rs}`, `capabilities/{popout,summon,overlay}.json`.
- Tests first: per-monitor geometry mapping (global pixels → overlay); click-through flags; least-privilege capabilities; the subscription union on window close; the `agent_pointer.jsonl` tailer (local only); `--driving-demo` loop.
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
- Tests first: JCS vectors identical to `core/src/ApprovalProof.cpp` expectations; key properties (StrongBox when available, invalidated on enrollment); enrolment signature format per slot; KeyPermanentlyInvalidated → re-enrol prompt; deny without biometric.
- Live test: emulator with an enrolled fingerprint: `device.approval_key.register` accepted within 15 minutes of pairing → a mock-brain approval → `approval.respond{proof}` accepted by jarvisd (not `bad_proof`).
- DoD: the red team signs off. The proof is never built in JS.

**A03 Connection service, notifications, FCM, deep links**
- Features: C.bg-connection-service, C.fcm-push, C.routed-notifications, C.lockscreen-approval (notification), C.deep-links, C.emergency-stop (Stop all), P.notifications.
- Files: `plugins/tauri-plugin-cindro-{service,push}/*`.
- Deps: A01.
- Tests first: channel set; routing by `kind`; seen-set dedupe across live, FCM and replay; Later / Not important receivers; Stop all → `estop.trigger`; deep-link extras and referrer check; the ongoing notification text from `selectActivity`.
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
- Tests first: name sanitization; 12 MiB inline vs `file.get`; SAF upload limits (11 MiB); sha256 verify; share intent parsing (text, URL, image, PDF).
- Live test: emulator: `file.push{name,b64}` from the harness → offer → open; share a URL into Cindro → appears in Captures → sent to the chosen bot.
- DoD: FileProvider paths are scoped to cache/downloads only.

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
- Work: `scripts/acceptance/app_*` nightly. It runs every DESIGN.md §10 flow end-to-end on real installs (Linux desktop, Windows desktop, Android emulator) against one Core, and adds the job to `acceptance-nightly.yml`.
- DoD: 5 consecutive green nights.

**V03 Performance, accessibility and visual baselines**
- Work: enforce the ARCHITECTURE.md §6.5 budgets in CI; full axe pass; keyboard-only walkthrough; screen reader passes (Orca on Linux, Narrator on Windows, TalkBack on Android); visual baselines locked.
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
