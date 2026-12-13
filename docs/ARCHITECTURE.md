# Cindro — Architecture

Concise architecture overview derived from `docs/BUILD_SPEC.md` (the source of
truth). This document describes how the components fit together, the shared
contracts they speak, the network ports in play, and the end-to-end data flow.

## Product in one line

Cindro is a unified AI co-worker: a native Linux sidebar (Sway + KDE) backed by
a headless daemon, a Python computer-use engine, an Android app, and a Chrome
bridge. It runs in two profiles — **coder** and **co-worker** — over a
**hybrid brain**: Codex CLI (default), Claude CLI, or a direct provider API.

## Components

| Component       | Path           | Kind                         | Responsibility |
|-----------------|----------------|------------------------------|----------------|
| `jarvis-core`   | `core/`        | C++20 static lib             | `SessionStore` (SQLite), Brain interface + implementations (CodexBrain now; Claude/Api later), protocol types, config loading. |
| `jarvisd`       | `daemon/`      | C++ exe (`QCoreApplication`) | Control WebSocket server (Contract A), device WebSocket server (Contract C), scheduler, push. Spawns/streams brains. |
| `cindro-sidebar`| `desktop/`     | C++ exe (`QGuiApplication` + QtQuick/QML + LayerShellQt) | The anchored sidebar UI: chat view, input box, model picker; control-WS client. |
| computer-use    | `computer-use/`| Python FastMCP engine        | Screen/keyboard/mouse computer-use tools, served over HTTP MCP. |
| extension       | `extension/`, `computer-use/extension/` | Chrome MV3 | Standalone side-panel extension and managed browser bridge. |
| android         | `android/`     | Kotlin/Compose (`com.cindro.app`) | Phone client: pairing, sessions, chat + photo, queue, FCM push. |
| plugins         | `plugins/`     | Plugin SDK + signed catalog  | Extensibility surface (later waves). |
| kde-applet      | `kde-applet/`  | Plasma applet/tray           | Toggles the sidebar on KDE. |
| packaging       | `packaging/`   | systemd user units + configs | `jarvisd.service`, Sway keybind snippet, mako config, `install.sh`. |
| website         | `website/`     | Laravel 13 (PHP)             | Marketing/billing site — intentionally a separate stack, not part of the C++/Contract A/B/C system above. Touches the product only via the documented `/api/license/verify` JSON contract (see `website/README.md`). |

The C++ trio is driven by a single top-level CMake superbuild (`CMakeLists.txt`
-> `core`, `daemon`, `desktop`). `scripts/verify.sh` configures, builds, and
runs `ctest` for the whole superbuild.

## Contracts (shared protocols)

These are fixed across all components so parallel agents build matching pieces.
Do not invent alternative protocols, ports, or paths.

### Core MCP gateway and device providers

Each bot conversation uses its authenticated Core MCP gateway. Core retains the session's explicit target, filters the catalog by the device's approval and current bot grants, and invalidates live catalogs when available tools change. Core's personal desktop uses the same session gateway. An enrolled provider connects outbound to Contract C on `/device/ws` and proves its device identity. Core sends exact operations through the existing Action and Continuation Manager, while the provider applies local lending and platform constraints. The shared adapter contract supports Windows desktop and Chrome now and can be implemented independently of the engine on other platforms. [Provider contract and operations](DEVICE_PROVIDERS.md)

### Security and autonomy

`PolicyEngine` remains the shared decision pipeline. `PolicyStore` owns approval
modes, explicit overrides and grants; `TrustPolicyStore` preserves legacy tool
restrictions; `ConstitutionStore` owns natural-language rules; `SecurityJudge`
performs independent, tool-less review. The existing signed intent, Action and
Approval stores bind decisions to actual user requests, policy revisions and
execution outcomes. No client or model maintains a second permission engine.

Global Auto-review, Run Everything, Ask and Read-only govern approval behavior
inside independently established resource access. Executors recheck current
scope, device consent, revocation, stops and exact execution grants. Codex,
Claude and API conversations use the same gateway; provider-native host tools
cannot bypass it. User-selected local projects use the existing descriptor
broker and offline recipe sandbox. Unisolated host control fails closed.

