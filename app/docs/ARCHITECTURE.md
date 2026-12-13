# Cindro app: architecture

*Tauri 2 (Windows, Linux, Android) · React 19 · TypeScript · Vite*

This document describes how the app in `app/` is built, how it talks to Cindro Core (`jarvisd`), and how it is tested under strict TDD with live verification against a real daemon. DESIGN.md covers the UI, FEATURES.md the scope and PLAN.md the build order.

**The daemon stays.** `core/` and `daemon/` are the backend. The app speaks Contract A (control socket, local admin) and Contract C (device socket, phone and remote client) exactly as `docs/ARCHITECTURE.md` defines them. The app needs no protocol changes. The only Core work allowed is the gaps listed at the end of FEATURES.md, each in its own PR.

## Contents

1. Stack
2. Repository layout
3. Runtime topology
4. Protocol layer (CoreLink, Contract A and C, AgentPhone)
5. State, data and routing
6. UI layer (styling, motion, primitives, multi-window)
7. Native layer: desktop (Rust)
8. Native layer: Android (Kotlin plugins)
9. Security
10. Testing strategy (strict TDD)
11. Packaging, updates, versions
12. CI jobs

---

## 1. Stack

| Concern | Choice | Notes |
|---|---|---|
| Shell | **Tauri 2** (Rust 1.8x, edition 2021) | Desktop uses WebView2 (Windows) and WebKitGTK 4.1 (Linux). Android uses Tauri mobile with the system WebView. |
| UI | **React 19** + **TypeScript 5.x** (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) | Function components only. The React Compiler is on once stable for our deps. |
| Build | **Vite** (latest major) | `@vitejs/plugin-react`, `@vanilla-extract/vite-plugin` |
| Package manager / scripts | **Bun** (repo convention, as `web/` uses it) | Vitest and Playwright run on **Node 22 LTS** for runtime fidelity |
| Client state | **Zustand** (event-sourced slices, `subscribeWithSelector`, `immer` only where it pays) | §5 |
| Server reads | **TanStack Query** v5 | RPC reads such as lists and settings panels, invalidated by daemon events, never polled when an event exists |
| Routing | **TanStack Router** (type-safe; memory history in Tauri, browser history in dev) | Overlays are search params, so deep links and back work |
| Motion | **Motion** (`motion/react`), `LayoutGroup` + `layoutId` | View Transitions API only behind a capability probe |
| Primitives | **Radix UI** primitives | Dialog, Popover, Tabs, Switch, ToggleGroup, Tooltip, DropdownMenu, ScrollArea, VisuallyHidden |
| Styling | **vanilla-extract** (zero-runtime, typed) over **CSS custom properties** generated from `design/tokens.json` | Raw hex outside `tokens.css` is a stylelint error |
| Icons | **lucide-react** | A fixed glossary in `icons.ts` |
| Lists | **TanStack Virtual** | The thread, chat list, Activity record |
| Markdown | `react-markdown` + `remark-gfm` + `rehype-sanitize`; **shiki** lazy-loaded for code | Links open in the system browser |
| Terminal | **xterm.js** (+ fit addon) | ST.Code |
| Schemas | **Zod** (v4) per method and event | Validated in dev and test builds; stripped to type-only in release |
| Crypto (TS) | `@noble/ed25519`, `@noble/hashes` | **Verify only** (server_sig, launcher grant). Signing happens natively (§7, §8). |
| Rust deps | `tokio`, `tokio-tungstenite`, `serde_json`, `ed25519-dalek`, `sha2`, `keyring`, `notify` (fs watch), `cpal` (audio), `gtk-layer-shell` (Linux), `windows` crate (Win32) | |
| Tauri plugins | `dialog`, `clipboard-manager`, `notification`, `opener`, `store`, `os`, `process`, `updater` (AppImage only), `barcode-scanner` (Android QR), `deep-link` | Plus our own plugins (§7, §8) |

---

## 2. Repository layout

```
app/
  docs/                    FEATURES.md DESIGN.md ARCHITECTURE.md PLAN.md reference/
  package.json bunfig.toml tsconfig.json vite.config.ts vitest.workspace.ts playwright.config.ts
  eslint.config.js stylelint.config.js
  src/
    main.tsx  app.tsx
    design/          tokens.css tokens.ts (generated) theme.css.ts motion.ts
    face/            Face.tsx faceMath.ts (face-spec → SVG) faceState.ts
    protocol/
      link/          CoreLink.ts (interface) TauriLink.ts WsLink.ts FakeLink.ts
      contractA/     methods/*.ts (Zod schemas per family) events.ts errors.ts
      contractC/     capabilities.ts tierGate.ts launcherGrant.ts
      agentPhone/    AgentPhoneClient.ts CorePhoneBridge.ts NativePhoneBridge.ts frames.ts
      frames/        binaryFrame.ts (u32 BE header ≤4096 + JPEG ≤2 MiB)
      redact.ts  requestId.ts  timeouts.ts
    store/           sessions.ts jobs.ts approvals.ts questions.ts bots.ts devices.ts prefs.ts
                     onboarding.ts proactive.ts inbox.ts phone.ts desktops.ts security.ts connection.ts
                     selectors/activity.ts (selectActivity) clock.ts
    query/           client.ts keys.ts invalidation.ts (event → query keys)
    routes/          __root.tsx home.tsx bots.tsx bots.$botId.tsx stage.$kind.tsx inbox.$segment.tsx
    shell/           Spine TabBar TitleBar NowPill NowSheet ActivityRail Lens Toaster StopButton ModeChip
    screens/         wake/ connect/ home/ bots/ chat/ panel/ stage/ inbox/ call/ voice/ settings/ overlays/
    cards/           registry.ts NoticeCard ApprovalCard QuestionCard JobCard PlanCard TodoCard
                     SetupCard/* SecureFieldCard ConnectorCard DeviceCodeCard FileOfferCard DiffCard ...
    ui/              Button CommitButton HoldButton Toggle3 EmptyState ErrorState Skeleton NextLane
                     SecureField CopyButton IntentChip AskCindro ReceiptPill HostOnlyNote
    native/          index.ts (typed wrappers over Tauri commands; no-op fakes in browser/test)
                     uiIntent.ts (the cross-window `ui-intent` schema, §6.4)
    copy/            strings.ts glossary.json (the one glossary source) glossary.ts
                     intents.ts (the composer's IntentChip table, S05)
  src-tauri/
    Cargo.toml tauri.conf.json capabilities/*.json
    src/
      main.rs lib.rs
      link/          mod.rs control.rs device.rs handshake.rs backoff.rs outbox.rs subscriptions.rs
                     frames.rs heartbeat.rs agent_phone.rs
      config.rs      (admin_token, config.toml ports, remote_server.json)
      identity.rs    (ed25519 seed in OS keychain; migrates client_identity.key)
      desktop/       single_instance.rs hotkey.rs tray.rs notify.rs layer_shell.rs overlay.rs
                     reduced_motion.rs tailscale.rs judge.rs coding_provider.rs stats.rs mic.rs
                     audio_out.rs oauth_loopback.rs folder_sync/ windows_engine/ autostart.rs
                     launch_flags.rs
    gen/android/     (Tauri-generated Android project; our plugins under plugins/)
  plugins/           tauri-plugin-cindro-{identity,approvals,push,service,voice,widgets,phone,files}/
                     (Rust crate + android/ Kotlin; each with instrumented tests)
  tests/
    unit/ (co-located *.test.ts(x) preferred) 
    contract/        harness/jarvisd.ts harness/mockBrain.ts *.contract.test.ts
    fake-daemon/     server.ts cassettes/*.jsonl recorder.ts
    e2e/             *.spec.ts (Playwright; fake + live projects)
    visual/          *.visual.spec.ts (screenshots)
  tools/
    method-inventory.ts   (greps daemon dispatch, diffs against FEATURES.md)
    lint-rules/           eslint-plugin-cindro (no-raw-style-values, empty-state-action, glossary-copy,
                          no-faint-on-raised, no-secret-log, one-primary-per-card, no-raw-ids-in-simple,
                          no-raw-motion-values, no-link-in-components)
```

