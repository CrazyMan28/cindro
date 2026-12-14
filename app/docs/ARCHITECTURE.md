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
| Styling | **vanilla-extract** (zero-runtime, typed) over **CSS custom properties** generated from the app's own `app/design/tokens.json` (B+, Rule 0) | Raw hex outside `tokens.css` is a stylelint error |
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
    gallery/         Gallery.tsx (VITE_GALLERY=1 visual stories) framesProbe.ts (F12: decodeFrame for the
                     8 ms check, `/?frames-probe`, test bundle only)
    design/          tokens.css tokens.ts (generated) theme.css.ts motion.ts
    face/            spec.ts (typed design/face-spec.json, the Rule 0 exception) faceMath.ts (sampler, keyframes)
                     faceState.ts (Core's ladder mirror, clientFaceState, labels) personality.ts (tempo, tricks,
                     blink and glance plans) Face.tsx (SVG + Web Animations, FaceHandle) face.css.ts
    protocol/
      link/          CoreLink.ts (interface + BaseLink) TauriLink.ts WsLink.ts FakeLink.ts
                     localResume.ts (F06: the TS outbox and resume steps WsLink and FakeLink run)
      contractA/     registry.ts (defineMethod) methods/*.ts (Zod schemas per family) frames.ts
                     errors.ts events.ts (F06)
      contractC/     capabilities.ts tierGate.ts launcherGrant.ts handshake.ts
      agentPhone/    AgentPhoneClient.ts CorePhoneBridge.ts NativePhoneBridge.ts frames.ts
      frames/        binaryFrame.ts (u32 BE header ≤4096 + JPEG ≤2 MiB; splitFrame, decodeFrame, drawFrame)
                     watches.ts (F12: shared desktop watches) testFrames.ts (test helpers)
      redact.ts  requestId.ts  timeouts.ts  backoff.ts
      outbox.ts (F06: Outbox, OutboxStore, memoryStore/browserStore)  resume.ts (F06: Cursor,
                     SubscriptionUnion, subscribeParams, eventsSince, ReplayCounter)
    store/           ingest.ts (one reducer: sessions, sessionBots, jobs, approvals, questions, calls,
                     security) connection.ts (F06) clock.ts reminders.ts view.ts
                     selectors/activity.ts (selectActivity) selectors/security.ts
                     (later units add their slices: see §5.1)
    query/           client.ts keys.ts invalidation.ts (event → query keys) persist.ts (F09)
    routes/          router.tsx (code-based routes, F09) search.ts (params and fallbacks) pages.tsx
                     (the places' frames; a page body waits for Core: Ready, X9)
    shell/           Shell TopBar BottomBar (+ the compact strip) NavLinks AskBar (+ the Ask dialog,
                     S10 fills it) ConnectionPill LivePill NowPill StopButton CindroFace (+ the Cindro
                     sheet) Toaster layers layerStack urlLayer (?sheet= ?ask=) dialog (focus, grow
                     from the trigger) MotionRoot useReducedMotion hooks layout.ts shell.css.ts (F09)
                     ActivityRail (S02) NowSheet (S07); no Spine, TitleBar or Lens
    services/        services.ts (stores, toasts and the hooks components use) AppProvider.tsx
                     linkFactory.ts (TauriLink, or the VITE_DEV_LINK WsLink) (F09)
    screens/         wake/ connect/ home/ bots/ chat/ panel/ stage/ inbox/ call/ voice/ settings/ overlays/
                     (M1 on: each replaces its F09 frame in routes/pages.tsx. bots/ is the /team
                     routes, stage/ the /team/$botId/task/$kind routes, settings/ the panels inside
                     the Cindro sheet's tiles; there is no Spine, Settings tab or settings window)
    cards/           registry.ts NoticeCard ApprovalCard QuestionCard JobCard PlanCard TodoCard
                     SetupCard/* SecureFieldCard ConnectorCard DeviceCodeCard FileOfferCard DiffCard ...
    ui/              Button CommitButton HoldButton Toggle3 EmptyState ErrorState Skeleton NextLane
                     SecureField CopyButton IntentChip AskCindro ReceiptPill HostOnlyNote
    native/          index.ts (typed wrappers over Tauri commands; no-op fakes in browser/test)
                     uiIntent.ts (the cross-window `ui-intent` schema, §6.4)
    copy/            strings.ts glossary.json (the one glossary source) glossary.ts
                     intents.ts (the composer's IntentChip table, S05)
  src-tauri/
    Cargo.toml build.rs (declares the app's commands) tauri.conf.json capabilities/*.json
    src/
      main.rs lib.rs
      link/          mod.rs control.rs (ControlConn, redact) manager.rs (the app-wide Link,
                     reconnect loop, Emitter, F06 resume steps) tauri_cmds.rs (link_connect/call/close; F06
                     link_send/watch/outbox/outbox_retry/outbox_discard; F12 link_frames/link_frames_ack,
                     window_closed) backoff.rs
                     frames.rs (F12: also split_binary) frame_router.rs (F12: per-window frame credit)
                     device.rs (one Contract C handshake) handshake.rs heartbeat.rs
                     device_conn.rs (DeviceConn supervisor, DeviceEmitter) device_cmds.rs
                     (device_pair/connect/call/close) outbox.rs resume.rs subscriptions.rs agent_phone.rs
      config.rs      (admin_token, config.toml ports via the daemon's flat parser, remote_server.json)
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
    contract/        harness/{jarvisd,mockBrain,ports,session,proxy}.ts *.contract.test.ts link-conformance.ts
                     outbox-conformance.ts (F06) fakeDaemon.ts (FakeCore behind a WebSocket)
                     fakeTauri.ts (FakeCore behind fake IPC; F06: the outbox via LocalResume, as Rust)
    vectors/         frames.json backoff.json handshake.json outbox.json resume.json binary-frames.json
                     (F12) (shared by the TS and Rust tests)
    fake-daemon/     server.ts recorder.ts cassette.ts record.ts cassettes/*.json
    e2e/             *.spec.ts (Playwright; fake + live projects)
    visual/          *.visual.spec.ts (screenshots)
  tools/
    method-inventory.ts   (checks registry ⊆ Core's dispatch ∪ FEATURES.md Core gaps; CLI exits 1 on drift)
    lint-rules/           eslint-plugin-cindro (no-raw-style-values, empty-state-action, glossary-copy,
                          no-faint-on-raised, no-secret-log, one-primary-per-card, no-raw-ids-in-simple,
                          no-raw-motion-values, no-link-in-components)
```

The app's own generator, `app/design/gen_tokens.ts`, writes `app/src/design/tokens.{css,ts}` from `app/design/tokens.json`; `bun run tokens:check` (`--check`) fails on drift. It never reads the repo-root `design/` folder (Rule 0).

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
- **Rust link** behaviour (handshake, backoff, outbox, frames) is tested in Rust (`cargo test`), with the same JSON test vectors as the TS suite under `tests/vectors/`. The app-wide `Link` (`link/manager.rs`) emits through an `Emitter` trait, so its reconnect loop, generations and window refcount are tested against a local WebSocket server without a Tauri `AppHandle` (`tests/link_state.rs`).

---

## 4. Protocol layer

### 4.1 `CoreLink` API (TS)

```ts
type LinkState = 'idle' | 'connecting' | 'connected' | 'offline' | 'no_token' | 'blocked';

interface CoreLink {                                   // F04, src/protocol/link/CoreLink.ts
  readonly state: LinkState;
  readonly role: 'admin' | 'client' | 'phone';         // F05: admin app (Contract A) or a paired device
  readonly capabilities: Capabilities | null;          // F05: the last auth ack's map; null for admin
  readonly nextRetryAt: number | undefined;            // epoch ms of the next automatic reconnect
  readonly attempt: number;                            // reconnects scheduled since last connected
  connect(): Promise<void>;                            // rejects with a CoreError (offline, no_token, no_admin_key…)
  retryNow(): Promise<void>;                           // "Retry now": reconnect at once, backoff starts over
  close(): void;
  call<M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts): Promise<ResultOf<M>>;
  callRaw(method: string, params?: Params, opts?: CallOpts): Promise<unknown>;
  onState(fn): Unsubscribe;  onEvent(fn): Unsubscribe;  onDiagnostic(fn): Unsubscribe;
  events(): AsyncIterable<CoreEvent>;                  // overflow past 1000 → diagnostic {kind:'dropped'}
  setRetryDelays(ms: readonly number[]): void;         // in_progress retry pacing
  // F06 (§4.4):
  watchSessions(ids: readonly string[], seen?: Record<string, number>): Unsubscribe; // one caller's share of the union
  send(msg: OutboxMessage, opts?: { secure?: boolean }): Promise<SendOutcome>;      // session.send through the outbox
  outbox(): readonly OutboxItem[];  onOutbox(fn): Unsubscribe;
  retrySend(requestId: string): Promise<void>;  discardSend(requestId: string): void;
  // F12 (§4.5):
  onFrame(fn: (f: BinaryFrame) => void): Unsubscribe;    // split binary frames (desktop.frame, mirror.frame)
}
interface CallOpts {
  timeoutMs?: number | null; requestId?: string;
  reason?: string;                                     // F05: the phone's fingerprint prompt text (TierGate)
  secure?: boolean;                                    // F05: never recorded (§9); F06: never queued, offline → offline_secure
}
type SendOutcome = { status: 'sent' | 'queued'; request_id: string };
```

A device link (`role` client or phone) runs its TierGate in `callRaw` before anything is sent, and only while connected, so a phone is never asked for a call that cannot go. Errors take the link's role for their copy. Owed by later units: `lease()` (`widget.viewing`, L01), `signal` in `CallOpts` (L units). Binary frames arrived with F12 as `onFrame`.

- **States.** `idle` before `connect()` and after `close()`; `connecting`; `connected` only once Core has answered the first `ping` (Core accepts the WebSocket upgrade before it checks the key and then refuses with close 1008, so an open socket proves nothing); `offline` with `nextRetryAt`/`attempt` while a reconnect is scheduled; `no_token` when the key is refused or missing (no retry); `blocked` (Contract C fp mismatch, F05). TauriLink receives `{state, retryInMs?, attempt?}` on `link://state`, and `link_connect` returns the state it reached.
- **Typing.** `contractA/registry.ts` holds the table; `contractA/methods/*.ts` declares each method as `defineMethod('session.send', ParamsSchema, ResultSchema, { timeoutMs, mutating, hostOnly })`. `MethodName`, `ParamsOf<M>` and `ResultOf<M>` derive from it by declaration merging. A method exempt from X4 is never `mutating`. Events are a plain table in `events.ts` (F06): one zod schema per event name and the list of every `NormalizedBrainEvent` kind; `parseEvent` never throws and returns `known:false` for anything it does not know (no `defineMethod`, no declaration merging).
- **Validation.** Dev and test builds check params and results with Zod and fail loudly (`ShapeError`). Release builds still `safeParse` every result and log a `shape` diagnostic instead of throwing; nothing is skipped. Unknown event kinds go to `NoticeCard`, never to a crash.
- **Correlation.** Responses are matched by `id`, never by order. Each request gets a monotonic id from the link that sends it (Rust for TauriLink).
- **Timeouts.** Default 15 s. Deferred families (`outpost.*`, `proxmox.*`, `proxmoxop.*`) get 300 s. `voice.*` gets 60 s. `desktop.watch` gets 60 s: Core answers a watch at once (waking a live desktop first can take a while), and a bound keeps a lost answer from leaving a shared watch "being made" for ever; the watch itself lasts until `desktop.unwatch` or the socket's end. A timeout rejects with `TimeoutError` and the transport forgets the call, but a late response is still reported as a `late` diagnostic.
- **Idempotency.** Every `mutating` call gets `params.request_id` (a UUIDv7) unless the method is exempt (FEATURES.md X4). A caller's `requestId` longer than 128 characters is refused client-side with `bad_request` (Core silently ignores longer ids). Retries reuse the id. `idempotent_replay:true` is treated as success. `in_progress` waits and retries with the same id (250 ms → 2 s, at most 5 attempts).
- **Errors** map to `CoreError{code, message, copy}`; every rejection, connect included, is a `CoreError` (`asCoreError`). `copy` is `{what, why, fix}` (DESIGN §5, what `ErrorState` shows): `copy/strings.ts` `errors` has all three for every code, and `errors.ts` maps each to one fix action (Retry, Go back, Open settings, Repair, …). Offline reads "cindro-core isn't reachable · Retry" (X9). Examples: for example `independent_authorization_required` → "Set a recovery PIN", `unavailable` → "Cindro Core is restarting · Retry", `unknown_method` → "This app is newer than your Cindro Core · Update Cindro Core". `forbidden` reads "This app needs Cindro's admin key · Repair" for the admin app and "This device can't do that" for a client or phone role (`errorCopy(code, {role})`, string key `forbidden_client`). Desktop viewing (F12, `desktop.watch`) has `no_agent_desktop`, `desktop_busy` and `closed`, each with its own words and Retry. App-only codes have words too: `not_confirmed` (the phone's fingerprint prompt was declined), and the device refusals `fp_mismatch`, `bad_server_sig`, `no_server_proof`, `not_paired`, `bad_signature`, whose fix is "Pair again".
- **Method inventory check.** `tools/method-inventory.ts` greps the dispatch tables in `daemon/src/ControlServer*.cpp` and `DeviceServer.cpp` and checks that the app registry ⊆ Core's methods ∪ the Core gaps in FEATURES.md. `bun tools/method-inventory.ts` exits 1 and names the drift; `app-lint` runs it.

### 4.2 Contract A (local admin, desktop)

- **Config dir:** `$JARVIS_CONFIG_DIR`, else `$HOME/.config/jarvis`. The same rule applies on Windows (`%USERPROFILE%\.config\jarvis`), never `%APPDATA%`.
- **Token:** `admin/admin_token`, falling back to `control_token` only when the daemon is pre-E44 and the admin token is missing. The engine token gets `forbidden` for almost everything, so the UI then shows "This app needs Cindro's admin key" with a Repair action. The token is read in Rust only.
- **Port:** `config.toml` `[ports] control` or top-level `control_port` (default 8795), read with the daemon's own flat line parser (`Config::parseToml`): quoted values, inline comments and lines that are not valid TOML elsewhere in the file never break it, and the last value wins. Rust watches `config.toml` and `admin_token` and reconnects when they change.
- **On connect** (in order). Steps 5, 7 and 8 run inside the link itself on every connect (Rust for TauriLink, `LocalResume` for WsLink and FakeLink; §4.4), not in `store/connection.ts`, which only mirrors the link's state, outbox and replay count. The other steps belong to the screens and stores that need them (S units):
  1. `ping`.
  2. `ui.prefs.get`, `ui.manifest.get`.
  3. `approval.list`, `question.list` (cards are never in history).
  4. `phone.event.subscribe{on:true}`, `widget.subscribe{on:true}`.
  5. `session.subscribe{session_ids: union, mode:"replace", since_seq}`.
  6. Re-assert `widget.viewing` leases.
  7. `events.since{gseq}` for global topics.
  8. Flush the outbox.
  9. `agent_desktop.info`.
- **Backoff:** 1 s doubling to 30 s with ±20% jitter. Never reopen a socket that is still connecting (Rust serialises opens; WsLink dedupes `connect()`). "Retry now" resets the backoff and, in Rust, wakes the running loop. `close()` bumps a generation, so a retry timer, a sleeping loop or an in-flight connect from before it is a no-op and never reports `connected`.
- **One link, many windows.** Each window holds the Rust link by its label (`link_connect`); `link_close` from one window releases only its hold, and the last one closes the socket. Every close emits `idle`.
- **A refused key.** jarvisd before PR #854 sends close 1008 but keeps the TCP connection, so a browser-style client sits in `CLOSING` and never fires `close`. WsLink therefore treats a socket that closes during the ping handshake as a refused key, and a call that finds the socket `CLOSING` as a drop. Rust (tokio-tungstenite) reads the 1008 frame directly.
- **Local-only file buses** (questions dir, `widgets.jsonl`, `agent_pointer.jsonl`) are read in Rust only when the link is local, and are surfaced as synthetic events with the same shape as their WS equivalents. In remote mode the WS events are the only source.

### 4.3 Contract C (Android phone, remote desktop client)

- **Endpoint:** `ws://<host>:8796/device/ws` (cleartext is allowed; security comes from Tailscale plus the signed handshake). Android allows cleartext through `network_security_config` scoped to the tailnet range and loopback.
- **Pairing:** the QR is `jarvis://pair?host=<host:port>&code=<code>&fp=<fp>` (`parsePairPayload` / `parse_pair_payload`). `{hello:true, device_pubkey, name, pair_code, kind, platform, machine_id}` (no `client_nonce`) → `{ok, paired, device_id, fp, server_pk, capabilities}`. The ack is plaintext, so the **QR fp is the trust anchor**: the app pins the QR fp and the ack's `server_pk`. If the ack's fp or `sha256(server_pk)` disagrees with the QR fp, a client refuses (`fp_mismatch`) and a phone keeps the QR pin with a warning (Android PairingViewModel). Only a code typed without a QR fp is trust on first use. Desktop hello `kind` is `laptop` (a battery is present) or `pc`.
- **Reconnect:**
  1. Send `hello{client_nonce:32B}` and receive `{challenge, server_sig, server_pk}`.
  2. **Verify** `server_sig` over `"cindro-server-auth-v1"+nonce+challenge` against the pinned `server_pk`, and check `sha256(server_pk)[0:16 hex] == fp`.
  3. Send `{sig: ed25519(challenge)}` and receive `{ok, authed, device_id, fp, capabilities, heartbeat_ms, launcher_preview_sig?}`.
- **fp mismatch:** desktop shows `blocked` and requires a re-pair; Android shows a soft warning (FEATURES.md C.reconnect-auth), but only when the server's proof verifies against the key it presents (`verifyPresented`); otherwise it is `bad_server_sig` and blocked. A warned phone gets no launcher grant. Verification is strict Ed25519 (`verify_strict`).
- **Launcher grant:** kept only when it verifies, the ack's `device_id` is this device's own id and the ack's `fp` is the pinned one (TS `LauncherGrant`, Rust `device.rs`), like Android `applyPreviewGrant`. Core issues it on every reconnect while the device is not stopped, for both roles.
- **Closes:** Core closes every device socket with 1008, missed heartbeats included, so only the reason decides (Rust `CloseReason::Policy(reason)`; a 1008 "unauthorized" on the control port still means a refused admin key → `no_token`). Handshake errors (id 0: `not_paired`, `bad_signature`, …) and the revoked, not-paired and bad-signature closes are terminal with no retry, and wipe launcher preview grants. A kill-switch close ("device stopped by a kill switch") also wipes the grants but is **not** terminal: Core keeps the device paired, so the app retries with backoff, like Android, and gets no grant until the switch is cleared. "the same machine came online as another OS" (E04.09: Core kicks the other device ids with the same `machine_id`) is terminal without a wipe (`blocked{same_machine}`), so two apps on one machine never kick each other in a loop; the desktop app migrates the Qt app's `client_identity.key`, so both are the same device id and the case does not arise between them.
- **Backoff:** 500 ms·2^n, capped at 15 s, then ±20% jitter, so the longest wait is 18 s. **Heartbeat:** `device.heartbeat{caps?, resources?}` every `next_heartbeat_ms` (clamped to 1 s–5 min; the first goes at once). `caps` and `resources` are JSON **objects** (Core reads them with `toObject()`) and are omitted when there is nothing to report; Core keeps the last caps (`devices.list` shows them). Desktop clients also send `ping` every 10 s for the latency label.
- **DeviceConn (Rust, `device_conn.rs`):** the supervisor behind the Tauri commands `device_pair` / `device_connect` / `device_call` / `device_close` (state on `device://state`, events on `device://event`; the pin is saved in `<app config>/device_link.json`). It reconnects with a fresh nonce, heartbeats, pings, and emits typed states through a `DeviceEmitter` trait: `connecting`, `connected{latencyMs}`, `fp_warning{latencyMs}`, `offline{retryInMs, attempt}`, `blocked{reason}`, `idle`. **WsLink device mode** (`new WsLink({url, device: {signer, pin, info, role, confirm?}})`) does the same in TS for tests and the browser-hosted dev link, heartbeat included, with `fpWarning`, `blockedReason` and `launcherGrant`.
- **TierGate (TS + native):** before any call, `capabilities.get(method)` is checked. The role is explicit: a phone must bring its fingerprint prompt (a phone gate without one throws), and for `biometric` it runs `confirm(reason)` first (Android BiometricPrompt); a declined or failed prompt is `not_confirmed` and nothing is sent. A desktop client is never asked: Core does not ask clients for a fingerprint and refuses host-only methods itself. A method missing from the map is sent as `action`, and the server decides (`forbidden`). A tier the app does not know counts as `biometric`. Stop-class methods are allow-listed and never gated. The server map is the truth, and the client never down-tiers.
- **After auth** the envelope is Contract A. A client role gets the shared dispatcher minus host-only methods, so the app hides host-only rows (FEATURES.md X8).

### 4.4 Outbox and resume

- **Outbox** (Rust, persisted to `<appData>/outbox.json`, a plain JSON file written atomically: a temp file synced to disk, then renamed): items `{request_id, client_message_id, session_id, text, images?, time_zone, queued_at, failed?}`, with `client_message_id` always equal to `request_id`.
  - Flushed in order after `session.subscribe` replay completes.
  - Each item is sent exactly once per `request_id`.
  - An item is removed on `accepted` or `idempotent_replay`. A non-retryable error moves it to the bubble's failed state with Retry/Delete.
- **Secure calls are never written to the outbox.** When offline they fail with "Connect to Cindro Core first".
- **Resume:**
  - `last_seq` per session is persisted with the outbox. `session.subscribe{since_seq}` replays, then `session.replayed` drives the "Caught up · N new" toast.
  - `events.since{gseq}` (paged by `has_more`) covers `approval.resolved`, `device.state`, `judge.verdict` and `policy.decision`.
- **F06 design** (one behaviour in TS and Rust, pinned by `tests/vectors/{outbox,resume}.json`):
  - *Where it runs.* TauriLink: in Rust (`link/outbox.rs`, `link/subscriptions.rs`, the manager's resume step; commands `link_send`, `link_watch`, `link_outbox`, `link_outbox_retry`, `link_outbox_discard`; `link://outbox` carries the items). WsLink and FakeLink: the same steps in TS (`src/protocol/outbox.ts`, `src/protocol/resume.ts`, driven by `BaseLink`), with an `OutboxStore` (browser `localStorage`, or memory in tests). `tests/contract/fakeTauri.ts` mirrors Rust with the TS classes.
  - *Core facts it relies on* (ControlServer `handleSessionSubscribe`, `replaySessionTo`, `eventsSinceResponse`; DeviceServer `devSessionSend`): `since_seq` is a map `{session_id: last_seq}` (seq is per session, `-1` replays all); only sessions in `since_seq` are replayed; the replayed `session.event` frames and then `session.replayed{session_id,last_seq}` for each session are sent **before** the subscribe response; `events.since{gseq,limit}` returns `{events:[{gseq,ts,topic,session_id?,seq?,data?}], has_more, last_gseq}`. Core's device channel keeps a `client_message_id` (as the stored user message's `message_id`, so a resend after a restart is answered from the transcript) only when it **equals `request_id`** and is a lowercase UUID; admin `session.send` ignores it and dedupes by `request_id` alone. Neither echoes it back in an event.
  - *On every connect*, after the first ping: (1) `session.subscribe{session_ids: sorted union, mode:"replace", since_seq: cursors of the union}` — always sent, an empty union means "nothing"; (2) `events.since` from the stored `gseq`, page by page while `has_more` (at most 20 pages), each entry re-emitted as `{event: topic, data, gseq}` except `session.event` topics (the replay already covered them); with no stored `gseq` one call with `limit:1` only learns `last_gseq`; (3) flush the outbox. A step Core refuses (`unknown_method`, older Core) is skipped, never fatal.
  - *Cursor.* Each `session.event` with `seq` moves that session's cursor; one at or below the cursor is a duplicate and is **dropped** before any listener sees it, so the UI gets each event once. `watchSessions(ids, seen)` takes what the caller holds (a loaded `session.history`): each cursor is set there, back or forward (`ResumeCursor.replayFrom`), and Core is asked to replay what came after it even when the union is unchanged (S04: TauriLink sends the lowest seq of one tick; the Rust link resubscribes on a replay request). A cursor move is saved with the outbox within 1 s, once per burst of events; an item change (enqueue, sent, failed, discarded) is saved at once and takes any pending cursor move with it; a drop or close writes a pending one. A `last_gseq` below the stored gseq (Core's event log was reset) moves the gseq back to it.
  - *Union.* Each caller (a window in Rust, a `watchSessions` handle in TS) holds a set; changes coalesce into one `session.subscribe{mode:"replace"}` of the union while connected: in one tick in TS, within 15 ms in Rust (two windows changing together send one subscribe). A closed window's share is dropped. In Rust a window watching at least one session holds the link like a connected one; one watching none does not. TauriLink chains its `link_watch` calls (Rust never applies an older union last), sends none while closed, and sends its union again on the next connect (Rust dropped it on `link_close`).
  - *Replay count.* Only the subscribe of a connect's resume is counted: its `session.replayed` frames are re-emitted with `count`, the new events delivered for that session. A resubscribe while connected (a chat switch) passes `session.replayed` on without a count. The chat (S04 `useCaughtUp`) counts the messages the current Simple/Detailed level shows among the `count` rows its session's resume replayed: "Caught up · N new". The `connection` store's `replayedCount` and `caughtUp` are a whole-link total, not shown.
  - *Outbox.* `send()` stamps `request_id` (a UUIDv7, or the caller's `client_message_id` when that is a lowercase UUID), `client_message_id` (always the same id) and `time_zone` (IANA), appends, saves, then flushes when connected and resumed; the same id twice gives back the item already kept. Flushing is one at a time, in order. Outcome per item: a result (`accepted`, `idempotent_replay`) → removed (`sent`); `offline`, `timeout`, `in_progress`, `unavailable`, `desktop_busy` → kept and the flush stops (`queued`): it resumes on the next connect, and while still connected it is tried again after 1 s, 2 s, 5 s, 10 s, then every 30 s; anything else → kept with `failed{code,message}` and the caller's promise rejects with that CoreError; `retrySend` clears it and flushes, `discardSend` removes it. The same `request_id` is reused on every attempt, so Core applies each item once. In Rust the link's own calls (subscribe, `events.since`, `session.send`) time out after 15 s (`LinkOpts.call_timeout`) and count as `timeout`, so a Core that stops answering never holds the flush.
  - *Secure.* `send(…, {secure:true})` and `callRaw(…, {secure:true})` are never queued: offline they reject at once with `offline_secure` ("Connect to Cindro Core first"). A secure send carries `time_zone` and `client_message_id` = `request_id` like any other.
  - *The file.* Rust moves an outbox file it cannot read (not JSON, another version) aside to `outbox.json.unreadable-<ms>` instead of overwriting it, and retries a refused rename (Windows).
  - *Limits.* The TS device link (WsLink device mode, client or phone) runs only the flush; the Rust device link (`device_cmds.rs`, DeviceConn) has no outbox yet: N03 (desktop client role) and A03 (the phone's connection service) own both, with subscribe and catch-up. Live events carry no gseq, so a catch-up after a drop can re-emit a global event the app already saw live; consumers treat `approval.resolved`, `device.state` and the rest idempotently. A watched session with no cursor (`watchSessions` without `seen`) is not replayed, only followed live: a screen that shows history passes the seqs it loaded. S04's chat watches at once, then again with `{sid: last_seq}` of its first page (`-1` when empty) once that page is in, so Core replays whatever landed between the page and the watch. Per-session cursors are never pruned. `browserStore` (localStorage) is not wired yet (S01 wires the link's store); two tabs on one key would overwrite each other's file. `approval.status` for refreshing pending cards is S06's.

### 4.5 Binary frames

- Both sides split `[u32 BE len][JSON header ≤4096][JPEG ≤2 MiB]` the same way (Rust `link::frames::split_binary`, TS `protocol/frames/binaryFrame.ts` `splitFrame`), pinned by `tests/vectors/binary-frames.json`; a header that is not UTF-8 is `header_json` on both. Rust drops a bad frame and counts it (`ControlConn::dropped_frames`, not shown anywhere yet); TS reports it as a `frame_dropped` diagnostic with its reason.
- `ControlConn` keeps at most 4 good frames for the link; when the link falls behind, the oldest goes (counted in `dropped_frames`). Rust's link sends a `desktop.frame` only to the window whose `link_call("desktop.watch")` got that `watch_id`; a `mirror.frame` goes to every window with a channel. Owners are forgotten on `desktop.unwatch` (a window may only unwatch its own; another's answers `removed:false` without asking Core), on every new connection, and on the window's close: `link_close`, or `WindowEvent::Destroyed` (`tauri_cmds::window_closed`). While other windows keep the socket, a closing window's watches are `desktop.unwatch`ed at Core, and a watch answered after its window closed is unwatched too.
- The bytes travel unchanged over a Tauri `Channel<ArrayBuffer>` opened by `link_frames`. Tauri queues channel data per webview with no bound (and `Channel::send` succeeds for a webview that is gone), so `link::frame_router::FrameRouter` sends a window at most 2 frames it has not acked; TauriLink acks each message with `link_frames_ack`, and past the credit the router keeps only the newest frame of each stream (a watch, or the mirror) for the next ack. WsLink (`binaryType = "arraybuffer"`) and FakeLink (`pushFrame`) give frames through the same `CoreLink.onFrame`. The Rust device link (Contract C, `device_conn.rs`) does not take its connection's frames yet: owed to L01.
- Watches (`protocol/frames/watches.ts`, one per link): holders of one target and mode share one Core watch; the widest width wins, and a new widest width makes the new watch before unwatching the old (a width Core clamped, thumb 96–320 and live 96–1920, is not asked for again). A holder's handle has `setWidth`, so a resize keeps the watch. A watch whose desktop is up (Core's `up`, a `desktop.changed{up:true}` for it, or a first frame) and sends no frame for 6 s is made again; one Core answered `up:false` waits, since Core starts sending by itself when the desktop wakes, and `desktop.changed{up:false}` stops the check. Errors are tried again after 6, 12, 24 and 48 s, then every 60 s; `forbidden` and `bad_request` only for a new holder or after a reconnect, and a holder that joins a failed watch hears its error. A watch cut off by the link is no error. Every watch is made again after a reconnect, since Core's watches belong to the socket (an answer from a socket that has since closed is not kept). Holders hear `onWaiting` when the picture stops (the link dropped, 6 s with no frame, the desktop went to sleep, a retry after an error worked). The last holder leaving unwatches, at once, even while a new watch is being made.
- TS decodes with `ImageDecoder` where the webview has it (Chromium: WebView2 and Android) and otherwise, if it cannot be made or fails, with `createImageBitmap(new Blob([bytes], {type:'image/jpeg'}))`. For a 1920×1080 frame in Chromium the shipped `decodeFrame` measured 4.0–4.8 ms through `ImageDecoder` and 8.0–8.5 ms through `createImageBitmap` (`tests/e2e/frames.spec.ts`; earlier runs saw up to 10.9 ms for the latter). `drawFrame` sizes the canvas to the frame, draws it and closes it. Only the newest frame waits while one decodes.
- The canvas lives outside React (`ui/canvasPortalStore.ts`, DESIGN.md shared element #5). A `CanvasSlot` borrows it with `appendChild`, so moving between slots never remounts it or loses its pixels; claims stack, a label change renames the claim in place, and with no slot it is parked off-screen. A frame source holds the key (`hold(key, rank)`); of several only the highest rank draws. With no claim and no hold for 5 s (the `canvasFree` timing token) the canvas is freed. `services/desktopFrames.ts` `useDesktopFrames(key, target, {width, mode})` ties a watch to a canvas and returns `waiting | live | error`; of several hooks on one key only the live, then widest, decodes and draws. No `CanvasPortalProvider` is mounted in the app yet (the hook and slots share a fallback set): L01 mounts it with the first view that shows a desktop.

### 4.6 AgentPhone client

The agent-phone server is a separate backend: a flat `{type,…}` WebSocket at `/ws` plus REST. It is **not** Contract A/C.

- Frames (`src/protocol/agentPhone/frames.ts`): `encodeOut` validates every frame the app may send (strict) and refuses `auth`, so the device token never enters JS; `decodeIn` parses what the server sends (loose; a call id from `callId` or `call.id`) and never throws. Both are pinned by `tests/vectors/agent-phone-frames.json`, written for A06's Kotlin tests too.
- State (`callState.ts`): `reducePhone(state, frame, me)` over Core's 14 call states (five terminal, never left once reached; a state the server adds later reads as live); `incoming` and `active` are derived; a frame that changes nothing returns the same state. Per-call transcript (newest 200): `transcript_final` is kept and the `call_message` with `source:"stt"` that repeats it is dropped (never a text dedupe); my own words are added locally (`addMyLine`) because the hub sends them only to the other side. Screening sessions by `seq`, messages by id, the hub's last `error` as `lastError`. Bounded: 100 calls (the oldest ended go first, never a live one), 500 messages, 50 screening sessions. `syncCall` and `liveCallIds` resync after a gap; `putMessages` applies listed or REST-returned messages.
- `AgentPhoneClient` (TS interface): `state`, `subscribe`, `events`, `start`, `stop`, `dial`, `accept`, `reject`, `end`, `say`, `pttStart/Chunk/End`, `screeningTakeOver/End`, `messages`, `reply`, `markRead`, `http(method, path, body)` (the phone server's REST for L06, P09 and S09; the token stays in Core or the plugin), `capabilities`. Actions resolve once the frame is written; the hub answers with frames and refuses with an uncorrelated `{type:"error"}` that lands in `lastError`. Failures are `PhoneError{code}`, one of `PHONE_ERROR_CODES` (`bad_frame`, `bad_request`, `bad_state`, `blocked_by_phone_policy`, `forbidden`, `offline`, `phone_not_configured`, `phone_not_connected`, `phone_tool_error`, `phone_unreachable`, `ptt_too_long`, `timeout`, `unsupported`) or `http_<status>`; a Core without a method is `unsupported`. Both bridges share `PhoneStore` (a throwing listener is caught and counted; local changes reach state listeners, never `events()`) and `resyncCalls` (on coming online, `GET /api/calls/:id` for each live call: ended there ends it, 404 fails it).
- **Android:** `NativePhoneBridge`. The `cindro-phone` Kotlin plugin (A06, interface `PhonePlugin`) holds the WS and authenticates by itself (`{type:'auth',token,extension:'100',clientType}`), plus the audio pipeline (PCM16 push to talk, half-duplex gate, VAD, streaming playback, on-device Piper/sherpa-onnx TTS for `tts_local`), Telecom, screening, SMS and the relay puck. It streams frames and its connection state to JS; every JS call action is one `encodeOut` frame through `send`, REST through `http`. A `message_new` for this extension is acked with `device_message_ack`. Replies use REST, because the REST reply wakes an offline agent and `device_message_reply` does not.
- **Desktop:** `CorePhoneBridge`. Core holds the token and one extension-100 socket. The bridge subscribes with `phone.event.subscribe{on:true}` (again after every reconnect; `bridge_ready` says the socket is authenticated) and hears `phone.event`: the call, dial and screening frames, plus for control subscribers `transcript_final`, `call_live_log`, `session_update`, `red_alert_ack|empty`, `conference_roster`, the hub's `error` frames, and Core's own `{type:"bridge_state", connected}`; any hub frame also means the bridge is up. It acts with **`phone.ws.send{frame}`**: Core writes one allow-listed frame (`dial`, `call_accept|reject|end`, `call_message`, `screening_take_over|end`, `device_message_ack|read|reply`, self fields `100`) on its socket, so the other party is notified exactly as from Android. The REST call verbs are not used: they only write the database. REST goes through `phone.http`, which from clients reaches only Core's route allow-list (`forbidden` otherwise; never token, `/mcp` or agent-only routes): messages, reply, read, and `/api/audio/stt` for push to talk (PCM16 recorded here, capped at 760 KiB for the server's 1 MiB body limit, `ptt_too_long` past it; the words are then said as a `call_message`). Core does not forward `tts_*` or `message_*`, so the desktop's call audio is owed to L06 and live message updates to S09; desktop mic and speaker use the Rust audio modules (N units).

### 4.7 Redaction and logging

- All logging goes through `redact.ts` and Rust `link::control::redact` (there is no `redact.rs`). These mask `token`, `b64`, `audio_b64`, `data_b64`, `sig`, `proof`, `recovery_pin`, `api_key` and any param of a `secure:true` call.
- A frame that is not Contract A is logged as a `bad_frame` diagnostic: its redacted JSON (first 200 characters), or only its byte length when it is not JSON.
- The fake-daemon recorder uses the same redactor, so cassettes never contain secrets.

---

## 5. State, data and routing

### 5.1 Stores (Zustand, event-sourced)

- One **pure reducer**, `ingest(state, input)` in `store/ingest.ts`, where `input` is `{type:"event", event, at}` or `{type:"rpc", method, params, result, at}` and `at` is this app's receipt time. It is tested event-in/state-out (the sessions slice against a recorded cassette, the others against Core-shaped vectors). F08 built the slices `sessions` (messages, turn state, last seq; S04 added `rows` {seq, ts, at, ev} deduped in seq order, `oldestSeq`, `hasOlder` from Core's `has_more`, `model`, `stopping`, `partials` (the text streaming when a turn was stopped) and `offers` from `file.offer`), `sessionBots`, `jobs`, `approvals`, `questions`, `calls` and `security`; F06 built `connection` (`store/connection.ts`). The rest come with their units: `actions` (S06), `devices` (P04), `prefs` (P01), `onboarding` (S11), `proactive` and `inbox` (S09), `phone` beyond calls (L06), `desktops` (L01), `widgets` (L03). Bots have no slice: S03 keeps them in the persisted `["bots"]` query (seeded from the connect seed, refetched on `bots.changed`), with each bot's chats in `sessionBots`.
- Liveness uses one clock: receipt times, never Core's `ts` (kept on messages for display). The chat's live "Thinking… Ns" counts from the receipt time of the first thinking row; the frozen "Thought for Ns" is a difference of two Core timestamps, both on Core's clock (S04). List results (`approval.pending`, `jobs.list`, `question.list`, `phone.calls.list`) replace what they cover, because Core drops some records without an event; services re-seed them on every connect.
- The reducer never calls the network; effects live in `services/` hooks.
- **`selectActivity(state, botId, now)`** is the one ladder (needs-OK > call > coding event > worker step > start_job label ("Starting") > thinking > Done or Stopped for `doneHold`; "Still working" after 30 s). It is memoised per bot per second. The same selector also feeds the Windows tray tooltip and the Android ongoing notification through a debounced (1 s) native push.
- **Shared clock** (`store/clock.ts`): one rAF loop while visible and a 1 s interval when hidden. Timers subscribe to it; components never call `setInterval`.
- **Simple/Detailed** is a pure view filter over the same data, so switching is lossless. The thread keeps the anchor message id across the switch.

### 5.2 TanStack Query

- Used for request/response reads that are not event streams: settings panels, lists (`mcp.list`, `memory.search`, `skills.list`…), `models.overview`, `devices.overview`, `home.summary`.
- `query/invalidation.ts` maps events to keys (for example `devices.changed` → `['devices']`, `policy.changed` → `['policy']`, `ui.manifest.changed` → `['manifest']`). Events win; there is no polling while connected. Refetch on reconnect (seeded from `link.state`, so a link already connected at attach counts as the first connect). `job.changed` invalidates no query: it fires on every status line and the jobs slice carries the row. (F08: the map lists only names Core sends — `broadcastAdminEvent` plus the `ui.manifest.changed` and `tui.layout.changed` frames ControlServer builds directly — and a test pins that.)
- **Cache persistence (F09, `query/persist.ts`):** the Query cache is saved (throttled, 1 s, and flushed on `pagehide` and when the page is hidden) to the webview's own storage, which in the Tauri app lives in the app's data folder, and restored at start for the "From 3 min ago" offline views (`fromAgo` reads each query's `dataUpdatedAt`). Only an **allowlist** of key roots is saved (`PERSIST_ROOTS`; a test pins every `qk` root as persist or never): `auth` is never saved, and `vault`, `secrets` and `activity` have no root, so nothing under them can be. A save older than 7 days, from another version, unreadable or holding a malformed entry is dropped quietly. Restored queries are marked stale (no refetch while offline), so the first connect refetches them. The save is not keyed to a Core: S01 clears it on a re-pair to another Core. `history` and `attachment` are never saved (S04: a page can hold 60 × 16k characters; reopening is instant from memory); `["bots", id, "standing"]` is saved, under `bots`, for offline opens.
- **Mutations:** optimistic only for the low-risk set (DESIGN.md §8.2). Rollback triggers the shake-back.

### 5.3 Routing (TanStack Router)

| Path | Screen |
|---|---|
| `/` → `/home` | Home |
| `/team` | Team (the bots) |
| `/team/$botId` | The bot's page: its standing chat |
| `/team/$botId/s/$sessionId` | A child chat |
| `/team/$botId/task/$kind` | Task screen (computer, app, code, browser, canvas, replay); another kind goes to the bot's page |
| `/inbox` → `/inbox/needs-you` | Inbox (needs-you, updates, messages); another segment goes to needs-you |
| `/setup` | The setup chat (bars hidden) |
| `/connect` | Pair with Cindro Core |
| any other path | → `/home` |
| Search params | `?sheet=you|connected|safety|about` (the Cindro sheet, which replaces Settings), `?ask=` (≤ 500 chars), `?panel=`, `?card=<id>` (scroll + pulse), and from deep links `?unlock=`, `?voice=1`, `?preview=`. Unknown values are dropped (`routes/search.ts`); overlays live in the URL so Back closes them. |

(F09 follows ui/BRIEF.md §3: Home · Team · Inbox in a top bar on desktop and a bottom bar on compact, no Spine, no Settings tab.)

- **Deep links:** `cindro://chat/<sid>`, `/bot/<id>`, `/unlock/<challenge>`, `/voice`, `/preview/<id>` are mapped by `native/deepLinks.ts` (`mapDeepLink`: ids start alphanumeric, then `[A-Za-z0-9_.:-]`, ≤ 128; `%`, `..`, extra segments, other schemes and `settings` are refused; a chat link resolves through the stores to the bot page or the child chat). The origin is `own`, `other` or `unknown`: a launch from another app is ignored, and from an unknown origin on Android an unlock or voice link carries `?confirm` so the screen asks before acting. Native must pass an origin that can't be spoofed (`getLaunchedFromPackage` on API 34+, or a nonce in its own PendingIntents; the referrer extra is not enough). Native delivery of the URL is N/A-unit work.
- **Overlays in the URL (F09, `shell/urlLayer.ts`):** opening `?sheet=` or `?ask=` pushes a history entry tagged with the layer (`state.layer`); closing goes Back when the layer owns the entry, otherwise replaces, so the system and browser Back close it and a reload keeps it open.
- **The link in a browser build (F09, `services/linkFactory.ts`):** Tauri always gets TauriLink. A browser build has no link, except a `VITE_DEV_LINK=1` build (dev and the e2e build, never release), which reads `#core=<ws url>&key=<key>` once (`ws://` to 127.0.0.1 or localhost only; `wss:` and other hosts are refused), wipes it from the address bar at once, and opens a WsLink; any later fragment holding `key=` is wiped too. Its preview CSP adds `ws://127.0.0.1:*` and `ws://localhost:*` (`browserCsp(…, {devLink:true})`).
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
- Shared elements use `layoutId` inside one `<LayoutGroup>` at the root (F09: `MotionRoot` wraps the app in it; the nav's "you are here" pill and dot use it). Sheets and dialogs grow from their trigger (`shell/dialog.ts` sets the transform-origin there; `growFrom` token). The live canvas uses a portal host (`<CanvasPortal id="desk:<botId>">`), so the DOM node moves without remounting.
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

### 6.5 Performance budgets (checked in CI on Linux, in Chromium)

| Budget | Target |
|---|---|
| Cold start to interactive (desktop) | ≤ 1.2 s |
| Cold start to interactive (mid-range Android) | ≤ 2.0 s |
| Chat open with 60 items (cached) | ≤ 100 ms (S04 measures it in `@live`; CI: V03) |
| Thread scroll with 2,000 messages | No frame over 16 ms in the Playwright trace (V03; S04's e2e checks a screenful is drawn and it opens at the newest row) |
| Initial JS (gzip) | ≤ 350 KB; Stage, xterm and shiki load lazily |
| Live desktop frame decode | ≤ 8 ms at 1920 px through `ImageDecoder` (Chromium: WebView2, Android WebView). Known gap: WebKitGTK (the Linux webview) may lack `ImageDecoder`, and the `createImageBitmap` fallback measured 8.0–10.9 ms in Chromium; it is not run or held to the bar in WebKitGTK |

---

## 7. Native layer: desktop (Rust)

All commands are typed in `src/native/index.ts`, with a browser/test fake per command. Each module has Rust unit tests, and a live check is listed in PLAN.md.

| Module | Commands / behaviour | Platform |
|---|---|---|
| `config` | Resolve the config dir and port; watch the token; read and write `remote_server.json` (0600); park/unpark | W L |
| `identity` | Ed25519 seed in the OS keychain (`keyring`: Secret Service on Linux, Credential Manager on Windows; service `com.cindro.app`, account `device-identity`). Keychain calls block, so commands run them in `spawn_blocking`. With no Secret Service running the app refuses with plain words (start GNOME Keyring or KWallet) and never falls back to a plain file. Migration **copies** the Qt app's `<config>/client_identity.key` (base64 seed) into the keychain, reads it back to verify, and never moves or deletes the file (the Qt app may still run); a damaged file is an error, and a new key is made only when neither exists. `machine_id` matches Qt's `QSysInfo::machineUniqueId` (Linux: `/var/lib/dbus/machine-id`, then `/usr/local/var/lib/dbus/machine-id`, then `/etc/machine-id`; Windows: `MachineGuid`). Windows stores the credential with `CRED_PERSIST_ENTERPRISE` (fixed by `keyring` 3; it roams with a roaming profile). | W L |
| `link/*` | §3–4 | W L A |
| `single_instance` | Both platforms take the same one-line commands, `present`, `voice`, `toggle` and `hotkey <combo>`, and answer `ok` or `invalid` (replies are read up to 16 bytes; anything else is an error). **Linux:** socket `<tmp>/<base>` (bound under umask 0177, 0600) guarded by `flock` on a 0600 `<base>.lock`; only the lock holder unlinks a stale socket (only ECONNREFUSED/ENOENT count as stale) or binds; both sides check the peer uid; a socket or lock another user owns is left alone and `<base>-<uid>` is used instead; the primary unlinks only the socket it bound, on exit. A legacy Qt instance that closes without answering counts as `ok` on Linux only. If the lock cannot be taken at all the app logs it and runs without it (Linux only). **Windows:** mutex `Local\<base>-<session>-<sha256(LocalAppData)>` (the known folder, `\` written as `/`, as the Qt shell does) held for the process lifetime, plus a named pipe with a user-only DACL; the client checks the server's session and token user before `AllowSetForegroundWindow`; a peer that closes without replying is a failure; failing to take the mutex exits 2 like Qt. `<base>` follows the bundle identifier: `com.cindro.app` → `cindro-sidebar` (shared with the Qt app, so launchers keep working), anything else (the Preview, `com.cindro.preview`) → `cindro-preview`. A plain second launch forwards `present`; `--toggle`/`--voice`/`--hotkey` forward their command. Forwarding exits 0 on `ok` and 2 on `invalid`, no answer, or after 3 failed rounds of acquire-or-forward; `--present-if-running` exits 1 only when nothing listens, else 0 or 2. The primary serves as soon as it holds the lock; commands (the first launch's own included) queue until the UI calls `instance_ready`, which returns the queued payloads and switches to emitting `instance://command` (`{command}`, `{command: "toggle", shown}`, `{command: "hotkey", combo}`). Window work runs on the main thread: `toggle` hides only a visible, unminimized window, and a cold `toggle` (first launch) presents. A valid `hotkey` combo is saved (see `hotkey`) before `ok`; an invalid or unsaved one is `invalid`. Diagnostic runs (`--selftest --shot --sync-once --pair-once`) never take the lock. The binary keeps the name **`cindro-sidebar`**, so the Sway keybind, KDE applet and `jarvis-launch.vbs` keep working. | W L |
| `hotkey` | Combos are checked with an exact port of Qt's `WindowController::parseHotkey` (modifiers `win/meta/super`, `ctrl/control`, `alt`, `shift`; the last part is `space`, `enter`/`return`, one letter or digit, or `f1`–`f24`; a modifier is required). F11 saves a valid combo to `hotkey.json` (`{"hotkey": combo}`) in the app config dir. Registration (N02) reads that file: Windows `RegisterHotKey(MOD_NOREPEAT)`, Win+Space, falling back to Ctrl+Alt+J | W |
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
| `launch_flags` | `--toggle --voice --hotkey --present-if-running --page --settings --lens --selftest --shot --pair-once --sync-once --log-ui --reduced-motion --driving-demo --help`, parsed like `QCommandLineParser`: `--flag value` or `--flag=value` (`--flag=` is an empty value), anything after `--` and a lone `-` are positional, `--page --x` is a missing value (not the value `--x`), `--pair-once` splits on the last `=` and `--sync-once` on the first. `--help`/`-h`/`-?` print usage and exit 0; a bad command line exits 64. Qt flags: Qt's `--palette <query>` is `--lens <query>` here; the Qt flags launchers may still pass (`--demo --bigview --coding-big --detailed --bot-panel`, `--bot-tab <v>`, `--palette <v>`) are accepted, ignored and noted on stderr; any other unknown flag is refused. The UI reads `{page, settings, lens, voice, reducedMotion, logUi, hotkey, drivingDemo}` with the `launch_flags` command (`src/native/index.ts`); `reducedMotion` is the flag OR `CINDRO_REDUCED_MOTION=1`, and the OS setting is read by the UI (F09). `--selftest` resolves the config, pings jarvisd once and prints `core=connected` or `core=unreachable` (exit 0 unless the config check fails). `--shot` (N09), `--sync-once` and `--pair-once` (N06) parse but exit 64 until their units land. | W L |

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

- **Admin token never reaches JS.** Rust reads it and builds the URL. The webview cannot read `$HOME/.config/jarvis` (Tauri fs scope excludes it). The one exception is the browser test layer: a `VITE_DEV_LINK=1` build (dev and e2e only, never a release or the Tauri app) takes a key from `#core=…&key=…` for a loopback jarvisd, wipes it from the address bar at once, and never persists it (§5.3).
- **Secure cards.** `<SecureField>` holds the value in a DOM ref. On submit it calls `link.call(method, params, {secure:true})`:
  - It skips the outbox, the Query cache, devtools frame recording, `--log-ui` and the fake-daemon recorder.
  - The Rust link redacts the params from its own logs.
  - The value is zeroed after send.

  The model never sees it, because the call goes straight to Core (`vault.add`, `connector.*.set`, …) and the chat receives only Core's "saved" event. A unit test with a spy logger and a Playwright test that scans every captured frame, log line and storage key enforce this.
- **CSP:** `default-src 'self'; img-src 'self' data: blob:; style-src 'self'; connect-src ipc: http://ipc.localhost; frame-src cindro-app: http://cindro-app.localhost`. There is no remote script. The bot-app scheme has a different origin per platform: `cindro-app://<botId>/` on Linux (WebKitGTK), `http://cindro-app.localhost/` on Windows (WebView2) and Android. Both are listed; never widen `frame-src` to `http:` or `*`. The dev policy (`devCsp`) adds `connect-src ws:` for the Vite HMR socket (`ws://127.0.0.1:1420` on desktop, `ws://<TAURI_DEV_HOST>:1421` on a phone). The browser test layers serve the production policy minus the IPC sources from `vite preview` (`tools/csp.ts`), so the Playwright smoke reports CSP violations the webview would; the e2e build's policy adds only the loopback `ws:` sources its dev link needs.
- **Bot apps (ST.App)** load from a custom protocol `cindro-app://<botId>/` into an iframe with `sandbox="allow-scripts allow-forms"` (no `allow-same-origin`), so they get no IPC access. They communicate only through a narrow `postMessage` schema.
- **Markdown** is sanitized (`rehype-sanitize` with a strict schema). The daemon's QR SVG is sanitized with DOMPurify's SVG profile before rendering.
- **Approvals** are never optimistic. Proofs are signed only in native code. The JS layer never sees key material.
- **Host-only methods** are hidden for remote roles, and the server still enforces them.
- **Tauri capabilities** are least privilege per window. `build.rs` declares the app's own commands (`AppManifest::commands`: `link_connect`, `link_call`, `link_close`, `link_send`, `link_watch`, `link_outbox`, `link_outbox_retry`, `link_outbox_discard`, `device_pair`, `device_connect`, `device_call`, `device_close`), so each needs an explicit `allow-…` grant in `capabilities/main.json`; `tests/capabilities.rs` checks both, and that they match `generate_handler!`. The `shell` plugin is not enabled; process spawning happens only in the named Rust modules with allow-listed arguments.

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
| Fake daemon | Node WS server replaying **recorded cassettes** (`tests/fake-daemon/server.ts`) | Deterministic flows for e2e and visual tests. Cassettes are **recorded from the real daemon** through `recorder.ts` (`bun run cassettes:record`) and redacted (every string under a secret-looking key, the pair_start code, provider keys, base64 blobs; each real model id becomes a stable `model-N`; shapes are kept). Replay starts over per connection and matches a call by method and params, answering with the client's own ids. The app's own cassettes (`app-*.json`, e.g. S04's `app-chat-turn.json`) are recorded by the Playwright `record` project (`bun run cassettes:record-app`, never in CI) | Unit tests every push |
| Cassette drift | `tests/fake-daemon/drift.ts` (`bun run cassettes:drift`) | Re-records each cassette from live jarvisd into `test-results/cassette-drift/` and fails on structural drift from the committed one: the calls, the event names (a `session.event` by its `ev.kind`), and every reply's and event's key paths with their value types. Timestamps, ids, text and how often an event came are not drift. It does not cover the `app-*` cassettes: V02's nightly re-records those and fails on drift | Nightly (`app-cassette-drift` in `app-nightly.yml`) |
| E2E (fake) | **Playwright** (Chromium, WebKit as the WebKitGTK proxy) against the Vite app + fake daemon | Every DESIGN.md §10 flow and every screen's empty, error and offline state | Every PR |
| **E2E (live)** | Playwright against the app + **real jarvisd** (+ mock brain) | The same specs tagged `@live`: send → stream → final; Stop → Stopped; approval request → respond with recovery PIN; question answer; job lifecycle; settings `needs_approval` path; pairing a fake phone via the Rust contract helper; reconnect with `since_seq` replay | Every PR (Linux), nightly (Windows) |
| Visual | Playwright `toHaveScreenshot` | Every screen × {dark, light} × {412×915 phone, 1280×800 desktop} (ui/MOTION.md §6.4) × {normal, reduced motion}; frozen clock and seeded faces; bundled fonts | Every PR; baselines updated only with reviewer approval |
| Desktop shell | `tauri-driver` (WebDriver) on Linux (Xvfb + a headless wlroots compositor for layer-shell) and Windows | Launch, token read, connect to live jarvisd, `--selftest` exit 0, `--shot`, single instance (`--toggle`, pipe `present`), Dock surface created, overlay click-through flag set | PR (Linux), nightly (Windows) |
| Android | Gradle `connectedAndroidTest` on an emulator (API 34, Google APIs) + Robolectric for pure-JVM pieces | Plugin tests (§8 table); a live handshake against jarvisd reachable at `10.0.2.2`; biometric via `adb emu finger touch` | Nightly + on plugin changes |
| Live smoke scripts | The repo's existing `scripts/*.py` style | `app_live_smoke.py` (F07): runs the TypeScript and Rust contract suites with one `--jarvisd` binary (each suite starts its own throwaway daemons from it), prints PASS/FAIL per suite and ALL PASS. When F11's `--selftest` and N09's `--log-ui` land it also runs the built app and asserts `uistate:` lines for connect / chat / approval | Manual, before a PR is opened (on the dev box or the self-hosted runner); not a CI job (CI runs the same two suites in `app-contract`) |
| Lint | ESLint + `eslint-plugin-cindro` (`tools/lint-rules`), stylelint, `tsc -b`, `bun run tokens:check`, `tools/method-inventory.ts` | The cindro rules, none of them on `*.test.ts(x)`: `no-raw-style-values` (no raw hex, rgb, durations or curves outside the generated tokens); `empty-state-action` (EmptyState/ErrorState need a written-out `action`); `glossary-copy` (DESIGN.md §9 plain words and allowed phrases, and no dead-end copy, in `src/copy` and `.tsx`); `no-faint-on-raised` (faint text only on bg/s1/s2); `no-secret-log` (no secrets passed to a logger, in `src/`, `tests/`, `tools/` and `design/`); `one-primary-per-card` (one primary action per card, counting CommitButton, HoldButton, EmptyState and ErrorState); `no-raw-ids-in-simple` (ids, fingerprints and hashes only in Detailed); `no-raw-motion-values` (motion from `design/motion.ts`, timers from `wait()`, no `setInterval` in components); `no-link-in-components` (no link, Tauri IPC, fetch or sockets outside `services/`, `native/`, `protocol/`, `query/`) | Every push |
| a11y | `@axe-core/playwright` per screen + keyboard-only specs | Zero serious violations; focus order snapshots | Every PR |

### 10.2 The live jarvisd harness (`tests/contract/harness/jarvisd.ts`)

F04 built the harness; F07 extended it (options, fast failure, mock brain, session helpers, cassettes, the env allowlist, process groups, logs on failure). The Rust twin in `src-tauri/tests/contract.rs` (`try_start`) follows the same steps 1–4 (Rust cannot share the TS code), and both read the shared values from **`tests/vectors/harness.json`**: the env allowlist, the inert CLIs, the heartbeat, the startup limit, the poll and connect timeouts, the port attempts and the stop grace. `scripts/app_live_smoke.py` runs both suites with one jarvisd binary.

1. **Home and env.** Create a temp dir (`cindro-contract-*`) with `.config/jarvis` and a `0700` `run/`. The daemon's env is built from an **allowlist**, never the runner's whole env: only `env_keep` (PATH, LANG, LANGUAGE, TZ, TMPDIR/TEMP/TMP, LD_LIBRARY_PATH, and on Windows SYSTEMROOT, SYSTEMDRIVE, WINDIR, COMSPEC, PATHEXT, PROGRAMDATA, PROGRAMFILES…, compared upper-case) and `env_keep_prefixes` (`LC_*`), and any of those whose name matches `env_drop` (a substring such as KEY, TOKEN, SECRET, PASSWORD, AUTH, SESSION, PROXY, or a `^` prefix such as `^CLAUDE`, `^ANTHROPIC`, `^OPENAI`, `^CODEX`, `^GEMINI`, `^GH_`, `^GITHUB`, `^AWS`, `^JARVIS_`, `^XDG_`, `^PYTHON`) is dropped. So no `*_API_KEY`, `CLAUDE*`, `ANTHROPIC*`, `OPENAI*`, `CODEX*`, `GEMINI*`, `GH_TOKEN`/`GITHUB_TOKEN`, cloud key or proxy setting reaches Core. The harness then sets `HOME`, `XDG_RUNTIME_DIR=<home>/run`, `JARVIS_CONFIG_DIR=<home>/.config/jarvis` (explicitly: on Windows `Config::configDir()` follows `QDir::homePath()`, the profile dir, not `$HOME`), `USERPROFILE` on Windows, `QT_QPA_PLATFORM=offscreen` and `JARVIS_DEVICE_HEARTBEAT_MS=1000`; the caller's `env` and `mockBrain` (`JARVIS_API_BASE_URL`) come last.
2. **No real model.** Core launches a CLI brain by name on PATH (`ClaudeBrain`/`CodexBrain` `program`, `resolveCliLaunch`). The harness puts `<home>/inert-bin` first on PATH with `claude` and `codex` stubs that exit 127 (`.cmd` stubs on Windows, where dirs holding a native `claude.exe`/`codex.exe` are also dropped from PATH, because Core prefers an `.exe` anywhere on PATH). A `start_job` worker (the `worker.default` profile, a Codex app-server on a fresh Core) therefore fails in milliseconds ("Codex app-server exited") instead of running the runner's signed-in CLI, and an api-brain worker has no key and, with the mock brain, only the loopback mock. Live tests assert that a job exists (`jobs.list {session_id}`, which lists finished jobs too; plain `jobs.list {}` lists active ones only), never that it ran.
3. **Config and spawn.** Write `config.toml` with free ports for `[ports]` control and device (keys verified in `Config.cpp`: `[ports] control`, `device`). Spawn `$JARVISD` (or `startJarvisd({bin})`; default `build/daemon/jarvisd`, `jarvisd.exe` on Windows) **detached, in its own process group**, `windowsHide`, its output going to `<home>/jarvisd.log` (the runner closes its copy of the fd). A daemon that exits during start fails the harness at once with its exit code and log.
4. **Ready, and ours.** Wait up to `startup_limit_ms` (45 s) for both `admin/admin_token` and `control_token`, then for the control port to accept TCP (each connect has a 2 s timeout; the keys are written before it listens). Then ping the control socket with the admin key just read: a listener that does not answer is not this daemon (`freePort` closes its socket before jarvisd binds, so another process can take the port; jarvisd itself logs "failed to listen … already in use" and exits 1). That start is torn down and retried with new ports, up to `port_attempts` (3). Every live call has a timeout.
5. **Brain for deterministic turns:** `startMockBrain(steps)` is a local OpenAI-compatible server (`/v1/chat/completions`, SSE, or one JSON `chat.completion` for `stream:false`) that plays scripted steps in order: text in small deltas, tool calls (`ask_user`, `start_job`, `order_propose`, `send_message`, …) split across chunks, ids counted per brain. Each step can wait for a condition on the request (`lastUserText()`, `lastToolText()`), because Core also wakes the talker on its own; a `when` that throws still gets an empty answer and is reported by `drained()`, which also fails with the steps that never played. `startJarvisd({mockBrain})` sets `JARVIS_API_BASE_URL`, which Core honours for api sessions only when it names a loopback http(s) URL (`ApiBrain::loopbackBaseUrlOverride`, the one Core change of M0, with its own ctest and smoke). `session.ts` gives the talker chat on the api brain (`bots.standing exec` then `session.switch_brain`; a plain `session.create {brain:"api"}` gets only the router tool), waits (`untilEvents`, `untilEvent`, which hands each event out once, `untilCalled`) and allows approvals with the recovery PIN.
6. **Teardown and logs.** `stop()` sends SIGTERM to the process group, SIGKILLs it after `stop_grace_ms` (5 s; `taskkill /T /F` on Windows), waits for the exit, SIGKILLs any child that ignored SIGTERM, then removes the dir. Live daemons are also registered with exit/SIGINT/SIGTERM handlers, so a runner that dies without `stop()` still takes them (and their HOMEs) with it; only a SIGKILLed runner cannot. **On failure** `stop({failed: true})` prints the log's tail and keeps the whole log in `app/test-results/jarvisd/` before HOME goes: `withJarvisd(opts, fn)` passes a throwing `fn` on, and suites that start jarvisd in `beforeAll` use `trackFailures()` (`harness/failures.ts`). CI's `app-contract` job uploads `app/test-results` when it fails. The Rust twin prints the log in its panic.

`bun run verify` runs both live suites (`test:contract`, `test:contract:rust`); both need `JARVISD`.

`ctest` and the Python smoke scripts stay the Core's own gates. The app's contract suite **adds** coverage from the client side.

### 10.3 TDD workflow per unit (summary; PLAN.md has the gate)

1. Write the failing tests: unit and component tests, a contract case if the unit adds methods, a Playwright spec against the fake daemon, and a `@live` spec when the flow touches Core.
2. Implement until green, keeping the component pure, the effects in services and the copy in `copy/`.
3. Record or refresh cassettes from the live harness when the protocol surface changes (`JARVISD=… bun run cassettes:record`).
4. Add screenshot baselines.
5. Run the full gate locally: `bun run verify`, which runs lint, typecheck, unit (with coverage), contract (`test:contract`, then the Rust twin `test:contract:rust`, both against `$JARVISD`), the browser layers (e2e, live, visual), the Rust lint and tests, and the Android check.
6. Open the PR and pass the review gate.

---

## 11. Packaging, updates, versions

| Platform | Package | Notes |
|---|---|---|
| Linux | `.deb` + AppImage (Tauri bundler); runtime dependency `libdbus-1` (Secret Service for the device identity, F05); `packaging/install.sh` builds the app with `cargo tauri build --no-bundle` and installs the binary as `~/.local/bin/cindro-sidebar` plus the `.desktop` file (StartupWMClass matches the Tauri window class) | systemd user units for Core are unchanged. Sway drop-in and KDE applet are unchanged (same command and flags). |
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
| `app-lint` | ubuntu | `bun install --frozen-lockfile`, `bun run lint` (eslint `--max-warnings 0` with `eslint-plugin-cindro`, then stylelint on `src/**/*.css`), `bun run typecheck` (`tsc -b`: app and node projects), `bun run tokens:check`, `bun tools/method-inventory.ts` |
| `app-unit` | ubuntu | `vitest run --project unit --project component --coverage` |
| `app-rust` | ubuntu + windows | `cargo fmt --check`, `cargo clippy --all-targets --features contract -D warnings` (compiles the live test too), `cargo test` |
| `app-contract` | ubuntu runner, `fedora:44` container (the packages linux-ci installs) | Build `jarvisd` (`cmake -S . -B build -G Ninja`, `cmake --build build --target jarvisd`), then `bun run test:contract` and `cargo test --locked --features contract --test contract`, both with `JARVISD` set; Rust cache restored like `app-rust`. On failure it uploads `app/test-results` (the kept jarvisd logs). `app-ci` also runs on `daemon/**` and `core/**` changes for this job. |
| `app-e2e-fake` | ubuntu | Playwright (chromium, webkit) against the fake daemon |
| `app-e2e-live` | the Linux CI image | Playwright `@live` against the built jarvisd + mock brain |
| `app-visual` | ubuntu (pinned fonts and image) | Playwright screenshots; artifacts on diff |
| `app-desktop-linux` | the Linux CI image | `cargo tauri build` (deb + AppImage); `tauri-driver` smoke against live jarvisd; `--selftest` |
| `app-desktop-windows` | windows (self-hosted lab where available) | `cargo tauri build`; Inno Setup packaging dry run; `tauri-driver` smoke (nightly against a Windows Core) |
| `app-android` | ubuntu | `cargo tauri android build --apk`, Kotlin unit tests (Robolectric), version-bump check |
| `app-android-instrumented` | ubuntu with KVM (nightly and on `app/plugins/**` changes) | Emulator API 34, `connectedAndroidTest`, live handshake against jarvisd |
| `app-cassette-drift` | nightly, `.github/workflows/app-nightly.yml` (`fedora:44` container) | Build `jarvisd`, then `bun run cassettes:drift api-chat-turn`: re-record from live jarvisd and fail on structural drift (§10.1); uploads the fresh recording on failure |

The existing `linux-ci`, `windows-build` and `android-build` workflows gain the app build in milestone M6. The QML and Compose UI jobs are removed in M7 (PLAN.md).