Desktop, web, extension and mobile clients inspect the same configuration and
activity. Configuration uses existing authenticated user channels and signed
approvals for authority changes. See [mode and execution boundaries](security-overhaul/POLICY.md),
[reviewer setup and rules](SECURITY_REVIEWER.md), and the explicitly bounded
[verification record](security-overhaul/VERIFICATION.md).

### Contract A — Control protocol (sidebar <-> jarvisd)

Loopback WebSocket: `ws://127.0.0.1:8795/control/ws?token=<token>`.
Two tokens (E44.01, auto-generated on first daemon start, 0600):

- the **admin** token `~/.config/jarvis/admin/admin_token` (dir 0700) — the desktop app and other
  human-facing clients; full Contract A;
- the **engine** token `~/.config/jarvis/control_token` (the legacy path) — the computer-use engine
  and anything a model can reach; a metadata-only allowlist (`ControlServer::engineMayCall`).
  Private data, policy/approval RPCs and effects require the conversation-bound gateway or
  an authenticated user client. Supplying a session ID never establishes authority.
  Retired raw calls return `{"ok":false,"error":{"code":"forbidden",...}}`.

Every authority mutation is audited with its actor (`audit.list` rows carry `actor`). Security asks
use the approval registry: `approval.request{session_id,kind,question,options,timeout_ms}` →
`{approval_id}`; `approval.status{approval_id}` → `{state: pending|allow|deny|cancelled|expired|unknown,
note?}`; `approval.cancel`; admin-only `approval.list`; answered by
`approval.respond{session_id,approval_id,decision: allow|always|deny, note?}`; admin clients get
`approval.requested` / `approval.resolved` events. Every message is a single JSON object.

- Request:  `{"v":1,"id":<int>,"method":"<m>","params":{...}}`
- Response: `{"v":1,"id":<int>,"ok":true,"result":{...}}`
            or `{"v":1,"id":<int>,"ok":false,"error":{"code","message"}}`
- Event (unsolicited):
  `{"v":1,"event":"session.event","data":{"session_id":"<id>","seq":<int>,"ts":<unix ms>,"ev":<NormalizedBrainEvent>}}`
  — `seq`/`ts` (E05.01) are the per-session sequence number and timestamp the daemon assigned when it
  persisted the event, identical to the `seq` of the same row in `session.history`. Ephemeral frames
  that are never persisted carry no `seq`.

**One event stream across devices (E05).**

- *Resume.* `session.subscribe{session_ids, mode?: "replace"|"add"|"remove", since_seq?: {<session_id>: <last seq seen>}}`
  — `replace` (default on Contract A) keeps the legacy "my whole view" semantics; `add`/`remove` change
  one entry. With `since_seq`, after the response the daemon replays every stored event with
  `seq > n` to this socket as ordinary `session.event` frames, then sends
  `{"event":"session.replayed","data":{"session_id","last_seq"}}`. `session.history{session_id, since_seq}`
  returns the same rows on request (`{events, has_more, last_seq}`), uncompacted.
- *Global order.* `events.since{gseq, limit?}` → `{events:[{gseq, ts, topic, session_id?, seq?, data?}], has_more, last_gseq}`:
  one ordered feed of everything (`session.event` by reference, `approval.resolved`, …). Bodies of session
  events come from `session.history since_seq`.
- *Idempotency (E05.02).* Any request may carry `params.request_id` (≤128 chars). The daemon runs it at
  most once per (caller identity, method, request_id) and answers every retry with the first successful
  result plus `"idempotent_replay": true`. Failures are not remembered, so a refusal stays retryable.
  Clients hold unsent actions in an outbox while the server is unreachable (desktop
  `jarvis::ClientOutbox`, Android `net/Outbox.kt`), keep showing the cached view, and flush once after
  reconnecting with the same request ids.
- *Approvals (E05.03).* Registry approvals are persisted (`approvals` table): a restart keeps them pending.
  Answers are first-valid-wins; a later answer gets `{"code":"stale"}` naming the winner, and
  `approval.resolved{approval_id, decision, session_id, by_device}` goes to admin clients AND every authed
  device.