`bun design/gen_tokens.ts` (the app's own generator, reading only `app/design/tokens.json`) writes `app/src/design/tokens.{css,ts}`; `--check` fails on drift.

---

## 3. Runtime topology

```
           ┌────────────────────────── Tauri process (Rust) ──────────────────────────┐
           │  CoreLink (one per app)                                                   │
 Windows:  │   ├─ ControlConn  ws://127.0.0.1:<port>/control/ws?token=<admin>  (local) │
 main,     │   ├─ DeviceConn   ws://<host>:8796/device/ws  (remote client / Android)   │
 summon,   │   ├─ SubscriptionUnion (per-window session sets → one session.subscribe) │
 popouts,  │   ├─ Outbox (persisted)  Heartbeat  Backoff  BinaryFrame split            │
 call pill,│   └─ AgentPhoneConn (Android: inside the phone plugin service)           │
 overlays  │  Desktop natives (hotkey, tray, layer-shell, overlays, mic, sync, IPC…)   │
           └───────────────▲──────────────────────────────▲────────────────────────────┘
                           │ Tauri IPC: invoke + Channel   │ (same API for every window)
           ┌───────────────┴───────────┐        ┌──────────┴───────────┐
           │ Webview: main window      │        │ Webview: secondary    │
           │ TauriLink → stores → UI   │        │ TauriLink → slice → UI│
           └───────────────────────────┘        └──────────────────────┘
```

**Decision: the connection lives in Rust, the protocol semantics in TypeScript.**

- The **Rust `CoreLink`** owns the sockets and the mechanics that must survive the webview:
  - the token or handshake;
  - reconnect with backoff;
  - the persisted outbox;
  - the heartbeat;
  - the union of session subscriptions across windows;
  - splitting binary frames.

  This is why it works:
  - **Android:** a backgrounded WebView throttles or pauses JS. A foreground service keeps the Rust process alive, so approvals and notifications still arrive.
  - **Multi-window desktop:** Summon, pop-out cards, the call pill and overlays share one connection. There is no second socket and no cross-window store sync problem.
  - **Secrets:** the admin token is read in Rust and never enters JS (§9).
- **TypeScript** owns everything typed and testable: method schemas, the event → store reducers, `selectActivity`, card rendering, the query cache, and UI timeouts and retries policy (passed into `call`).
- **`CoreLink` (TS interface)** has three implementations that must pass one shared conformance suite (`tests/contract/link-conformance.ts`):
  - `TauriLink` (production) is a thin IPC adapter.
  - `WsLink` (pure TS over `WebSocket`) is used by Vitest contract tests, Playwright and the browser-hosted dev server. It implements Contract A fully. For Contract C it takes an injected `Signer` (a test key).
  - `FakeLink` (in-memory) is for unit and component tests.
- **Rust link** behaviour (handshake, backoff, outbox, frames) is tested in Rust (`cargo test`), with the same JSON test vectors as the TS suite under `tests/vectors/`.

---

## 4. Protocol layer

### 4.1 `CoreLink` API (TS)

```ts
interface CoreLink {
  state: Readable<LinkState>;   // 'connecting' | 'connected' | 'offline' | 'no_token' | 'blocked' ...
  call<M extends MethodName>(method: M, params: Params<M>, opts?: CallOpts): Promise<Result<M>>;
  events(): AsyncIterable<CoreEvent>;              // typed union, includes session.event
  frames(): AsyncIterable<BinaryFrame>;            // {header, bytes: ArrayBuffer}
  watchSessions(owner: string, ids: string[]): void; // union → session.subscribe
  lease(scope: string, kind: 'chat'|'mirror'|'popout', active: boolean): void; // widget.viewing heartbeat
  send(params: SessionSendParams): OutboxHandle;  // goes through the persisted outbox
  role: 'admin' | 'client' | 'phone';
  capabilities: Map<string, 'read'|'action'|'biometric'> | null;
}
interface CallOpts { timeoutMs?: number; requestId?: string; secure?: boolean; signal?: AbortSignal }
```

- **Typing.** `contractA/methods/*.ts` declares each method as `defineMethod('session.send', ParamsSchema, ResultSchema, { timeoutMs, idempotent, hostOnly, tier })`. `MethodName`, `Params<M>` and `Result<M>` derive from that registry. Events are declared the same way in `events.ts`, including every `NormalizedBrainEvent` kind.
- **Validation.** Dev and test builds parse every result and event with Zod and fail loudly. Release builds skip the parse. Unknown event kinds go to `NoticeCard`, never to a crash.
- **Correlation.** Responses are matched by `id`, never by order. Each request gets a monotonic id from Rust.
- **Timeouts.** Default 15 s. Deferred families (`outpost.*`, `proxmox.*`, `proxmoxop.*`) get 300 s. `voice.*` gets 60 s. `desktop.watch` has no timeout (it ends on unwatch). A timeout rejects with `TimeoutError`, but a late response is still delivered to the event log for diagnostics.
- **Idempotency.** Every mutating call gets `params.request_id` (a UUIDv7, 128 characters or less) unless the method is exempt (FEATURES.md X4). Retries reuse the id. `idempotent_replay:true` is treated as success. `in_progress` waits and retries with the same id (250 ms → 2 s, at most 5 attempts).
- **Errors** map to `CoreError{code, message, fix?}`. `errors.ts` holds the table from code to plain-words copy and a fix action, for example `independent_authorization_required` → "Set a recovery PIN", or `unavailable` → "Cindro Core is restarting · Retry".
- **Method inventory check.** `tools/method-inventory.ts` greps the dispatch tables in `daemon/src/ControlServer*.cpp` and `DeviceServer.cpp`. CI fails if the app registry declares a method Core does not handle, unless that method is listed under Core gaps in FEATURES.md.

### 4.2 Contract A (local admin, desktop)

- **Config dir:** `$JARVIS_CONFIG_DIR`, else `$HOME/.config/jarvis`. The same rule applies on Windows (`%USERPROFILE%\.config\jarvis`), never `%APPDATA%`.
- **Token:** `admin/admin_token`, falling back to `control_token` only when the daemon is pre-E44 and the admin token is missing. The engine token gets `forbidden` for almost everything, so the UI then shows "This app needs Cindro's admin key" with a Repair action. The token is read in Rust only.
- **Port:** `config.toml [ports] control` (default 8795). Rust watches `config.toml` and `admin_token` and reconnects when they change.
- **On connect** (in order; TS `connection` slice drives it):
  1. `ping`.
  2. `ui.prefs.get`, `ui.manifest.get`.
  3. `approval.list`, `question.list` (cards are never in history).
  4. `phone.event.subscribe{on:true}`, `widget.subscribe{on:true}`.
  5. `session.subscribe{session_ids: union, mode:"replace", since_seq}`.
  6. Re-assert `widget.viewing` leases.
  7. `events.since{gseq}` for global topics.
  8. Flush the outbox.
  9. `agent_desktop.info`.
- **Backoff:** 1 s doubling to 30 s with ±20% jitter. Never reopen a socket that is still connecting. "Retry now" resets the backoff.
- **Local-only file buses** (questions dir, `widgets.jsonl`, `agent_pointer.jsonl`) are read in Rust only when the link is local, and are surfaced as synthetic events with the same shape as their WS equivalents. In remote mode the WS events are the only source.

### 4.3 Contract C (Android phone, remote desktop client)

- **Endpoint:** `ws://<host>:8796/device/ws` (cleartext is allowed; security comes from Tailscale plus the signed handshake). Android allows cleartext through `network_security_config` scoped to the tailnet range and loopback.
- **Pairing:** `{hello:true, device_pubkey, name, pair_code, kind, platform, machine_id, client_nonce}` → `{ok, paired, device_id, fp, server_pk, capabilities}`. The app pins `fp` and `server_pk`, then reconnects.
- **Reconnect:**
  1. Send `hello{client_nonce:32B}` and receive `{challenge, server_sig, server_pk}`.
  2. **Verify** `server_sig` over `"cindro-server-auth-v1"+nonce+challenge` against the pinned `server_pk`, and check `sha256(server_pk)[0:16 hex] == fp`.
  3. Send `{sig: ed25519(challenge)}` and receive `{ok, authed, device_id, fp, capabilities, heartbeat_ms, launcher_preview_sig?}`.
- **fp mismatch:** desktop shows `blocked` and requires a re-pair; Android shows a soft warning (FEATURES.md C.reconnect-auth).
- **Handshake errors** (id 0: `not_paired`, `bad_signature`, …) and close reasons map to terminal states with no retry. On a revoked, killed, not-paired or bad-signature close, launcher preview grants are wiped.
- **Backoff:** 500 ms·2^n, capped at 15 s, with jitter. **Heartbeat:** `device.heartbeat{caps,resources}` every `next_heartbeat_ms`. Desktop clients also send `ping` every 10 s for the latency label.
- **TierGate (TS + native):** before any call, `capabilities.get(method)` is checked. For `biometric`, `native.biometric.confirm(reason)` runs first (Android BiometricPrompt; on desktop clients the server never asks, so this is a no-op). Stop-class methods are allow-listed and never gated. The server map is the truth, and the client never down-tiers.
- **After auth** the envelope is Contract A. A client role gets the shared dispatcher minus host-only methods, so the app hides host-only rows (FEATURES.md X8).

### 4.4 Outbox and resume

- **Outbox** (Rust, persisted to `<appData>/outbox.json` via an atomic write): items `{request_id, client_message_id, session_id, text, images?, time_zone, queued_at}`.
  - Flushed in order after `session.subscribe` replay completes.
  - Each item is sent exactly once per `request_id`.
  - An item is removed on `accepted` or `idempotent_replay`. A non-retryable error moves it to the bubble's failed state with Retry/Delete.
- **Secure calls are never written to the outbox.** When offline they fail with "Connect to Cindro Core first".
- **Resume:**
  - `last_seq` per session is persisted with the outbox. `session.subscribe{since_seq}` replays, then `session.replayed` drives the "Caught up · N new" toast.
  - `events.since{gseq}` (paged by `has_more`) covers `approval.resolved`, `device.state`, `judge.verdict` and `policy.decision`.

### 4.5 Binary frames

- Rust splits `[u32 BE len][JSON header ≤4096][JPEG ≤2 MiB]`. Invalid sizes are dropped and counted.
- The header and bytes go to the right window over a Tauri `Channel<ArrayBuffer>`.
- TS decodes with `createImageBitmap(new Blob([bytes], {type:'image/jpeg'}))` and draws into the portalled `<canvas>` (DESIGN.md shared element #5). Bitmaps are closed after drawing.
- A watch whose last frame is older than 6 s is restarted. Watchers are reference counted, and the widest requested width wins.

### 4.6 AgentPhone client

The agent-phone server is a separate backend: a flat `{type,…}` WebSocket at `/ws` plus REST. It is **not** Contract A/C.

- `AgentPhoneClient` (TS interface): `state`, `dial`, `accept`, `reject`, `end`, `pttStart/Chunk/End`, `screeningTakeOver/End`, `messages`, `reply`, `events()`.
- **Android:** `NativePhoneBridge`. The `cindro-phone` Kotlin plugin holds the WS (auth `{type:'auth',token,extension:'100',clientType}`), the audio pipeline (PCM16 push to talk, half-duplex gate, VAD, streaming playback, on-device Piper/sherpa-onnx TTS for `tts_local`), Telecom, screening, SMS and the relay puck. It streams state and events to JS.
- **Desktop:** `CorePhoneBridge`. It uses `phone.event` (Core forwards incoming_call, call_state, call_message, call_accept/reject/end, call_timeout, call_failed, missed_call, dial_result, screening_*) and `phone.http{method,path,body}` for REST. Desktop call audio uses the Rust mic and audio-out modules.

### 4.7 Redaction and logging

- All logging goes through `redact.ts` and Rust `redact.rs`. These mask `token`, `b64`, `audio_b64`, `data_b64`, `sig`, `proof`, `recovery_pin`, `api_key` and any param of a `secure:true` call.
- The fake-daemon recorder uses the same redactor, so cassettes never contain secrets.

---

## 5. State, data and routing

### 5.1 Stores (Zustand, event-sourced)

- Each family is a slice with a **pure reducer** `(state, CoreEvent | RpcResult) → state`, tested event-in/state-out against recorded fixtures. Slices: `connection`, `sessions` (messages, turn state, last seq), `jobs`, `approvals`, `questions`, `actions`, `bots`, `devices`, `prefs`, `onboarding`, `proactive`, `inbox`, `phone`, `desktops`, `security`, `widgets`.
- A single `ingest(event)` dispatcher fans events out to slices. Slices never call the network; effects live in `services/` hooks.
- **`selectActivity(state, botId)`** is the one ladder (needs-OK > call > coding event > worker step > start_job label > thinking > done; "Still working" after 30 s). It is memoised per bot. The same selector also feeds the Windows tray tooltip and the Android ongoing notification through a debounced (1 s) native push.
- **Shared clock** (`store/clock.ts`): one rAF loop while visible and a 1 s interval when hidden. Timers subscribe to it; components never call `setInterval`.
- **Simple/Detailed** is a pure view filter over the same data, so switching is lossless. The thread keeps the anchor message id across the switch.

### 5.2 TanStack Query

- Used for request/response reads that are not event streams: settings panels, lists (`mcp.list`, `memory.search`, `skills.list`…), `models.overview`, `devices.overview`, `home.summary`.
- `query/invalidation.ts` maps events to keys (for example `devices.changed` → `['devices']`, `policy.changed` → `['policy']`, `ui.manifest.changed` → `['manifest']`). Events win; there is no polling while connected. Refetch on reconnect.
- **Cache persistence:** the Query cache is persisted (Tauri store) for the "From 3 min ago" offline views. The persister excludes the vault, secrets and Activity record.
- **Mutations:** optimistic only for the low-risk set (DESIGN.md §8.2). Rollback triggers the shake-back.

### 5.3 Routing (TanStack Router)

| Path | Screen |
|---|---|
| `/` → `/home` | Home |
| `/bots` | Bots index |
| `/bots/$botId` | Chat (the bot's standing session) |
| `/bots/$botId/s/$sessionId` | Subagent / child chat (breadcrumb) |
| `/bots/$botId/stage/$kind` | Stage (computer, app, code, browser, canvas, replay) |
| `/inbox/$segment` | Inbox (needs-you, updates, messages) |
| `/onboarding` | Executive chat in Stage mode (nav hidden) |
| `/connect` | W1 |
| Search params | `?settings=<section>/<panel>`, `?lens=<q>`, `?panel=activity|tasks|library`, `?card=<id>` (scroll + pulse) |

- **Deep links:** `cindro://chat/<sid>`, `/bot/<id>`, `/unlock/<challenge>`, `/voice`, `/preview/<id>` are mapped by `native/deepLinks.ts`. On Android a launch whose referrer is another app is ignored.
- **Android back:** integrated with the router, with predictive back feeding the Motion shared-element progress.

---

## 6. UI layer

### 6.1 Styling

- `tokens.css` defines `:root[data-theme=dark|light]` variables.
- `theme.css.ts` (vanilla-extract) exposes a typed `vars` contract. Components use `style({ background: vars.color.s2 })`. Theme switching sets `data-theme`, and "system" follows `prefers-color-scheme`.
- `data-glass="off"` and `data-motion="reduced"` attributes on `<html>` gate the glass and motion variants.

### 6.2 Motion

- `design/motion.ts` exports the springs and durations from tokens. Components never contain raw numbers (lint). Timers that are not motion (a debounce, the native push) use `wait(name)` over the `timing` tokens; components never call `setInterval` (the shared clock, §5.1).
- `<MotionConfig reducedMotion>` follows the native reduced-motion value, the in-app override and `--reduced-motion`.
- Shared elements use `layoutId` inside one `<LayoutGroup>` at the root. The live canvas uses a portal host (`<CanvasPortal id="desk:<botId>">`), so the DOM node moves without remounting.
- Tests: `vi.mock('motion/react')` with an inspector that records `transition` props, then asserts token names rather than timings.

### 6.3 Primitives and the card registry

- The UI primitives in `ui/` wrap Radix with design tokens. Every primitive has a test file and a screenshot story.
- **`cards/registry.ts`** maps `(ev.kind, card_type, setup kind)` to a component. A card is `(props: {event, slice}) => JSX` with no internal fetching; actions go through injected handlers. The same registry renders live threads, Replay and Detailed mode. Unknown kinds fall back to `NoticeCard`.

### 6.4 Multi-window ("window bridge")

- **Windows:**

  | Window | Created | Kind |
  |---|---|---|
  | `main` | At start | Normal |
  | `summon` | At start, hidden | Glass, frameless, always on top |
  | `popout-<cardId>` | On demand | Frameless, always on top |
  | `call` | On demand | Desktop call pill |
  | `overlay-<monitor>` | On demand | Click-through Driving overlay |
  | `consent` | On demand | Windows only |
- Every window's `TauriLink` attaches to the **same Rust CoreLink**. Rust keeps the union of session subscriptions and viewer leases per window, and drops a window's share when it closes.
- Cross-window UI intents travel on one Tauri event channel, `ui-intent`: `{type:'open-chat'|'open-settings'|'focus-card'|'summon-expand', …}`. The schema is `src/native/uiIntent.ts` (`UI_INTENT_EVENT`, `parseIntent`); `open-settings.section` is one of the six section ids of DESIGN.md §6.12 (`you`, `bots`, `connections`, `permissions`, `vault`, `usage`). The main window handles them. Settings is **not** a window (DESIGN.md §6.12).
- The main webview is kept alive while hidden (never destroyed), so Summon's "Open in Cindro" is instant.
- **Capabilities:** secondary windows get least privilege, for example `capabilities/popout.json` has no fs, no shell and no dialog.

### 6.5 Performance budgets (checked in CI on Linux)

| Budget | Target |
|---|---|
| Cold start to interactive (desktop) | ≤ 1.2 s |
| Cold start to interactive (mid-range Android) | ≤ 2.0 s |
| Chat open with 60 items (cached) | ≤ 100 ms |
| Thread scroll with 2,000 messages | No frame over 16 ms in the Playwright trace |
| Initial JS (gzip) | ≤ 350 KB; Stage, xterm and shiki load lazily |
| Live desktop frame decode | ≤ 8 ms at 1920 px |

---

## 7. Native layer: desktop (Rust)

All commands are typed in `src/native/index.ts`, with a browser/test fake per command. Each module has Rust unit tests, and a live check is listed in PLAN.md.

| Module | Commands / behaviour | Platform |
|---|---|---|
| `config` | Resolve the config dir and port; watch the token; read and write `remote_server.json` (0600); park/unpark | W L |
| `identity` | Ed25519 seed in the OS keychain (`keyring`: Secret Service on Linux, Credential Manager on Windows); migrate `client_identity.key`; `sign(challenge)`; `machine_id` | W L |
| `link/*` | §3–4 | W L A |
| `single_instance` | Linux: local socket `cindro-sidebar` (`toggle`/`voice`). Windows: mutex `Local\cindro-sidebar-<session>-<sha256(profile)>` + named pipe `present|voice|toggle|hotkey <combo>` → `ok|invalid`; `--present-if-running` exits 1 when not running. The binary keeps the name **`cindro-sidebar`** and the existing flags, so the Sway keybind, KDE applet and `jarvis-launch.vbs` keep working. | W L |
| `hotkey` | Windows `RegisterHotKey(MOD_NOREPEAT)`: Win+Space, falling back to Ctrl+Alt+J; parse and validate combos; a bare key is refused | W |
| `tray` | Tauri tray: left click toggles, right or double click presents, tooltip = `selectActivity` top line, balloons for reminders | W |
| `notify` | Linux `notify-send -a Cindro`; Windows toast via the notification plugin with AUMID `Cindro.Desktop` (set at start; the installer stamps the shortcuts); focus-aware | W L |
| `layer_shell` | Linux Dock: GTK window + `gtk-layer-shell` (top layer, anchors top/right/bottom, exclusive zone 540, namespace `cindro-sidebar`, keyboard on demand). The role must be set **before the first map**, so the Dock is a separate hidden-created window. Falls back to a normal right-edge window off wlroots or on X11. | L |
| `overlay` | One window per monitor. Linux: layer-shell overlay layer, exclusive zone 0, keyboard exclusive, empty input region. Windows: `WS_EX_LAYERED|TRANSPARENT|TOPMOST|NOACTIVATE|TOOLWINDOW`. Both: `set_ignore_cursor_events(true)`. Esc → `take_over.cancel` + `session.cancel`. `--driving-demo`. | W L |
| `window_modes` | Linux: Float / Dock / Hide persisted. Windows: placement persisted (250 ms debounce), Dock to edge (session only), `present()` restores and focuses | W L |
| `reduced_motion` | KDE `kdeglobals AnimationDurationFactor`, `gsettings enable-animations`, Windows `SPI_GETCLIENTAREAANIMATION`; flag and env override; emits changes | W L |
| `tailscale` | `tailscale status --json`; TCP probe :8796 (1.5 s) per online peer; error kinds not_installed / signed_out | W L |
| `judge` | Answers `judge.request`: spawn `claude -p` (resolved path), empty temp cwd, scrubbed env, stdin payload, validated model/effort, process-tree kill on timeout → `judge.result` | W L |
| `presence` | `claude --version`, credentials presence (CLAUDE_CONFIG_DIR aware), SHA-256 fingerprint only → heartbeat caps | W L |
| `coding_provider` | Spawn `cindro-coding-provider` (PATH or `~/.local/bin`, PYTHONPATH removed) with allow-listed verbs; stream stdout lines as events | L |
| `windows_engine` | Sharing setup IPC (`jarvis-engine.exe --device-provider --desktop-setup`, CREATE_NO_WINDOW, one JSON in and out, 45 s, allow-listed keys, two-phase ack), 30 s supervisor, consent bus (`app-alive.json` every 400 ms, `consent/request.json`, atomic `reply-<id>.json`), Chrome status, `client-mode.ini` and relaunch, `lend-defaults.ini` | W (lend INI also L) |
| `mic` | 16 kHz mono s16. Linux: `pw-record` streaming PCM to stdout, falling back to `cpal`. Windows: `cpal` (WASAPI). RMS level events; VAD for hands-free; WAV wrapping | W L |
| `audio_out` | Device list and selection; FIFO MP3 queue (`rodio`); barge-in stop | W L |
| `oauth_loopback` | `127.0.0.1:<random>/cb`, 5-minute life; returns `{state, code}`; serves a "Cindro is connected" page | W L |
| `folder_sync` | Per-bot three-way merge every 30 s and on `workspace.changed`; `notify` watcher; skips hidden files, links and files over 16 MB; conflict copies `name (laptop).ext`; the first sync never deletes; `--sync-once bot=dir` | W L |
| `stats` | `/proc` or Win32 CPU/RAM/net; `nvidia-smi` probe every 4.5 s | W L |
| `clipboard` | Read image → downscale to 1600 px, JPEG q82; write text | W L |
| `browser_launch` | Find a Chromium-family browser on PATH or via App Paths; open `chrome://extensions`; open the extension folder | W L |
| `autostart` | Windows Run key via the launcher; Linux XDG autostart `.desktop` | W L |
| `launch_flags` | `--toggle --voice --hotkey --present-if-running --page --settings --lens --selftest --shot --pair-once --sync-once --log-ui --reduced-motion --driving-demo` (`--demo` only in fixture builds) | W L |

---

## 8. Native layer: Android (Kotlin Tauri plugins)

Each plugin is a Tauri mobile plugin (a Rust crate plus a Kotlin `@TauriPlugin` class). Non-UI logic is ported from the existing native packages (security, approvals, fcm, voice, widget, crypto, net, data, files, `com.agentphone` service). **No Compose UI code is used or ported.** minSdk 30 (the same as the Compose app: Keystore keys bound to user authentication, used for approval proofs, need API 30), targetSdk the current Play requirement. Debug builds use the application id `com.cindro.app.next.debug` (`bundle.android.debugApplicationIdSuffix`) and the label "Cindro (debug)", so a debuggable build never holds the release identity `com.cindro.app` and installs next to the release and the Compose `.debug` build.

| Plugin | Responsibilities | Instrumented tests (`androidTest`) |
|---|---|---|
| `cindro-identity` | Ed25519 seed (Tink) in EncryptedSharedPreferences backed by AndroidKeyStore; `sign(challenge)`; pinned fp and server key; launcher grant verification | Sign/verify against shared vectors; seed survives restart; wipe on unpair |
| `cindro-approvals` | Keystore EC P-256 keys `bio` (BIOMETRIC_STRONG, timeout 0, invalidated by enrollment, StrongBox if present) and `cred` (DEVICE_CREDENTIAL); attestation with the challenge as nonce; JCS canonicalisation; `signApproval(challenge, scope)` → `{key, scope, sig}` via BiometricPrompt + CryptoObject; enrolment `device.approval_key.*`; KeyPermanentlyInvalidated handling (prompts re-enrolment); `biometric.confirm(reason)` for TierGate | JCS vectors match `core/src/ApprovalProof.cpp` test vectors; key properties; enrolment signature format; emulator fingerprint via `adb emu finger touch` |
| `cindro-service` | Foreground service (dataSync, START_STICKY) keeping the Rust link alive; ongoing notification with the top ActivityLine and **Stop all** (`estop.trigger`); battery policy; boot restart | The service starts and survives activity destruction; Stop all reaches a fake server |
| `cindro-push` | FCM (gated by build flag + `google-services.json`); `push.register` after auth and on rotation; data-only routing by `kind`; notification channels (attention, updates, urgent, digest, important, briefs, wake, approvals) with the bot face as large icon; seen-set of 300; `notify.ack`; Later / Not important actions; approval heads-up with full-screen intent and a public redacted version; `ApprovalActivity` (showWhenLocked, turnScreenOn, requestDismissKeyguard); Deny receiver with `goAsync` | Routing table per kind; dedupe across live/FCM/replay; deny works without biometric; lock-screen activity flags |
| `cindro-voice` | AudioRecord (VOICE_RECOGNITION) 16 kHz PCM → WAV; level meter; FIFO TTS playback (USAGE_ASSISTANT); wake-word foreground service (microphone type, SpeechRecognizer prefer-offline); assistant role / VoiceInteractionService; Quick Settings tile | WAV header; FIFO order; the wake service posts its notification with Stop |
| `cindro-widgets` | Live card AppWidgets (size tiers, `requestPinAppWidget`, configure activity, bindings that survive process death); headless bitmap renderer for the widget DSL; launcher preview store (max 20, wiped on revoke); bot face widget | Renderer golden bitmaps; bindings persist; wipe on revoke |
| `cindro-phone` | Vendored agent-phone service (non-UI): WS client, audio pipeline, Telecom ConnectionService, CallScreeningService, SmsManager `send_sms`, relay puck (Bluetooth HFP, AEC, noise suppression), boot receiver and reconnect worker, incoming-call activity; exposes `AgentPhoneClient` to JS | Frame encode/decode; state machine; SMS permission-denied path; screening event flow against a fake server |
| `cindro-files` | FileProvider open/share for `file.offer`; SAF picker for upload; share target → Inbox Captures; cache downloads with sanitized names; SHA-256 verify | Name sanitization; size limits; share intent extraction |
| `cindro-pair` | Uses `tauri-plugin-barcode-scanner` for the QR; parses `jarvis://pair`; POST_NOTIFICATIONS / full-screen-intent / battery-exemption permission helpers for `<PhoneSetup>` | URI parsing; permission state reporting |

`FLAG_SECURE` is set by `cindro-identity` while a `<SecureField>` is focused, and on the approval and unlock screens.

---

## 9. Security

- **Admin token never reaches JS.** Rust reads it and builds the URL. The webview cannot read `$HOME/.config/jarvis` (Tauri fs scope excludes it).
- **Secure cards.** `<SecureField>` holds the value in a DOM ref. On submit it calls `link.call(method, params, {secure:true})`:
  - It skips the outbox, the Query cache, devtools frame recording, `--log-ui` and the fake-daemon recorder.
  - The Rust link redacts the params from its own logs.
  - The value is zeroed after send.

  The model never sees it, because the call goes straight to Core (`vault.add`, `connector.*.set`, …) and the chat receives only Core's "saved" event. A unit test with a spy logger and a Playwright test that scans every captured frame, log line and storage key enforce this.
- **CSP:** `default-src 'self'; img-src 'self' data: blob:; style-src 'self'; connect-src ipc: http://ipc.localhost; frame-src cindro-app: http://cindro-app.localhost`. There is no remote script. The bot-app scheme has a different origin per platform: `cindro-app://<botId>/` on Linux (WebKitGTK), `http://cindro-app.localhost/` on Windows (WebView2) and Android. Both are listed; never widen `frame-src` to `http:` or `*`. The dev policy (`devCsp`) adds `connect-src ws:` for the Vite HMR socket (`ws://127.0.0.1:1420` on desktop, `ws://<TAURI_DEV_HOST>:1421` on a phone). The browser test layers serve the production policy minus the IPC sources from `vite preview` (`tools/csp.ts`), so the Playwright smoke reports CSP violations the webview would.
- **Bot apps (ST.App)** load from a custom protocol `cindro-app://<botId>/` into an iframe with `sandbox="allow-scripts allow-forms"` (no `allow-same-origin`), so they get no IPC access. They communicate only through a narrow `postMessage` schema.
- **Markdown** is sanitized (`rehype-sanitize` with a strict schema). The daemon's QR SVG is sanitized with DOMPurify's SVG profile before rendering.
- **Approvals** are never optimistic. Proofs are signed only in native code. The JS layer never sees key material.
- **Host-only methods** are hidden for remote roles, and the server still enforces them.
- **Tauri capabilities** are least privilege per window. The `shell` plugin is not enabled; process spawning happens only in the named Rust modules with allow-listed arguments.

---

## 10. Testing strategy (strict TDD)

**Rule: no production code without a failing test first.** Every unit PR shows the red test commit before the green implementation commit, and reviewers check the history. Coverage gates (lines ≥ 90% in `protocol/`, `store/`, `cards/`; ≥ 80% overall) are a floor, not the goal.

### 10.1 Layers

| Layer | Tool | What | Runs |
|---|---|---|---|
| Unit | **Vitest** + `@testing-library/react` + `happy-dom` | Reducers (event in, state out), selectors (`selectActivity` ladder table), protocol pieces with `FakeLink`, copy and glossary, layout math (§3.1 sums), face math vs `design/face-fixtures.json` (within 1e-3) | Every push |
| Component | Vitest + Testing Library + `user-event` + `axe` (vitest-axe) | Each primitive, card and screen with `FakeLink`, written first. Asserts role, label, focus order, plain words, required actions, and motion token names (Motion mocked) | Every push |
| Rust | `cargo test`, `cargo clippy -D warnings` | Link handshake (shared vectors), backoff, outbox, frame split, config resolution, single-instance protocol, folder-sync merge table, redaction | Every push |
| **Contract (live)** | Vitest project `contract` + Rust `tests/contract.rs` | `WsLink` and the Rust link against a **real `build/daemon/jarvisd`** (§10.2). Every method in the app registry is exercised at least once for shape (Zod) and error codes. Contract C: mint a code via control `devices.pair_start` → pair → reconnect with challenge → `capabilities` → heartbeat → revoke → terminal close | Every PR (Linux CI image has the C++ build) |
| Fake daemon | Node WS server replaying **recorded cassettes** | Deterministic flows for e2e and visual tests. Cassettes are **recorded from the real daemon** by the contract harness (`--record`) and redacted; nightly re-record plus diff flags protocol drift | Every PR |
| E2E (fake) | **Playwright** (Chromium, WebKit as the WebKitGTK proxy) against the Vite app + fake daemon | Every DESIGN.md §10 flow and every screen's empty, error and offline state | Every PR |
| **E2E (live)** | Playwright against the app + **real jarvisd** (+ mock brain) | The same specs tagged `@live`: send → stream → final; Stop → Stopped; approval request → respond with recovery PIN; question answer; job lifecycle; settings `needs_approval` path; pairing a fake phone via the Rust contract helper; reconnect with `since_seq` replay | Every PR (Linux), nightly (Windows) |
| Visual | Playwright `toHaveScreenshot` | Every screen × {dark, light} × {390×844 compact, 1280×800 expanded, 1440×900 large} × {normal, reduced motion}; frozen clock and seeded faces; bundled fonts | Every PR; baselines updated only with reviewer approval |
| Desktop shell | `tauri-driver` (WebDriver) on Linux (Xvfb + a headless wlroots compositor for layer-shell) and Windows | Launch, token read, connect to live jarvisd, `--selftest` exit 0, `--shot`, single instance (`--toggle`, pipe `present`), Dock surface created, overlay click-through flag set | PR (Linux), nightly (Windows) |
| Android | Gradle `connectedAndroidTest` on an emulator (API 34, Google APIs) + Robolectric for pure-JVM pieces | Plugin tests (§8 table); a live handshake against jarvisd reachable at `10.0.2.2`; biometric via `adb emu finger touch` | Nightly + on plugin changes |
| Live smoke scripts | The repo's existing `scripts/*.py` style | `app_live_smoke.py`: starts jarvisd, runs the built app with `--selftest --log-ui`, asserts `uistate:` lines for connect / chat / approval | Pre-merge on the self-hosted runner |
| Lint | ESLint + `eslint-plugin-cindro` (`tools/lint-rules`), stylelint, `tsc -b`; token freshness (`bun design/gen_tokens.ts --check`) and `tools/method-inventory.ts` run as unit tests | The cindro rules, none of them on `*.test.ts(x)`: `no-raw-style-values` (no raw hex, rgb, durations or curves outside the generated tokens); `empty-state-action` (EmptyState/ErrorState need a written-out `action`); `glossary-copy` (DESIGN.md §9 plain words and allowed phrases, and no dead-end copy, in `src/copy` and `.tsx`); `no-faint-on-raised` (faint text only on bg/s1/s2); `no-secret-log` (no secrets passed to a logger, in `src/`, `tests/`, `tools/` and `design/`); `one-primary-per-card` (one primary action per card, counting CommitButton, HoldButton, EmptyState and ErrorState); `no-raw-ids-in-simple` (ids, fingerprints and hashes only in Detailed); `no-raw-motion-values` (motion from `design/motion.ts`, timers from `wait()`, no `setInterval` in components); `no-link-in-components` (no link, Tauri IPC, fetch or sockets outside `services/`, `native/`, `protocol/`, `query/`) | Every push |
| a11y | `@axe-core/playwright` per screen + keyboard-only specs | Zero serious violations; focus order snapshots | Every PR |

### 10.2 The live jarvisd harness (`tests/contract/harness/jarvisd.ts`)

1. Create a temp dir and set `HOME`, `JARVIS_CONFIG_DIR` and `JARVIS_DATA_DIR` inside it.
2. Write `config.toml` with free ports for `[ports]` control and device. Unit F07 verifies the key names against `core/` config parsing.
3. Spawn `build/daemon/jarvisd` with `JARVIS_DEVICE_HEARTBEAT_MS=1000` for fast liveness tests.
4. Wait for `admin/admin_token` and a successful `ping`.
5. **Brain for deterministic turns:** start `mockBrain.ts`, a local OpenAI-compatible HTTP server with scripted streams (text, tool calls, `start_job`, `ask_user`, approval-triggering commands). Configure the API brain's base URL to it.
   - Unit F07 must confirm that ApiBrain accepts a custom base URL. If it cannot, F07 adds a **test-only scripted brain** behind an env flag in a separate Core PR, with its own ctest, and production behaviour unchanged.
6. Tear down with SIGTERM, then remove the dir. On failure, logs are attached to the CI artifact.

`ctest` and the Python smoke scripts stay the Core's own gates. The app's contract suite **adds** coverage from the client side.

### 10.3 TDD workflow per unit (summary; PLAN.md has the gate)

1. Write the failing tests: unit and component tests, a contract case if the unit adds methods, a Playwright spec against the fake daemon, and a `@live` spec when the flow touches Core.
2. Implement until green, keeping the component pure, the effects in services and the copy in `copy/`.
3. Record or refresh cassettes from the live harness when the protocol surface changes.
4. Add screenshot baselines.
5. Run the full gate locally: `bun run verify`, which runs lint, typecheck, unit, contract, e2e:fake, e2e:live, visual and cargo.
6. Open the PR and pass the review gate.

---

## 11. Packaging, updates, versions

| Platform | Package | Notes |
|---|---|---|
| Linux | `.deb` + AppImage (Tauri bundler); `packaging/install.sh` builds the app with `cargo tauri build --no-bundle` and installs the binary as `~/.local/bin/cindro-sidebar` plus the `.desktop` file (StartupWMClass matches the Tauri window class) | systemd user units for Core are unchanged. Sway drop-in and KDE applet are unchanged (same command and flags). |
| Windows | The Tauri app exe ships **inside the existing Inno Setup installer** (`windows/installer/jarvis.iss`) in place of the Qt UI. WebView2 Evergreen bootstrapper is included. | AUMID `Cindro.Desktop` on shortcuts; Run key via `jarvis-launch.vbs`; `--present-if-running` contract kept; client-mode INI kept. Gap for N09: the Tauri NSIS bundle stamps its shortcut with the AUMID `com.cindro.app` (the identifier), not `Cindro.Desktop`; the Inno shortcuts (or `nsis.installerHooks`) must set it. |
| Android | AAB + APK via `cargo tauri android build` | `versionCode`/`versionName` bump on every shippable change (repo rule, enforced by `scripts/check_android_version_bump.sh`). FCM is enabled only when `google-services.json` is present. |

**Preview installers (until the R milestone).** The CI installers (`app-desktop-linux`, `app-desktop-windows`) build with `src-tauri/tauri.preview.conf.json`: product "Cindro Preview", binary `cindro-preview`, deb package `cindro-preview`, Start-menu folder "Cindro Preview". They install next to the Qt Cindro (Inno `Cindro` shortcuts, `~/.local/bin/cindro-sidebar`) without shadowing it: NSIS's running-app check and the `.desktop` `Exec=` both go by the binary name. The base config keeps the product identity (`Cindro`, `cindro-sidebar`) for R01–R04.

**Updates.**

- Core and the desktop app ship together. `update.apply` (Core) runs `packaging/update.sh` on Linux and `windows/scripts/update.ps1` on Windows, which reinstall both. The app shows Updates in Settings and restarts itself after the reinstall (the Rust `process` relaunch).
- A **standalone client** install (AppImage on a laptop with no local Core) uses `tauri-plugin-updater` with signed manifests from GitHub Releases.
- Android updates through the store or a sideloaded APK. Core's `update.check` shows "A newer phone app is available" with a link.

**Versions.** The app version follows the repo release (auto-release on merge to main). `About` shows the app and Core versions. A protocol mismatch (an unknown required method or a schema failure in dev) shows "This app is newer than your Cindro Core · Update Core" with an action.

---

## 12. CI jobs (`.github/workflows/app-ci.yml`, plus additions to the existing workflows)

These follow the repo's flow: work on `dev` → `qa` → PR to `main`. Full gates run on PRs to `main`. The `feat/react-app` branch runs the fast jobs on push.

| Job | Runner | Steps |
|---|---|---|
| `app-lint` | ubuntu | `bun install --frozen-lockfile`, `bun run lint` (eslint `--max-warnings 0` with `eslint-plugin-cindro`, then stylelint on `src/**/*.css`), `bun run typecheck` (`tsc -b`: app and node projects). Token freshness (`bun design/gen_tokens.ts --check`) and the method inventory run in `app-unit` as unit tests |
| `app-unit` | ubuntu | `vitest run --project unit --project component --coverage` |
| `app-rust` | ubuntu + windows | `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` |
| `app-contract` | the Linux CI image (Qt + C++ toolchain) | Build `jarvisd` (`cmake -S . -B build -G Ninja && ninja -C build jarvisd`), then `vitest run --project contract` and `cargo test --test contract` |
| `app-e2e-fake` | ubuntu | Playwright (chromium, webkit) against the fake daemon |
| `app-e2e-live` | the Linux CI image | Playwright `@live` against the built jarvisd + mock brain |
| `app-visual` | ubuntu (pinned fonts and image) | Playwright screenshots; artifacts on diff |
| `app-desktop-linux` | the Linux CI image | `cargo tauri build` (deb + AppImage); `tauri-driver` smoke against live jarvisd; `--selftest` |
| `app-desktop-windows` | windows (self-hosted lab where available) | `cargo tauri build`; Inno Setup packaging dry run; `tauri-driver` smoke (nightly against a Windows Core) |
| `app-android` | ubuntu | `cargo tauri android build --apk`, Kotlin unit tests (Robolectric), version-bump check |
| `app-android-instrumented` | ubuntu with KVM (nightly and on `app/plugins/**` changes) | Emulator API 34, `connectedAndroidTest`, live handshake against jarvisd |
| `app-cassette-drift` | nightly | Re-record cassettes from live jarvisd; fail on unexpected protocol diffs |

The existing `linux-ci`, `windows-build` and `android-build` workflows gain the app build in milestone M6. The QML and Compose UI jobs are removed in M7 (PLAN.md).