Methods (v1): `ping`; `settings.get`; `settings.set{patch}`;
`model.list{brain}`;
`session.create{profile:"coder"|"coworker", brain:"codex"|"claude"|"api", model?, cwd?, target?:"agent"|"real"}` -> `{session_id, thread_id?}`;
`session.send{session_id, text, images?}`; `session.cancel{session_id}`;
`session.list`; `session.history{session_id, limit?, compact?, before_seq?, max_field_chars?}` (legacy = raw log; `compact`/`before_seq` = one windowed page of ≤`limit` render-ready items, thinking chunks coalesced, + `{has_more, oldest_seq}` — pass `oldest_seq` back as `before_seq` for the next older page);
`approval.respond{session_id, approval_id, decision:"allow"|"deny"|"always"}`;
`plan.enter{session_id}` / `plan.exit{session_id}` / `plan.approve{session_id}` /
`plan.status{session_id}` -> `{restricted, source:"settings"|"self"|"approved"|""}` —
Plan Mode's self-initiated entry path plus the session-scoped approve override
(`plan.approve`, called only by `present_plan`'s Approve & Build — never flips the
global `agent_mode`) (engine-facing only; see [MODES.md](MODES.md)).

`settings.get` returns (among others) `permission_level: "high"|"medium"|"low"` — the
**soft ask-before-risky policy** (default `medium`). `settings.set{patch:{permission_level}}`
updates it. It is auto-translated into a clause in the per-session co-work preamble
(`ControlServer::permissionPolicyClause`) that auto-ranks tools HIGH/MEDIUM/LOW and tells
the model to call `ask_user` before acting at/above the chosen tier. It does **not** change
the capability sandbox — that stays enforced independently.

### Core actions and continuations

The native MCP gateway validates the permanent conversation, canonicalizes the
tool inputs and checks the live policy and resource permissions. Core stores
approval-gated and asynchronous native operations in the action store. The
approval challenge binds the action ID, bot, conversation, task, operation,
policy revision, continuation mode, deadline and executable argument hash.
Installing an approved action and changing its authorization state share the
approval database transaction. Before execution Core rechecks the caller,
target and policy, and claims the action and consumes its authority together.

The action history records the request and policy evaluation, then tracks
`awaiting_approval`, `authorized`, `queued`, `executing` and the final
`completed`, `denied`, `expired`, `canceled`, `failed` or `uncertain` status.
Approval and execution are separate events. Unresolved approvals and queued
actions survive restart. Interrupted execution is uncertain until Core can
check the target. Core reconciles committed native schedule and managed
workspace creation using their stable IDs. Calendar creation uses a stable
provider event ID, and merge execution is conditional on the signed GitHub head
commit. Core avoids repeating writes whose remote outcome is uncertain.

Native continuation choices belong to the task. `wait` keeps its dependencies
and objective in Core, ends the active API provider round and resumes the
standing conversation with the outcomes once they resolve. `notify` queues
the outcome for the next available turn. `silent` records the outcome without
starting a model turn. Errors remain visible in history and notifications.
Core batches compatible wakes, respects admission controls and persists
delivery attempts and acknowledgement. Older provider transports receive a
source-marked wake payload, which is kept out of the user transcript.
Teammate messages retain their sender and thread provenance.

On Linux Core, a temporary CLI worker dispatched by an authenticated standing
conversation has its own gateway identity and action history. Its provider runs
in private scratch space. If the dispatch assigns a registered workspace, typed
file tools enforce that root and the parent's current access. Worker file writes
require a signed review. A worker can resume after a managed action, then Core
delivers a structured completion and action status summary to its verified parent.

Trusted clients use `action.list {session_id?, limit?}`,
`action.get {action_id}` and `action.cancel {action_id}`. The server broadcasts
`action.updated` over the authenticated desktop and phone transports. Each
update carries a monotonic `updated_at` for the action, its bot, operation,
continuation and execution status. Approval still uses the enrolled signing key
and the original approval contract. Native `action_list`, `action_get` and
`action_cancel` are restricted to the calling conversation. Legacy approval
records that contain only a canonical hash have no executable action attached,
so upgrading Core cannot replay their effects. The scoped `permissions_list`
tool reports the calling bot's active standing grants. Paired apps can inspect
active task scopes using `intent.active`.

**Device-call approval cards.** For a call on a paired device, the action's
`changes` (in `action.updated`/`action.list`, and the card's `detail` in
`approval.requested`) carries plain words for every client to show:
`plain_title` ("Cindro wants to run this on Work PC (PowerShell)"),
`plain_action` and `plain_done` (the same action as a request and after it ran),
`bot_name` (the bot whose grants authorise the call; for a job worker this is
the bot that started the job), `device_name` (with hidden characters removed;
a name shared with another device gets a short id), `place` ("PowerShell", or
"PowerShell, as administrator" for an elevated run) and `command` (the exact
command, or the text typed into a running one). A card for typing into or
stopping a running command names that command in its title, never its job id. The ids stay next to them for Details: `device`,
`environment`, `tool`, `arguments`. `label` is the same as `plain_title`.
Core refuses a device call that would need redacting (a secret-named setting
or a credential in its command, input or arguments) with `credential_refused`.
That way Allow can never approve a value the card hides. Clients mark invisible
characters as ⟨U+XXXX⟩ and keep Allow off until all of the command can be seen:
a long command is opened in full, settings beyond the first 8 are seen in
Details, and nothing is hidden. They also say why Allow is off. The desktop
(`desktop/qml/ApprovalText.js`) and Android (`ApprovalWords.kt`) are tested
against the shared fixture `design/approval-words.json`.

### Auto mode

Core applies hard restrictions, explicit user review requirements and current
resource permissions before invoking the independent judge. Known native
operations can use deterministic authorization for scoped routine work. A
standing grant names a bot, operation and resource. A user task can establish
a narrower scope within those existing permissions. Teammate, scheduled and
external content carry separate origins. The judge can allow an independently
authorized resource operation, deny it with an explanation, or escalate it for
signed review. A missing verdict follows the configured fail-closed path.
Shadow evaluation and signed promotion remain part of the judge lifecycle.

The design follows the separation of deterministic rules, transcript
classification and deny-and-continue described in Anthropic's
[Claude Code Auto mode architecture](https://www.anthropic.com/research/claude-code-auto-mode).
Cindro's current scope is typed native operations. Legacy shell, arbitrary MCP
and provider-native commands retain their existing gates and isolation.

`action.list` reports the review request rate across stored managed actions and
the share of terminal actions that reached completed, denied, expired, or failed
status without a review request.
`policy.decisions` reports deterministic and judge verdicts, repeated denied
attempts, latency, and estimated usage cost
where pricing is available. The judge evaluation counts incorrect denials,
unnecessary escalations, unsafe allows and invalid responses using labeled cases.

### Contract B — NormalizedBrainEvent (brain output -> control events)

Every brain emits the same event shape so the UI is brain-agnostic:
`{"kind":"<k>", ...fields}` where `k` is one of:

`thread_started{thread_id}` | `turn_started` | `thinking{text}` |
`message{role,text}` | `tool_call{call_id,name,args}` |
`tool_result{call_id,ok,output}` | `approval{approval_id,summary,risk}` |
`diff{path,patch}` | `usage{input_tokens,output_tokens,...}` | `final{}` |
`error{message}`.

**CodexBrain mapping** (from `codex exec --json`, verified in the spike):
`thread.started` -> `thread_started`; `turn.started` -> `turn_started`;
`item.*` assistant text -> `message`, command/tool -> `tool_call`/`tool_result`;
`turn.completed` -> `usage` then `final`. Codex MUST be spawned with stdin
`</dev/null` (else it blocks reading stdin), `--sandbox` per profile
(coder = workspace-write; coworker = workspace-write + computer-use MCP),
`-C <cwd>`, `-m <model>`, `--json`.
ClaudeBrain (`claude -p --output-format stream-json --input-format stream-json`)
and ApiBrain (direct OpenAI/Anthropic/Ollama loop) arrive in Wave 5.

### Contract C — Device protocol (jarvisd <-> phone) — Wave 3+

WebSocket on `:8796` (bound to the tailnet address) with an **ed25519** device-signed handshake
(libsodium; *not* P-256 as earlier drafts said), QR pairing and capability tiers.

- *Pairing:* `devices.pair_start` (admin) mints a 6-digit, 5-minute, single-use code shown as a
  `jarvis://pair` QR. The device sends `{"hello":true, "device_pubkey":<b64 ed25519>, "name", "pair_code"}`
  and gets `{"paired":true, "device_id", "fp", "capabilities"}`.
- *Every later connection:* `{"hello":true, "device_pubkey", "name"}` → `{"challenge":<b64 32 bytes>}` →
  `{"sig":<b64 ed25519 signature over the challenge>}` → `{"authed":true, "device_id", "fp", "capabilities"}`.
  `fp` is the daemon identity fingerprint the device pinned at pairing.
- *Requests* use the Contract A frame shape; `capabilities` maps each method to its tier
  (`read` / `action` / `biometric`). Session events, `session.subscribe{…since_seq}`, `events.since`,
  `request_id` idempotency and `approval.resolved` behave exactly as on Contract A (above).
- Binary frames carry mirror video. Devices persist to `~/.config/jarvis/devices.json`.

## Ports

| Port  | Endpoint                                   | Used by |
|-------|--------------------------------------------|---------|
| 8794  | `http://127.0.0.1:8794/mcp`           | computer-use MCP engine (the desktop-use server the brain calls). |
| 8795  | `ws://127.0.0.1:8795/control/ws`           | Contract A control protocol (sidebar/clients <-> jarvisd), loopback only. |
| 8796  | `ws://...:8796`                            | Contract C device protocol (jarvisd <-> phone), Wave 3+. |

## Config & state

- `~/.config/jarvis/config.toml` — brains, `default_brain=codex`,
  `default_model`, `ports{control:8795, device:8796}`, cwd defaults.
- `~/.config/jarvis/admin/admin_token` — admin control-WS bearer (0600 in a 0700 dir, auto-generated).
- `~/.config/jarvis/control_token` — engine (restricted) control-WS bearer (0600, auto-generated).
- `~/.config/jarvis/devices.json` — paired devices (Wave 3+).
- `~/.local/share/jarvis/jarvis.db` — SQLite: sessions, threads, events, queue,
  schedules, memories, skills, ssh_allow, plugins, devices, audit.
- `~/.computer-use/config.yaml` — computer-use bearer; jarvisd injects it into
  the spawned codex/claude MCP config so the brain can reach the engine at
  `http://127.0.0.1:8794/mcp`.

## Data flow (Workflow #1 vertical slice)

```
  user types in sidebar
        |
        v  Contract A request: session.create / session.send
  cindro-sidebar  ───────ws://127.0.0.1:8795────────▶  jarvisd
        ▲                                                  |
        |                                                  |  spawn brain
        |                                                  v
        |                                          CodexBrain (codex exec --json,
        |                                          stdin </dev/null, sandbox per
        |                                          profile, computer-use MCP for
        |                                          coworker @ :8794)
        |                                                  |
        |                                                  |  raw codex JSONL
        |                                                  v
        |                                          normalize -> Contract B
        |                                          NormalizedBrainEvent
        |                                                  |
        |   Contract A event: session.event{ev:...}       |
        └──────────────────────────────────────────────────┘
                         (streamed back to UI; persisted in jarvis.db)
```

1. The sidebar opens the control WebSocket (Contract A) using the auto-generated
   token and issues `session.create` (choosing profile + brain + model).
2. `jarvisd` creates a session row in `jarvis.db`, spawns the selected brain
   (CodexBrain for now) with the profile-appropriate sandbox, and — for the
   `coworker` profile — wires the computer-use MCP (`:8794`) into the brain so it
   can drive the screen.
3. The brain's raw output (e.g. `codex exec --json` JSONL) is parsed into
   **Contract B** NormalizedBrainEvents.
4. Each event is persisted and pushed to subscribed clients as a Contract A
   `session.event`, which the sidebar renders in the chat view (messages, tool
   calls/results, diffs, approvals, usage, final).
5. Approvals flow back via `approval.respond`; cancellation via `session.cancel`.

## Desktop layer-shell notes (proven in spike)

The sidebar uses LayerShellQt directly — do **not** call the deprecated
`useLayerShell()`. For the QWindow/QQuickWindow: `LayerShellQt::Window::get(w)`,
then accumulate anchors into `LayerShellQt::Window::Anchors` with `|=` (the anchor
enums lack QFlags operators), and call
`setLayer`/`setAnchors`/`setExclusiveZone`/`setScope("cindro-sidebar")`/
`setKeyboardInteractivity(... KeyboardInteractivityOnDemand)`. Run with
`QT_QPA_PLATFORM=wayland`. Right-anchoring + keyboard focus are confirmed on
KWin 6 and native Sway (wlroots).
```


## ACP bridge + web dashboard (external client contracts)

- **`acp-bridge/` (jarvis-acp)** — a Python stdio process the EDITOR spawns
  (Zed `agent_servers`, JetBrains): newline-delimited ACP JSON-RPC 2.0 ⇄ the
  Contract A control WS. `session/new` → `session.create` + immediate
  `session.subscribe` (scoping guard); `session/prompt` → `session.send` with
  the normalized event stream mapped to ACP `session/update` chunks;
  `kind=approval` → `session/request_permission` → `approval.respond`.
- **`web/`** — a Bun+Vite+SolidJS SPA with full desktop-GUI page parity (Home/
  Chat/Voice/Computer/Canvas/Widgets/Sessions/Memory/Skills/Agents/Schedules/
  Activity/Graph/Replay/MCP/Plugins/SSH/Phone/Settings, plus Browser),
  speaking the same Contract A client dialect straight to
  `ws://127.0.0.1:8795` (pairing-code redemption on `/control/pair`, both
  session-scoping layers, streamed chat + approvals). `web/server.ts` (Bun)
  only serves the built static files; the daemon stays loopback-only —
  remote use means an SSH/tailscale port-forward, never a daemon bind flag.
  A browser tab has no filesystem access, so the widget saved-library
  (`~/.local/share/jarvis/saved_widgets.json` on GUI/TUI) falls back to
  `localStorage` there instead — see `web/README.md`'s "Known differences"
  section for this and other browser-specific trade-offs.

## Personal bot computers on Core

Server personal desktops use the isolation boundary in
[ADR 0006](adr/0006-personal-desktop-isolation.md). A private display alone is
not that boundary. `AgentDesktop` runs headless Sway, session engines, Chromium
and applications through the rootless desktop sandbox runner, with private
Linux namespaces, curated readonly runtime files and only the owning bot's
home, browser state and authorized workspaces mounted. Persistent storage
continues to use bot ID and trust domain; runtime sockets and session grants
are ephemeral.

Applications have no host network or management sockets. A destination-filtered
Unix-socket proxy provides authorized public HTTP/HTTPS access. The host MCP
gateway relays requests to the selected engine's Unix socket and authorizes
exact operations through Core policy and the durable Action Manager. The
desktop receives only a public execution-verification key and desktop-local
bearers; it receives no Core signing key, provider credentials, admin token or
global engine authority. Browser-only pairings connect the visible Chromium
instance to its own engine through namespace-local relays.
Engine endpoints live under a readonly directory in every application namespace;
each trusted engine can write only its own endpoint. Background command
namespaces also see engine endpoints and configuration readonly, preventing a
terminal or application from replacing the engine that supplies policy context.

Delegated cgroup v2 limits cover the complete desktop process tree. Provisioning,
streaming, input leases and suspension remain Core-owned lifecycle operations.
Paired clients view the daemon relay and never receive engine credentials or
private engine addresses. User control of a bot's computer is distinct from
permission for a bot to control the user's physical screen.

The computer-use gateway uses shared operation names with platform backends.
Core owns the request's bot, task and desktop
identity and checks authorization on each execution. Browser operations also
bind the authorized browser, tab and origin. Input adapters run through the
selected compositor's virtual seat. Clipboard, OCR, accessibility and office
adapters have separate dependency requirements and use only the authorized
desktop's application state.

A lend setting allows a connected device to offer a supported operation.
Outpost and Core check current enrollment and permissions before using a
device capability. Explicitly selecting the laptop changes the execution
target only when an applicable device operation is available. A session that
uses its own Linux desktop stays bound to that desktop. The
[cross-platform capability matrix](COMPUTER_USE_CAPABILITY_MATRIX.md) lists
implemented backends, permission requirements, equivalent operations and
pending platform integration.

The [E23 acceptance report](E23_ACCEPTANCE.md) records actual Sway, extension,
MCP, persistence, worker and resource evidence separately from remaining
authenticated-provider, installed-resource and physical-device acceptance.

### Paired device capability providers

Core's session MCP gateway can discover a separately enrolled provider on the existing
DeviceServer socket. The provider protocol binds encrypted reverse RPC to the paired
identity and current connection generation. The tool pin, explicit bot and lending grants,
policy review, and durable Action Manager gate execution. See [Paired device capability
providers](DEVICE_PROVIDERS.md) for the wire contract, adapter interface and Windows scope.
