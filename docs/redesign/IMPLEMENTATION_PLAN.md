# Cindro implementation plan

> Generated from `prototype/build-plan.js` by `gen-implementation-plan.js`. Edit the JS, then regenerate. The same data renders in the prototype’s **Build plan** tab.

How to build everything in [CINDRO_PLAN.md](CINDRO_PLAN.md) (directions 001–041), starting from the code in this repo today. **11 milestones, 43 epics, 279 issues.** Android is the only phone platform; `iphone_app/` gets no new work.

Issue sizes: **S** ≤ 2 days, **M** ≤ 1 week, **L** ≤ 3 weeks (split further when picked up). Areas map to repo folders:

| Area | Folder |
|---|---|
| `core` | core/ (C++/Qt) |
| `daemon` | daemon/ jarvisd |
| `desktop` | desktop/ QML app |
| `android` | android/ Kotlin/Compose |
| `web` | web/ SolidJS |
| `cli` | cli/ TUI |
| `ext` | extension/ Chrome |
| `cu` | computer-use/ engine |
| `outpost` | outpost-mcp/ (Python + Go agent) |
| `proxmox` | proxmox-mcp/ |
| `windows` | windows/ edition |
| `pkg` | packaging/ installer & services |
| `scripts` | scripts/ live smoke & acceptance |
| `ci` | .github/ CI |
| `docs` | docs/ |

Every change follows the repo flow: work on `dev` → `qa` → PR to `main` (the user merges). Windows-only work stays inside `windows/`. Android: bump `versionCode`/`versionName` on every shippable change.

## Milestones

### M0 — Decide and prepare

Close the open design questions with spikes and ADRs, lock the visual system and face spec, and turn the prototype scenarios into a real (pending) acceptance suite.

Epics: [E00](#e00--spikes-and-decisions-adrs) Spikes and decisions (ADRs) · [E01](#e01--design-system-and-living-bot-faces) Design system and living bot faces · [E02](#e02--acceptance-harness-from-the-prototype) Acceptance harness from the prototype

Exit criteria:
- Every open question in CINDRO_PLAN.md has an ADR
- Design tokens and face spec v1 published for all renderers
- Acceptance suite skeleton runs in CI (all pending)

### M1 — Server foundation (cindro-core)

One VM on the R710 runs everything, installed from one prompt. Laptop and phone pair over Tailscale and lend tools. One event stream, one task fabric, audit, watchdog and first backups.

Epics: [E03](#e03--cindro-core-vm-and-one-prompt-installer) cindro-core VM and one-prompt installer · [E04](#e04--pairing-device-registry-and-tool-lending) Pairing, device registry and tool lending · [E05](#e05--one-event-stream-across-devices) One event stream across devices · [E06](#e06--durable-task-fabric-and-router) Durable task fabric and router · [E07](#e07--audit-watchdog-and-first-backups) Audit, watchdog and first backups

Exit criteria:
- One-prompt install on a clean Proxmox host and on an existing VM
- Laptop down: bots keep working, laptop work queues; laptop back: tools return within one heartbeat
- Phone starts a task, laptop watches it, same sequence numbers
- End-to-end scenarios gated here: First run (install + pair part)

### M2 — Trust: policy, approvals, vault

Every action passes one policy engine with intent checks and an independent judge. Every approval is a server-sent phone notification confirmed by fingerprint. Kill switches and a model-blind vault.

Epics: [E08](#e08--policy-engine-and-permission-modes) Policy engine and permission modes · [E09](#e09--intent-checks-independent-security-judge-constitution) Intent checks, independent security judge, constitution · [E10](#e10--fingerprint-approvals-sent-by-the-server) Fingerprint approvals sent by the server · [E11](#e11--security-operations-trust-domains-kill-switches) Security operations, trust domains, kill switches · [E12](#e12--model-blind-vault-and-browser-profiles) Model-blind vault and browser profiles

Exit criteria:
- decide() precedence table from the prototype passes as unit tests against the real engine
- Forged/stale/replayed approval proofs rejected
- Emergency stop works with no model available
- End-to-end scenarios gated here: Intent/security stress

### M3 — Team and brains

Executive and specialists with identities, inboxes and schedules; per-role model profiles and a usage controller; proactive briefings; memory v1; personal modes.

Epics: [E13](#e13--executive-specialists-workers-and-inboxes) Executive, specialists, workers and inboxes · [E14](#e14--model-profiles-and-usage-controller) Model profiles and usage controller · [E15](#e15--proactive-executive-briefings-check-ins-interruptions) Proactive executive: briefings, check-ins, interruptions · [E16](#e16--layered-memory-v1) Layered memory v1 · [E17](#e17--personal-modes) Personal modes

Exit criteria:
- Morning briefing fires on the server with the laptop off and reaches the phone
- Switching a specialist’s provider keeps identity and memory
- Interactive work keeps reserved capacity under quota pressure
- End-to-end scenarios gated here: Busy April morning

### M4 — New UI on every surface

The black, simple-by-default redesign with living bot faces: Home dashboard, Bots with one panel per bot, Grok-style settings, chat-first setup, on desktop, Android, web, TUI and Windows (Android is the only phone platform).

Epics: [E18](#e18--desktop-app-redesign-qml) Desktop app redesign (QML) · [E19](#e19--android-app-redesign-compose) Android app redesign (Compose) · [E20](#e20--web-tui-and-extension-parity) Web, TUI and extension parity · [E21](#e21--setup-installers-and-chat-first-onboarding) Setup: installers and chat-first onboarding · [E22](#e22--windows-pc-client) Windows PC client

Exit criteria:
- Prototype parity checklist green per surface
- Offscreen QML smoke + Android UI tests pass
- First-run chat completes on a fresh server
- End-to-end scenarios gated here: First run (onboarding chat part)

### M5 — Bot computers and shared tools

Every bot gets its own persistent server desktop you can watch and take over; one MCP gateway with Studio; fleet enrollment; per-agent workspaces with two-way file sync.

Epics: [E23](#e23--per-bot-server-desktops-and-computer-use) Per-bot server desktops and computer use · [E24](#e24--mcp-gateway-and-mcp-studio) MCP gateway and MCP Studio · [E25](#e25--vm-and-device-fleet) VM and device fleet · [E26](#e26--agent-workspaces-and-two-way-file-sync) Agent workspaces and two-way file sync

Exit criteria:
- Seven bots, seven live desktops within the active cap
- Unapproved MCP schema change quarantined
- Conflicting offline edits preserved, path escape rejected
- End-to-end scenarios gated here: Automatic file sync

### M6 — Coding, learning and quality

A bot runs headless Claude Code sessions on the laptop through claude-sessions MCP, visible in its panel; engineering memory; shared skills; verification and recovery; objectives and capacity.

Epics: [E27](#e27--claude-code-on-the-laptop-managed-by-a-bot-claude-sessions) Claude Code on the laptop, managed by a bot (claude-sessions) · [E28](#e28--engineering-memory) Engineering memory · [E29](#e29--shared-skills-and-skill-studio) Shared skills and Skill Studio · [E30](#e30--verification-and-recovery) Verification and recovery · [E31](#e31--objectives-dependencies-and-capacity) Objectives, dependencies and capacity

Exit criteria:
- Phone starts a coding task, laptop runs real Claude Code, phone and laptop see the same stream
- Fresh session on the other provider receives the right lessons
- Claimed-but-failing work stays verifying
- End-to-end scenarios gated here: Remote coding

### M7 — Living apps

Each bot plans, codes, tests and publishes its own real app; sandboxed hosting with an SDK and policy-checked actions; first-run builds in the chat; deep drill-down in every domain.

Epics: [E32](#e32--app-engine-bots-build-their-own-apps) App Engine: bots build their own apps

Exit criteria:
- Forge’s app: PR count → list → PR → diff with line numbers → CI step logs → permitted action
- Failed responsive test keeps the old version live
- Apps load sandboxed on desktop, Android and web
- End-to-end scenarios gated here: Deep development app

### M8 — Phone and voice

Phone as a capability provider, Cindro as the default Android assistant with voice, screen context with consent, and universal capture.

Epics: [E33](#e33--phone-capability-provider) Phone capability provider · [E34](#e34--default-assistant-voice-and-screen-help) Default assistant, voice and screen help · [E35](#e35--universal-capture) Universal capture

Exit criteria:
- Side key opens the sheet on the user’s phone; torch by voice
- Location/screen denied → nothing captured
- Shared PDF routed to the right bot with provenance
- End-to-end scenarios gated here: Android assistant

### M9 — Intelligence

Permission-aware global search, a living knowledge graph, apprenticeship and shadow mode, the automation studio and memory consolidation.

Epics: [E36](#e36--global-search) Global search · [E37](#e37--living-knowledge-graph) Living knowledge graph · [E38](#e38--apprenticeship-and-shadow-mode) Apprenticeship and shadow mode · [E39](#e39--event-bus-and-automation-studio) Event bus and automation studio · [E40](#e40--memory-consolidation-dreaming) Memory consolidation (“dreaming”)

Exit criteria:
- Revoked grant removes results immediately
- Observe-stage agent provably writes nothing
- Workflow test against recorded events shows side effects before publish

### M10 — Reliability and release

Disaster recovery, safe upgrades, the eight end-to-end scenarios on real hardware, security review, docs and release through dev → qa → main.

Epics: [E41](#e41--disaster-recovery-and-safe-upgrades) Disaster recovery and safe upgrades · [E42](#e42--end-to-end-acceptance-hardening-and-release) End-to-end acceptance, hardening and release

Exit criteria:
- Encrypted restore to a clean host with measured RPO/RTO
- All eight end-to-end scenarios pass on R710 + Victus + phone
- Release cut through the normal branch flow
- End-to-end scenarios gated here: Recovery and learning, All eight end-to-end scenarios

## Epics and issues

### E00 — Spikes and decisions (ADRs)

**Milestone:** M0 · **Plan directions:** 009, 010, 011, 012, 013, 014, 005, 008, 023, 024, 026, 028, 030, 032, 033, 036, 037, 041, 003, 027, 029, 031 · **Builds on:** docs/ARCHITECTURE.md, AGENTS.md

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E00.01 | ADR process: docs/redesign/adr/ template and index; every spike ends in an ADR | `docs` | S | Template merged; each issue below links its ADR |
| E00.02 | Server OS for cindro-core: Ubuntu vs Fedora, KDE components, nested Sway per-bot desktops, systemd service user | `pkg` | M | ADR picks the distribution; a test VM runs headless nested Sway + computer-use engine |
| E00.03 | Claude Code CLI capability check on the laptop: version, stream/JSON output, resume by exact session ID, live steering, blocking permission hooks, interrupt, skills folders, auth status, terms/billing | `outpost` | M | ADR lists which 014/041 operations each CLI version supports; unsupported ones are marked, not faked |
| E00.04 | Codex CLI on the server: headless device-code auth, non-interactive mode, usage/rate-limit signals, concurrency | `core` | M | Script proves an unattended Codex turn on a test VM; limits documented |
| E00.05 | File sync engine: Syncthing over the tailnet (no public discovery/relay) vs alternatives; conflicts, ignores, versioning, Linux↔Windows | `pkg` | M | ADR; two-machine test shows keep-both conflicts and rejected path escape |
| E00.06 | Memory: benchmark SQLite FTS5 + local embeddings, per-provider token estimators, compaction; identify the “Claude-style memory” reference the user meant | `core` | M | ADR with recall/latency numbers on a sample corpus; chosen embedding model runs locally |
| E00.07 | Engineering-memory schema, evidence capture and promotion-to-skill rules; skill sync adapter, repo authority and conflict policy | `core` | M | ADR with schema, retrieval eval plan and Git-tracked skill rules |
| E00.08 | App Engine runtime: framework, sandbox per surface (QML WebEngine, Android WebView, web iframe isolated origin), SDK contract, CSP, build/deploy model, per-agent budgets | `web` | L | Hello-world app loads sandboxed on desktop, Android and web with no access to Cindro cookies/storage |
| E00.09 | Security judge candidates: providers/models for classifier and escalation, eval set v0, latency/cost, fail-closed behaviour, native CLI hook enforcement | `core` | M | ADR with false-allow/false-block rates on the eval set |
| E00.10 | Android on the user’s real phone: RoleManager assistant role, VoiceInteractionService, side-key, BiometricPrompt class 3 + keystore signing, MediaProjection, AccessibilityService limits, Play policy, OEM background limits | `android` | L | ADR records exactly what works on the actual Samsung model/OS |
| E00.11 | Per-bot desktop footprint: RAM/CPU idle vs active per nested desktop + CDP browser; default active cap; VM sizing | `cu` | M | Measured numbers; default cap and VM size chosen |
| E00.12 | Vault: integrate an audited password manager vs own broker; autofill isolation from scripting/DOM/devtools | `core` | M | ADR; threat model reviewed |
| E00.13 | Connectors wave 1: Google (Calendar, Gmail, Drive), GitHub, Canvas; OAuth client setup and minimum scopes | `core` | M | OAuth apps registered; scope list per connector; consent tested with the user’s own accounts |
| E00.14 | Provider usage telemetry: what Codex, Claude Code and APIs report vs what must be estimated | `core` | S | Table per provider: reported / estimated / unavailable |
| E00.15 | Agent internals: specialist memory vs shared context, inbox delivery, inherited vs separately authorized permissions, how proactive signals, schedules, notifications and budgets interact | `core` | M | ADR resolving the corresponding open questions |
| E00.16 | Capture storage, global index layout with permission labels, graph tables, shadow-eval datasets, mode precedence edge cases | `core` | M | ADR covering 027/029/030/031/032 storage decisions |
| E00.17 | Backups: destination, encryption key recovery, RPO/RTO targets | `pkg` | S | ADR with targets that M10 will measure |
| E00.18 | Windows PC role: client that connects and lends tools; isolation rule (windows/ never touches core/daemon/desktop/computer-use) | `windows` | S | ADR; matches AGENTS.md Windows rules |

### E01 — Design system and living bot faces

**Milestone:** M0 · **Plan directions:** 034, 035, 001 · **Builds on:** prototype ui-core.js Face + styles.css tokens

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E01.01 | Design tokens: true-black palette, raised surfaces, hairlines, semantic colours (amber needs-you, red failure, green verified), Geist type, spacing, radii, motion; export to QML, Compose, CSS, SwiftUI | `docs` | M | tokens.json + generated files; prototype colours match |
| E01.02 | Bot face spec v1 (JSON): bodies blob/cloud/star/clover/flower/drop/circle, colour, personality → tempo + trick set, states idle/listening/thinking/talking/working/happy/surprised/blocked/alert/sleeping/offline | `docs` | M | Spec + fixtures generated from the prototype Face |
| E01.03 | Motion engine: random blinks and glances, personality tricks every few seconds when idle/done, state loops, random reaction on press, reduced-motion; users never pick animations | `desktop` | M | Same behaviour on every renderer; reduced-motion collapses to fades |
| E01.04 | Truthful state mapping: a face only shows a state the agent is actually in (from daemon events) | `core` | S | Unit test maps every agent state; no UI-only states |
| E01.05 | QML face component | `desktop` | L | All bodies × states render; offscreen smoke; smooth on the Victus |
| E01.06 | Compose face component (+ notification icon and home-screen widget variants) | `android` | L | All bodies × states; widget shows live state |
| E01.07 | SolidJS face component for web/; TUI glyph fallback | `web` | M | web/ renders the same spec |
| E01.08 | Retire ArcReactor.qml / HudFrame.qml / Orbitron cyan theme on every surface | `desktop` | M | No references remain; screenshots updated |

### E02 — Acceptance harness from the prototype

**Milestone:** M0 · **Plan directions:** 038, 016 · **Builds on:** docs/redesign/prototype scenarios.js, scripts/*_test.py

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E02.01 | Keep the prototype as the UI reference: link from README and AGENTS.md; label all its data as simulated | `docs` | S | Docs merged |
| E02.02 | Port all prototype scenarios to scripts/acceptance/*.py over the real Contract A/C WebSocket, marked pending until each feature lands | `scripts` | M | Suite runs; pending count visible |
| E02.03 | Verifier worker: a temporary agent that checks acceptance criteria against real daemon state, never against claims | `core` | M | Verifier reports pass/fail with evidence links |
| E02.04 | CI job: run the acceptance suite against a disposable cindro-core VM on the self-hosted runner | `ci` | M | Nightly run publishes a report |
| E02.05 | Rule: simulated passes are not evidence; real verification uses live smoke scripts, tests and hardware | `docs` | S | Stated in AGENTS.md and the PR template |

### E03 — cindro-core VM and one-prompt installer

**Milestone:** M1 · **Plan directions:** 037, 018, 009, 033 · **Builds on:** packaging/install.sh, proxmox-mcp/, systemd units

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E03.01 | One-prompt installer (curl … \| sh): detects Proxmox host vs existing VM; shows each step; idempotent and resumable | `pkg` | L | Re-run after a failed step resumes; a second full run changes nothing |
| E03.02 | Provision the VM through a least-privilege Proxmox API token; ask y/N before anything that changes the Proxmox host | `proxmox` | M | Refuses without confirmation; creates the sized VM |
| E03.03 | Install jarvisd, App Engine, MCP gateway, vault broker, scheduler as systemd services under an unprivileged cindro user, not tied to a GUI login; separate persistent storage | `pkg` | M | Services survive reboot with nobody logged in |
| E03.04 | Graphical stack for per-bot desktops (headless nested Sway + KDE pieces per ADR) | `pkg` | M | A bot desktop starts headless |
| E03.05 | Join the tailnet; ship tailnet ACL/grant template; device identity | `pkg` | S | Only paired devices reach cindro-core ports |
| E03.06 | Server brain sign-in: Codex device-code flow; installer never installs or runs Claude Code on the server | `pkg` | S | Install log shows Codex signed in; guard test confirms no claude binary or credentials on the server |
| E03.07 | Print laptop pairing code + phone QR at the end; the main bot wakes; hand off to the chat setup | `pkg` | S | Codes work in E04 pairing |
| E03.08 | Default sizing from the spike (daemon + 2–3 active desktops) and disk layout for state/backups | `pkg` | S | Documented defaults; installer applies them |

### E04 — Pairing, device registry and tool lending

**Milestone:** M1 · **Plan directions:** 009, 037, 040, 025, 004 · **Builds on:** core PairingManager, DeviceRegistry, PhonePolicyStore; outpost-mcp

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E04.01 | DeviceRegistry: machine ID, platform, connectivity, heartbeat/last seen, advertised capabilities, constraints, resource state | `core` | M | Registry survives restart; stale devices go offline after missed heartbeats |
| E04.02 | Lend settings per device, chosen at install and editable: laptop files, laptop apps (isolated desktop), Claude Code, real screen (ask / never); phone categories | `core` | M | Turning a lend off removes the tool from the gateway within one heartbeat |
| E04.03 | Dynamic capability registration in the MCP gateway on connect/disconnect; offline means unavailable, never assumed | `daemon` | M | Laptop sleep → its tools disappear; wake → return |
| E04.04 | Device revocation: rotate tokens, end sessions, reconcile tasks | `daemon` | M | Revoked phone cannot approve or connect |
| E04.05 | Tighten Outpost’s full-trust exec after pairing: scoped capabilities only before any proactive agent may use it | `outpost` | L | Pairing alone grants nothing; exec requires a policy grant |
| E04.06 | Devices card on Home for every surface: server/laptop/phone, online/down, tools lent (on/asks/off/paused), work waiting | `desktop` | M | Matches the prototype; updates live |
| E04.07 | Pins sync across devices (user preference on the server) | `core` | S | Pin on phone → laptop updates |

### E05 — One event stream across devices

**Milestone:** M1 · **Plan directions:** 009, 002 · **Builds on:** core SessionStore, Protocol; daemon ControlServer/DeviceServer

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E05.01 | Single event log: stable session/task IDs, sequence numbers, snapshot + ordered deltas, replay on reconnect | `core` | L | Reconnecting client receives exactly the missed events |
| E05.02 | Idempotency keys and request dedupe across clients | `core` | M | Double-submitted message creates one turn |
| E05.03 | Cross-device: start on phone, watch on laptop; first valid approval resolves; disconnected clients never replay stale approvals | `daemon` | M | Live smoke script proves it |
| E05.04 | Server-unreachable states: cached view, outbox held on the device, replayed once | `desktop` | M | No duplicate after reconnect |
| E05.05 | Update docs/ARCHITECTURE.md Contract A/C for the new events | `docs` | S | Docs merged |

### E06 — Durable task fabric and router

**Milestone:** M1 · **Plan directions:** 020, 009, 037, 006 · **Builds on:** core KanbanStore, Scheduler; Plan Mode enforcement

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E06.01 | Typed task spec: repo/worktree, capabilities, device affinity, priority, dependencies, budget, deadline, acceptance criteria, required approval, evidence | `core` | L | Schema + migrations; tasks survive restart |
| E06.02 | Leases, heartbeats, checkpoints, retry/resume, cancellation, idempotent delivery, worktree locks, concurrency limits | `core` | L | Killed worker resumes from checkpoint without duplicate writes |
| E06.03 | Router: bot’s own server desktop by default; laptop only when a task needs its files/apps/browser or the user says so in words; real screen only when asked in words + approval; never Claude Code on the server; no per-message run-on picker | `core` | M | Prototype routeWork cases pass as unit tests |
| E06.04 | Laptop offline: server work continues, laptop work queues, unknown state until reconciled, reconcile on reconnect | `core` | M | Live smoke: laptop off → queued; on → runs once |
| E06.05 | Runaway-delegation guard: spawn caps, no recursive promotion | `core` | S | Cap enforced in tests |
| E06.06 | Separate user tasks, agent tasks and external side effects | `core` | S | Task types visible in API |
| E06.07 | Tasks view: filter, reassign, hold, retry, dependency drill-down, audit (desktop/web/phone) | `desktop` | M | Actions call the real API |

### E07 — Audit, watchdog and first backups

**Milestone:** M1 · **Plan directions:** 022, 033 · **Builds on:** core AuditLog, Updater; packaging units

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E07.01 | Append-only audit with actor, policy revision, evidence, secret redaction; export | `core` | M | Tamper check; secrets never logged |
| E07.02 | Independent watchdog (systemd, no LLM): daemon, DB integrity, queue, disk, backup freshness, crash loops; bounded restart/backoff; alerts | `pkg` | M | Crash-loop stops after N tries and alerts |
| E07.03 | Encrypted versioned backups: consistent DB snapshot, integrity manifest, retention, one off-host copy; vault/auth excluded | `pkg` | M | Backup verifies; contains no raw credentials |
| E07.04 | Emergency stop reachable from every client without any model or classifier | `daemon` | S | Works with all providers down |

### E08 — Policy engine and permission modes

**Milestone:** M2 · **Plan directions:** 019, 022, 024 · **Builds on:** core TrustPolicyStore, InjectionGuard, ToolLoopGuard, Plan Mode

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E08.01 | One decision service for MCP, app actions, device tools, browser, file sync, scheduled jobs and delegation | `core` | L | Every executor calls it; no bypass path |
| E08.02 | Precedence: platform/explicit deny > mandatory ask > narrow allow > classifier > fail-closed; deny on broken auth or unavailable policy | `core` | M | Prototype decide() ordering passes as a table test |
| E08.03 | Modes: Read-only/Plan, Ask, Auto, custom scoped profile; no global bypass | `core` | M | Mode switch audited; Auto still asks on high impact |
| E08.04 | Grants: subagent = intersection of parent, task scope and own grant; temporary grants expire; broad shell never counts as a safe allow; cumulative/batch limits | `core` | M | Delegation and batch tests pass |
| E08.05 | Enforcement at execution boundaries: MCP gateway, app action broker, filesystem sandbox, Outpost/VM supervisor, phone executor | `daemon` | L | Direct CLI/app/device bypass attempts fail |
| E08.06 | Approval binding: canonical action hash + arguments, actor, nonce, expiry, policy revision; re-decide at execution; policy change rechecks pending approvals | `core` | M | TOCTOU and substitution tests pass |
| E08.07 | Approval UI content: plain why/what/target, exact diff or command, destinations, risk, safer options; once / this task / standing rule / deny | `desktop` | M | All surfaces show the same card |
| E08.08 | Policy Studio: matrix by agent/tool/VM/repo/path/domain, rule preview and dry-run, explain decision, review/revoke grants | `desktop` | L | Dry-run on any action explains the matched rule |
| E08.09 | Negative test pack: injected tool output, confused deputy, path escape, schema change, lost connectivity, delegation attempts | `core` | M | Runs in CI |

### E09 — Intent checks, independent security judge, constitution

**Milestone:** M2 · **Plan directions:** 024, 019, 031, 023 · **Builds on:** core ApiBrain for classifier calls

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E09.01 | Signed intent envelope at task admission: original instruction, objective, actor, scope, side effects, rules, expiry, bounds; delegation cannot expand it | `core` | M | Background tasks carry their exact standing authorization |
| E09.02 | Classifier adapter: user-selected independent model + optional escalation; input = envelope + rules + normalized action + provenance-labelled context; output schema allow/ask/deny + reason + rule IDs; rejects invalid/late output | `core` | L | Untrusted text is data; schema violations fail closed |
| E09.03 | Redaction and egress policy before any external classifier call | `core` | S | Secrets never leave |
| E09.04 | Constitution: rules from chat proposal + approval or settings; normalized to scoped policy with owner, version, exceptions, expiry; preferences vs hard rules; rollback; pending actions rechecked | `core` | M | Agent cannot rewrite or reinterpret rules |
| E09.05 | Native CLI enforcement through blocking permission hooks/sandbox (observing streams is not enforcement) | `outpost` | M | Hook denies before execution |
| E09.06 | Failure: classifier down or unsure → ask/wait; no silent fail-open or weaker fallback; only exact-context decision cache | `core` | S | Outage test |
| E09.07 | Security Center: auto decisions with reason, rule, actor, target, model/version; side-effect preview | `desktop` | M | Every decision explainable |
| E09.08 | Evaluation harness: benign, harmful, indirect injection, exfiltration, ambiguous, multi-step, offline; false positive/negative, latency, cost | `core` | M | Report generated per candidate |
| E09.09 | Voidcraft example as acceptance test: logs/metrics allowed, unrelated VM shutdown denied, restart asks | `scripts` | S | Passes on the real engine |

### E10 — Fingerprint approvals sent by the server

**Milestone:** M2 · **Plan directions:** 039, 019, 025, 026 · **Builds on:** core NotifyService (no Firebase path), android notifications

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E10.01 | Server pushes every ask over the paired device channel; actionable notification Approve (fingerprint) / Deny (no biometric); lock screen; held while offline and delivered once | `android` | M | Phone offline → delivered once on reconnect |
| E10.02 | Android BiometricPrompt class 3 + keystore key requiring authentication; signs action hash, nonce, expiry, policy revision and method (fingerprint/PIN) | `android` | L | Key never leaves the keystore |
| E10.03 | Server verifies signature, nonce, revision and expiry; rejects forged, stale, replayed or mismatched proofs; re-decides before executing | `core` | M | Replay and relabel tests fail as expected |
| E10.04 | Laptop/web/TUI Approve forwards to the phone (waiting state, resend); voice never approves | `desktop` | M | No client executes an approval itself |
| E10.05 | Scopes once / this task / standing narrow rule, each fingerprint-confirmed; first valid approval wins, other prompts go stale | `core` | S | Two-device race test |
| E10.06 | Fallbacks: device PIN (signed by keystore); recovery PIN only when the phone is lost and revoked, 3 wrong tries → 30-minute lockout, every use an incident; emergency stop never needs a fingerprint | `core` | M | Lockout and incident tests |
| E10.07 | No setting relaxes fingerprint-for-every-approval | `core` | S | Settings expose no such toggle; test asserts it |

### E11 — Security operations, trust domains, kill switches

**Milestone:** M2 · **Plan directions:** 022, 033 · **Builds on:** core AuditLog, TrustPolicyStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E11.01 | Trust domains personal/school/business/lab/production: identities, budgets, egress rules, vault boundaries, memory ACLs | `core` | L | Cross-domain access denied by default |
| E11.02 | Kill switches per agent, device, tool, domain and global, with real reconciliation (cancel jobs, disconnect sessions, revoke) | `daemon` | M | Stop-all leaves nothing running |
| E11.03 | Incident view: denied actions, stale permissions, unusual usage, connector changes, recovery-PIN events | `desktop` | M | Incidents link to evidence |
| E11.04 | Dry-run and pre-change snapshots for risky operations; never promise rollback of external changes | `core` | S | Dry-run available on risky tools |
| E11.05 | Policy administration outside agent authority | `core` | S | Agents get read-only policy views |

### E12 — Model-blind vault and browser profiles

**Milestone:** M2 · **Plan directions:** 005, 004, 036 · **Builds on:** core SecretCipher (secrets.json OS-backed encryption)

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E12.01 | Vault store per ADR (OS-backed keys or integrated audited manager) | `core` | M | Encrypted at rest; key recovery documented |
| E12.02 | Autofill broker outside the model: origin-bound, isolated login session (no scripting/DOM/devtools access by agents) | `cu` | L | Agent can request login, never read the password |
| E12.03 | Secrets excluded from tool outputs, logs, screenshots and clipboard | `cu` | M | Leak tests pass |
| E12.04 | New-domain approval; prefer OAuth/passkeys | `core` | S | Ask on first use per domain |
| E12.05 | Browser profiles per bot and trust domain; sharing only by grant; profile lock so two bots never drive one profile | `cu` | M | Unshared profile refused, shared works |

### E13 — Executive, specialists, workers and inboxes

**Milestone:** M3 · **Plan directions:** 006, 007, 002 · **Builds on:** core AgentStore, SessionStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E13.01 | Stable agent IDs and identity (name, body, colour, personality) with per-agent memory, workspace and schedule | `core` | M | Identity survives model changes |
| E13.02 | Executive proposes/creates permanent specialists (approval); specialists spawn temporary workers only; workers inherit scoped budget/permissions; archive lifecycle | `core` | M | No recursive promotion |
| E13.03 | Durable inboxes with acknowledgement/dedupe; scoped agent-to-agent messaging; structured status and escalation | `core` | L | Messages survive restart once |
| E13.04 | Shared priority ledger and coordination (e.g. school bot asks dev bot to defer non-urgent work before an exam) | `core` | M | Deferral visible to both |
| E13.05 | User messages any specialist directly; workers hidden from the roster but visible in Detailed | `daemon` | S | Roster shows only permanent bots |
| E13.06 | Specialist proposals from the life interview (team that fits the user) | `core` | S | Used by onboarding |

### E14 — Model profiles and usage controller

**Milestone:** M3 · **Plan directions:** 023, 028, 014 · **Builds on:** core ModelCatalog (dynamic discovery), ApiBrain/CodexBrain/ClaudeBrain

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E14.01 | Profiles per role: executive, each specialist, worker defaults, coding/review, classifier, escalation, memory, STT/TTS — provider, discovered model, effort, budget, concurrency, timeout, fallback | `core` | M | Unsupported combinations shown, not hidden |
| E14.02 | Provider switch keeps identity, objectives, skills, apps and memory | `core` | S | Test switches Forge provider |
| E14.03 | Usage accounting labelled reported / estimated / unavailable; per agent and task; no invented percentages | `core` | M | Labels visible in UI |
| E14.04 | Admission control: importance, deadlines, reserves for interactive/urgent/security work, defer background, batch, back off on rate limits | `core` | L | Quota-pressure test keeps interactive capacity |
| E14.05 | Limits: per-provider/agent caps, Claude concurrency cap, budgets, approved fallbacks only; never a weaker security model | `core` | M | No unauthorized paid fallback |
| E14.06 | Intelligence Resource Center UI: availability, usage with source and freshness, consumers, queue reasons, reservations, pause/resume, thresholds | `desktop` | M | Matches prototype Usage settings |

### E15 — Proactive executive: briefings, check-ins, interruptions

**Milestone:** M3 · **Plan directions:** 002, 021, 029, 007 · **Builds on:** core Scheduler, Connectors, NotifyService

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E15.01 | Event ingestion v1: signed GitHub webhooks, calendar, authorized mail, VM health; normalize, dedupe, cooldown | `core` | L | Duplicate webhook ignored |
| E15.02 | Scheduler: morning briefing at the user’s time (optional opt-in wake signal), daily/weekly/one-off check-ins from chat or phone, same executive identity | `core` | M | Fires on the server with the laptop off |
| E15.03 | Briefing builder: classes, assignments, competitions, business, overnight outcomes, CI, blockers, decisions, capacity; to phone + inbox; kept if phone offline | `core` | M | Reaches the phone; briefing history kept |
| E15.04 | Interruption filter: silent routine work, summaries, urgent alerts by user rules; consolidated notifications; no “task started” spam | `core` | M | Notification storm test |
| E15.05 | Command center: live milestones, active work, blockers | `desktop` | M | Driven by real events |
| E15.06 | Evening recap and tomorrow prep as configurable workflows | `core` | S | Toggle in Automations |
| E15.07 | Executive proposes and improves skills/workflows (through E29/E39 review) | `core` | S | Proposal needs user approval |

### E16 — Layered memory v1

**Milestone:** M3 · **Plan directions:** 011, 012, 030 · **Builds on:** core MemoryStore (SQLite/FTS5), Hermes memory hooks

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E16.01 | Audit current MemoryStore/MemoryProvider hooks and plan migration | `core` | S | Migration doc |
| E16.02 | Tier 1 working memory: per-provider token estimates, reserved budget, summarize at threshold, references for bulky outputs, immutable instructions kept outside summaries | `core` | L | Long chat keeps decisions and blockers exactly |
| E16.03 | Tier 2 episodic timeline; Tier 3 semantic facts with provenance, confidence, sensitivity, expiry, revisions; Tier 4 procedural links to skills | `core` | L | User correction supersedes old fact |
| E16.04 | Scopes and ACLs enforced at storage and retrieval (private agent, team/domain, executive summaries) | `core` | M | School bot cannot read business memory |
| E16.05 | Context compiler: per-tier budgets, hybrid FTS5 + embeddings, dedupe, rerank; shows which memories were used | `core` | L | “Why this memory” visible |
| E16.06 | Memory UI: inspect/edit/delete, timeline, sources, usage meter, retention, pin/never-store, export; “what do you remember?” | `desktop` | M | Deletion also removes index entries |
| E16.07 | Cross-model handoff package (checkpoint + evidence) | `core` | S | Provider switch keeps context |

### E17 — Personal modes

**Milestone:** M3 · **Plan directions:** 029, 002, 015 · **Builds on:** core SettingsStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E17.01 | Modes School/Development/Competition/Family/Sleep/Vacation + custom: channels, thresholds, quiet hours, digest, budgets, layout presets | `core` | M | Modes stored server-side |
| E17.02 | Switching: manual (phone/desktop/voice), schedule, calendar, opt-in signals; precedence, expiry, hysteresis, time zones/DST, offline reconciliation | `core` | M | Overlapping events do not flap |
| E17.03 | Modes never change grants or cancel commitments | `core` | S | Test asserts identical policy |
| E17.04 | Active-mode indicator with reason, next transition, override; consolidated backlog on return | `desktop` | M | All surfaces |

### E18 — Desktop app redesign (QML)

**Milestone:** M4 · **Plan directions:** 001, 034, 035, 040, 039, 003, 008 · **Builds on:** desktop/ Bridge + QML pages

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E18.01 | New shell: rail Home / Bots / Inbox + search + settings; titlebar shows streaming from cindro-core and latency; Simple/Detailed toggle with per-screen override, synced | `desktop` | L | Matches prototype; Detailed adds tool calls, workers, policy, routing, timings, model, tokens |
| E18.02 | Boot sequence from real daemon state; skippable; can be turned off; reduced-motion fade | `desktop` | M | Status lines come from real state |
| E18.03 | Home dashboard: needs you, briefing, workspaces gallery (opens apps big), bots list, devices card, links to Plans and Files | `desktop` | L | All tiles drill down |
| E18.04 | Bots page: pinned faces on top, other chats below, never duplicated; chat thread with human activity and expandable reasoning summaries | `desktop` | L | Pin/unpin moves the bot |
| E18.05 | Bot panel: face, role/state, Pin; Activity (suggestions, its computer, its app, Claude Code, now, voice & brain), Tasks, Library; hideable | `desktop` | L | Panel data from real APIs |
| E18.06 | Big view: bot computer / app / Claude Code full screen; Esc closes | `desktop` | M | Streams live |
| E18.07 | Approval cards always visible at every detail level; Approve forwards to phone | `desktop` | M | Same as E10 |
| E18.08 | Grok-style settings: one black list of plain rows → focused panels (all prototype sections) incl. Bot Studio (body, colour, personality; no animation picker) and Bot desktops (caps, budget) | `desktop` | L | No dense control walls |
| E18.09 | Inbox (capture), Plans, Files, palette search pages | `desktop` | M | Reachable from Home and palette |
| E18.10 | Offscreen smoke (--demo) for every page | `desktop` | S | CI runs it |

### E19 — Android app redesign (Compose)

**Milestone:** M4 · **Plan directions:** 001, 034, 035, 040, 039, 025 · **Builds on:** android/ MVVM

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E19.01 | Tabs Home / Bots / Inbox / More; Home with needs you, briefing, workspaces strip, devices card | `android` | L | Matches prototype |
| E19.02 | Bots: face row (pinned first), chat, bot panel as a sheet, big views for computer, app and Claude Code | `android` | L | Same data as desktop |
| E19.03 | Heads-up and lock-screen approvals with the fingerprint sheet | `android` | M | E10 flows on device |
| E19.04 | Grok-style settings and Bot Studio | `android` | M | Parity with desktop |
| E19.05 | Bump versionCode/versionName per shippable change; build and push to the phone | `android` | S | Release checklist |

### E20 — Web, TUI and extension parity

**Milestone:** M4 · **Plan directions:** 001, 035, 040, 034 · **Builds on:** web/, cli/jarvis_cli/tui, extension/

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E20.01 | web/: same pages, panel and big views over the control WebSocket | `web` | L | Prototype parity checklist |
| E20.02 | iphone_app/ is frozen: no new features (user is Android-only); keep it building or archive it, and drop it from parity checklists | `docs` | S | Decision recorded in AGENTS.md |
| E20.03 | TUI: bots with pins, panel summary, approvals forward to phone, devices list | `cli` | M | Textual snapshot tests |
| E20.04 | Chrome extension side panel restyle; approvals forward to phone | `ext` | S | Black theme |

### E21 — Setup: installers and chat-first onboarding

**Milestone:** M4 · **Plan directions:** 003, 037, 008, 026, 039 · **Builds on:** packaging/, windows/ installer, android/

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E21.01 | Onboarding is a chat with the main bot: look first (body + colour, live preview), then its name, your name, personality | `desktop` | M | No settings screens in the flow |
| E21.02 | Life interview in chat → proposed team; connector cards with the provider’s own consent screen inline (untick scopes) | `core` | L | Connected with the user’s accounts; scopes reviewed |
| E21.03 | Phone pairing QR inside the chat; laptop shown as already paired | `desktop` | S | Pairs over Tailscale |
| E21.04 | Hire team → every bot, the executive included, builds its first workspace live in the chat (code stream, stages, preview) — uses E32 | `core` | M | Six apps published v1 with tests |
| E21.05 | Morning briefing time last; resumable six stages (identity, life, connectors, environment, team, first briefing); Finish later | `core` | S | Resume after restart |
| E21.06 | Installers before the chat: Linux laptop (rpm/Flatpak), Windows PC (exe/winget, UAC, tray), Android (store or private build, QR, notifications, fingerprint, default assistant role); each asks “what may bots use here?” | `pkg` | L | Matches the prototype Setup tab |
| E21.07 | Settings: run first-run chat again; run server setup again | `desktop` | S | Both idempotent |

### E22 — Windows PC client

**Milestone:** M4 · **Plan directions:** 037, 040, 004, 014, 041 · **Builds on:** windows/ (sandbox v2, UIA, installer)

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E22.01 | Windows client in windows/ only: connect to cindro-core, tray, Win+Space, lend files / Windows apps (isolated desktop) / Claude Code / real screen (asks) | `windows` | L | Never touches core/daemon/desktop/computer-use |
| E22.02 | Isolated desktop for Windows-app tasks using existing Sandbox v2 / UIA work | `windows` | M | Router can target it |
| E22.03 | claude-sessions on Windows when Claude Code is installed there | `windows` | M | Same MCP contract as Linux |
| E22.04 | Installer through the existing Windows pipeline (ships TUI + web dashboard) | `windows` | M | Signed build |

### E23 — Per-bot server desktops and computer use

**Milestone:** M5 · **Plan directions:** 036, 004, 037, 040 · **Builds on:** core AgentDesktop, computer-use Type A engines (:8810+), graphical VMs in Chrome

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E23.01 | Long-lived per-bot nested Sway sessions keyed by bot ID with own seat, clipboard, downloads, window state and CDP browser | `cu` | L | Seven bots, seven displays |
| E23.02 | Idle suspend/resume, active-desktop cap, per-desktop CPU/RAM caps; budget in Settings → Bot desktops | `cu` | M | Cap holds; suspended desktop resumes with state |
| E23.03 | Stream desktops over the device WebSocket video path; low-rate thumbnails for panels | `daemon` | L | Latency within budget on laptop and phone |
| E23.04 | Watch, pause, take over and hand back from laptop/phone/web; the bot stops acting while you have control | `daemon` | M | Takeover blocks bot input |
| E23.05 | Temporary workers borrow the parent desktop with a lock or get an ephemeral desktop destroyed with them (policy Borrow/Throwaway) | `cu` | M | Second worker waits for the lock |
| E23.06 | Laptop isolated desktop and real screen (approval) as router targets; execution location always labelled | `outpost` | M | Real screen never without words + approval |
| E23.07 | Admin/inspection view of all desktops (simulation server view → web admin) | `web` | S | Read-only overview |

### E24 — MCP gateway and MCP Studio

**Milestone:** M5 · **Plan directions:** 017, 013, 014, 019, 024 · **Builds on:** core McpRegistry, PluginSandbox/Signer, OsvAdvisory

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E24.01 | One server registry for Cindro, Codex, laptop Claude Code, apps, VMs and devices; per-session identities; namespaces; on-demand loading | `core` | L | Each agent sees only granted tools |
| E24.02 | Provenance, version/hash pinning, schema hashes; quarantine on unexpected schema change; approval for privilege expansion | `core` | M | Changed schema quarantined |
| E24.03 | Sandbox stdio servers (network/file restrictions); redact logs; never run commands from tool descriptions | `core` | M | Escape tests fail |
| E24.04 | Remote transport: TLS, audience-bound tokens, per-client consent, no token passthrough, SSRF/egress controls, confused-deputy prevention; fail closed | `core` | M | Security tests |
| E24.05 | Generated configs/adapters for Codex and Claude Code; execution records carry policy revision and skill version | `outpost` | M | Same tools in both CLIs |
| E24.06 | MCP Studio UI: setup wizard, OAuth, install/update/test, schemas, access matrix, health/latency, audit, revoke, live permission preview | `desktop` | L | Matches prototype MCP settings |

### E25 — VM and device fleet

**Milestone:** M5 · **Plan directions:** 018, 009, 020, 022 · **Builds on:** proxmox-mcp/, outpost-mcp/ VM scout + profiles

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E25.01 | Inventory via least-privilege Proxmox API; inventory is not permission | `proxmox` | M | Read-only token |
| E25.02 | Explicit enrollment through the Outpost connector: labels, purpose, domain, tools, limits, approved directories | `outpost` | M | Unenrolled VMs get nothing |
| E25.03 | Agent access to fleet groups (CI, dev, school, business, lab, production); routing by affinity, health and headroom | `core` | M | Production requires its own grant |
| E25.04 | VM tools: scoped files/logs/metrics, service status, approved builds/tests, deploy only if granted; no auto-restart or resize beyond bounds | `proxmox` | M | Voidcraft restart asks |
| E25.05 | Job leases and reconciliation (no duplicate runs on disconnect); drain/maintenance states | `core` | M | Drain moves jobs safely |
| E25.06 | Respect R710 CI workload and memory pressure; quotas; service profiles and deduplicated health alerts | `proxmox` | S | CI headroom kept |
| E25.07 | Fleet views in Rack’s app and Settings | `web` | M | Drill-down per VM |

### E26 — Agent workspaces and two-way file sync

**Milestone:** M5 · **Plan directions:** 010, 019, 033 · **Builds on:** core GitOps; Syncthing per ADR

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E26.01 | Workspace registry: roots, owners, sharing, read/write, server path + per-device paths; native approval for new roots or wider access | `core` | M | Agent cannot grant itself folders |
| E26.02 | File broker: canonical paths, symlink/traversal blocking, OS sandbox mounts for CLI workers; workers get task subsets | `core` | M | Path escape rejected |
| E26.03 | Sync engine per ADR over the tailnet, managed via local API never exposed to agents; watcher + reconciliation | `pkg` | L | Near-real-time while online, catch-up after offline |
| E26.04 | Per-root status (synced/syncing/offline/conflict/error, pending, last update, history); conflicts keep both + review | `core` | M | No silent overwrite |
| E26.05 | Git: worktrees/branches, never sync .git internals, locks, DBs, build trees or caches; optional mirror mode | `core` | M | Concurrent agents on one repo use worktrees |
| E26.06 | Default excludes: secrets, .env, vault/CLI auth, browser profiles, sockets, databases, Cindro state; configurable ignores | `core` | S | Credential sync rejected |
| E26.07 | Deletes/renames with retention and bulk-delete confirmation; versioning; sync is not backup | `core` | S | Bulk delete asks |
| E26.08 | Phone virtual file browser (preview/download/upload) for authorized roots | `android` | M | No whole-phone replication |
| E26.09 | Large/partial files, Linux↔Windows case/symlink/permission tests | `pkg` | M | Test matrix green |

### E27 — Claude Code on the laptop, managed by a bot (claude-sessions)

**Milestone:** M6 · **Plan directions:** 014, 041, 040, 017, 028, 016 · **Builds on:** outpost-mcp/ Claude supervisor, Outpost agent

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E27.01 | Laptop claude-sessions MCP server (extends the Outpost Claude supervisor): device_status, start, list, status, send, events, logs, diff, approvals, respond_approval, interrupt, resume, stop, result, artifacts, skills_sync — only operations the spike verified | `outpost` | L | Contract tests against the real CLI |
| E27.02 | Process lifecycle: headless (no window), cwd allowlist, worktree per task, OS sandbox, user/agent attribution, provider ↔ Cindro session ID map, output redaction, no flag injection | `outpost` | L | Cwd escape and flag injection rejected |
| E27.03 | Capability negotiation (version, auth, quota); advertised only while a trusted laptop is online and “lend Claude Code” is on | `outpost` | M | Lend off → start refused |
| E27.04 | Server guard: no Claude Code install/launch/proxy on the server; no credential copy; moving a Claude-only task to Codex needs approval | `core` | S | Guard test in CI |
| E27.05 | Follow-ups queue durably when busy or offline; resume by exact session ID; delivered once | `core` | M | Reconnect delivers once |
| E27.06 | Concurrency cap and queue; the next waiting issue starts when a slot frees | `core` | S | Cap test |
| E27.07 | Assigned-issue watcher: issues assigned to the user in chosen repos (e.g. the family business repo) → session with context pack (lessons, skills, acceptance criteria) | `core` | M | New assigned issue appears in the bot panel |
| E27.08 | Panel “Claude Code on your laptop”: session cards with live CLI tail, assigned issues with Start; full-screen CLI with session tabs, send box and Stop — desktop, Android and web | `desktop` | L | Same stream on every device |
| E27.09 | CLI permission prompts become approvals (E10); results go through verification (E30); nothing merges without the user | `core` | M | Merge requires approval |
| E27.10 | Reconnect reconciliation: surviving processes, provider sessions, worktree state; disconnected/unknown vs interrupted/completed/failed | `outpost` | M | No duplicate session after reconnect |

### E28 — Engineering memory

**Milestone:** M6 · **Plan directions:** 012, 011, 014, 016 · **Builds on:** core MemoryStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E28.01 | Findings store: scopes (repo, subsystem, file/symbol, branch, env, ACL); symptom, fingerprints, repro, root cause, failed approaches, fix, tests, evidence, confidence, status, supersession | `core` | M | Schema + API |
| E28.02 | Capture tools record/search/update/link_evidence/supersede from tasks, Claude session events/hooks and CI; checkpoint before compaction/interrupt; debrief after tasks | `core` | M | Failed sessions still record evidence |
| E28.03 | Retrieval before coding: repo + commit, error fingerprints, symbols; compact context pack into Codex or Claude Code; revalidate after refactors | `core` | M | Fresh session on the other provider gets the lesson |
| E28.04 | Regression checklist and test recommendations; never mark verified from memory alone | `core` | S | Checklist on PR review |
| E28.05 | Secrets redaction; unauthorized repos never receive findings | `core` | S | Isolation test |
| E28.06 | Lessons UI in Forge’s app and the panel Library; pin/correct/archive; what was injected per session | `web` | M | Per-session “Relevant lessons” |

### E29 — Shared skills and Skill Studio

**Milestone:** M6 · **Plan directions:** 013, 017, 008 · **Builds on:** core SkillStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E29.01 | Canonical registry: IDs, scope, version/hash, SKILL.md, files, compatibility, permissions, audit | `core` | M | Index-first loading |
| E29.02 | Adapters for Claude Code (~/.claude/skills, project .claude/skills) and Codex where supported; flag non-portable fields | `outpost` | M | Round-trip keeps metadata |
| E29.03 | Laptop skill bridge: watch, import, dedupe, materialize, conflicts, tombstones, offline catch-up, no loops; respects Git-tracked project skills | `outpost` | L | Claude-made skill appears in Cindro and back |
| E29.04 | Reverse MCP for Claude Code: list/search/get/propose/update/test | `outpost` | M | Session-scoped |
| E29.05 | Untrusted scripts/hooks tested in a sandbox; skills never grant permissions | `core` | M | New capability needs approval |
| E29.06 | Skill Studio (phone/desktop/web): catalog, assignments, sync state, diff, history/rollback, enable/disable, tests, create/improve via chat | `desktop` | L | Matches prototype Skill Studio |
| E29.07 | Built-in dashboard-development skill: App Engine manifest/SDK, tokens, bot identity, drill-down, states, accessibility, tests; versioned and synced to Claude Code | `docs` | M | Used by E32 builds |

### E30 — Verification and recovery

**Milestone:** M6 · **Plan directions:** 016, 012, 020, 021 · **Builds on:** core KanbanStore/tasks

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E30.01 | Acceptance criteria required before execution; completion claims trigger verification | `core` | M | Claimed ≠ done |
| E30.02 | Verifier with domain adapters: development (tests, CI, diff, live Minecraft), UI (browser/responsive/a11y), scheduling, files (hash/sync), research, infrastructure, skills, communications | `core` | L | Each adapter has fixtures |
| E30.03 | Criterion states claimed/observed/verified/failed/blocked/n-a; missing evidence never passes; limits shown | `core` | S | UI shows per-criterion state |
| E30.04 | Recovery loop: failure record, lessons lookup, bounded retry/backoff, reassign, escalate; idempotency; no blind replay of irreversible actions | `core` | M | Repeated failure escalates |
| E30.05 | Verification UI: criteria, evidence, re-verify, accept as unverified (explicit, retained) | `desktop` | M | Matches prototype task rows |

### E31 — Objectives, dependencies and capacity

**Milestone:** M6 · **Plan directions:** 015, 020, 029, 032 · **Builds on:** core KanbanStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E31.01 | Objective model with owner, priority, deadline/time zone, constraints, criteria, evidence, revisions; dependency graph with hard/soft edges and cycle detection | `core` | M | Cycle rejected |
| E31.02 | Tasks/milestones with criteria and “needs you personally” | `core` | S | No AI substitution for personal work |
| E31.03 | Replanning on events; locked commitments kept; external changes proposed, not made | `core` | M | Deadline change recalculates |
| E31.04 | Capacity forecast from calendar + estimates with uncertainty; collisions, critical path, at-risk deadlines; no fake percentages | `core` | L | Progress from verified milestones only |
| E31.05 | Plans UI: objectives, graph, tasks, capacity, proposals to approve | `desktop` | M | Matches prototype Plans |
| E31.06 | Typed objective/task API shared by agents, apps and CLI sessions | `core` | S | Used by E32 SDK |

### E32 — App Engine: bots build their own apps

**Milestone:** M7 · **Plan directions:** 008, 013, 003, 040, 016 · **Builds on:** core UiManifest (keep for simple widgets), WidgetLeaseRegistry

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E32.01 | App lifecycle: plan from the bot’s job → generate code with a Codex worker on the server (Claude Code only via the laptop) → isolated build → type/lint/unit/browser tests at 390px and 1280px → dependency scan → manifest validation → preview → immutable publish → rollback | `core` | L | Failed test keeps last good version live |
| E32.02 | Manifest: app/owner IDs, version, routes, capability requests, exported summary widgets, backend needs; validated server-side, never grants | `core` | M | Manifest cannot widen scope |
| E32.03 | Hosting: static builds from the server in sandboxed webviews/isolated origins on desktop, Android and web; CSP; no Cindro cookies/storage | `web` | L | Sandbox escape tests |
| E32.04 | App SDK + data/action broker: queries, pagination, streaming, policy-checked actions, deep links, shared summaries, app-to-agent messages | `web` | L | Actions report real outcomes |
| E32.05 | Optional isolated Node backend per app (container, limits, no host sockets/credentials) | `core` | M | Only when needed |
| E32.06 | Change by conversation (“ask Forge to change this app”), layout proposals previewed, pinned/locked elements kept, versions + rollback + detach | `core` | M | Matches prototype version menu |
| E32.07 | First-run builds: each hired bot and the executive plan and build v1 live in the chat (shared with E21) | `core` | M | Every bot has its own app after setup |
| E32.08 | Where apps appear: Home gallery, panel “Its app”, Open big, bot page; Android home-screen summary widgets | `desktop` | M | One canonical owner per widget |
| E32.09 | Domain apps v1: Forge dev control room (PR → diff → CI logs → actions), Sage study desk, Brief trial prep, Cipher cyber range, Ledger books, Rack fleet, executive Today | `web` | L | Deep drill-down acceptance passes |
| E32.10 | Keep UiManifest widget DSL for inline chat widgets and simple cards | `core` | S | Hybrid retained |

### E33 — Phone capability provider

**Milestone:** M8 · **Plan directions:** 025, 009, 019 · **Builds on:** android/ phone permissions work, PhonePolicyStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E33.01 | Typed capability registry + phone-local executor that re-checks permission on the device | `android` | L | Server cannot bypass device policy |
| E33.02 | Server MCP adapter routes over the device WebSocket (no public listener on the phone) | `daemon` | M | Tools appear only when phone online |
| E33.03 | Tools: torch, battery, volume, timer, app open, location (off by default, approximate first), share/dial compose, notification post, files pick, screen-capture request, interaction request/stop | `android` | L | Each returns real outcomes |
| E33.04 | Unavailable/denied/locked return structured results; simple local actions work offline; server-dependent ones queue | `android` | S | No fabricated success |
| E33.05 | Phone Tools page: toggles, OS permission status, grants, active indicators, history, test buttons, stop | `android` | M | Matches prototype |

### E34 — Default assistant, voice and screen help

**Milestone:** M8 · **Plan directions:** 026, 025, 009, 004 · **Builds on:** core VoiceService/VoiceProvider, android/

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E34.01 | VoiceInteractionService + session; guided RoleManager selection; side-key invocation where supported; Quick Settings tile, notification action, shortcut fallbacks | `android` | L | Works on the user’s phone per spike |
| E34.02 | Assistant sheet: live face, streaming captions, push-to-talk, waveform, typed fallback, stop, approvals, link to app; router places work (no device picker) | `android` | M | Matches prototype sheet |
| E34.03 | Voice pipeline: pluggable STT/TTS, VAD, barge-in, cancellation, latency budgets, visible mic state | `core` | L | Interrupt within budget |
| E34.04 | Lock-screen limits; voice never approves; sensitive work needs unlock/fingerprint | `android` | S | Locked request refused |
| E34.05 | Screen context: assist data and MediaProjection with consent, indicators, secure-content exclusions | `android` | M | Cancel means no capture |
| E34.06 | Optional private AccessibilityService with scope, visible state and stop; Play variant excludes autonomous accessibility | `android` | M | Two build flavours |
| E34.07 | Desktop voice: global shortcut, overlay, computer-use without hijacking real input | `desktop` | M | Meta/Win+Space |
| E34.08 | Optional wake phrase only where supported and opted in | `android` | S | Off by default |

### E35 — Universal capture

**Milestone:** M8 · **Plan directions:** 027, 003, 030 · **Builds on:** extension/, android share target

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E35.01 | Inputs: Android share sheet, desktop drop, explicit screenshot, browser extension, web upload, voice note, text | `android` | M | All create inbox items |
| E35.02 | Pipeline: validate → extract (text/vision/transcription) → classify/dedupe → facts/tasks/dates → route → reconcile → propose/execute authorized → evidence | `core` | L | Mock-trial photo routed to Brief |
| E35.03 | Isolated parsing, type/malware checks, quotas, encryption; embedded instructions are data | `core` | M | Injection test |
| E35.04 | Inbox UI: states, previews, destination bot, editable extracted fields, approve, retry, archive; offline queue and resumable upload | `android` | M | Works on all surfaces |

### E36 — Global search

**Milestone:** M9 · **Plan directions:** 030, 011, 012, 013, 032 · **Builds on:** core MemoryStore FTS5

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E36.01 | Common resource identity and index with permission labels (FTS5 + embeddings per ADR) | `core` | L | One index, many sources |
| E36.02 | Permission checks before ranking and again before open/summarize; no leaking counts, titles, snippets or embeddings | `core` | M | Cross-domain leak test |
| E36.03 | Federated connector search, incremental indexing, invalidation on revoke/delete | `core` | M | Revoked grant hides results |
| E36.04 | Search UI: palette, grouped results, filters, snippets, deep links, coverage and last-indexed time | `desktop` | M | Matches prototype palette |
| E36.05 | Semantic answers cite evidence and separate fact from inference | `core` | S | Citations required |

### E37 — Living knowledge graph

**Milestone:** M9 · **Plan directions:** 032, 011, 015, 030 · **Builds on:** SQLite node/edge tables

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E37.01 | Node/edge tables: identities, sources, domains, validity, confidence, verification, access labels | `core` | M | Schema + API |
| E37.02 | Incremental build from confirmed info, connectors, tasks, engineering memory and capture; careful dedupe; corrections and deletions propagate | `core` | M | Removing a source removes derived links |
| E37.03 | Graph-aware retrieval and impact detection (R710 → CI VM → pipeline → deadline) without cross-domain leaks | `core` | M | Restricted edges never returned |
| E37.04 | Optional graph explorer: search, filters, evidence, edit/merge/delete | `web` | M | Linked from Rack/Settings |

### E38 — Apprenticeship and shadow mode

**Milestone:** M9 · **Plan directions:** 031, 019, 024 · **Builds on:** core policy engine

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E38.01 | Agent stages Observe / Recommend / Supervised / Scoped autonomy; only the user promotes or downgrades | `core` | M | No self-promotion |
| E38.02 | Record proposals, decisions and outcomes → suggested rules/skills (approval required) | `core` | M | Suggestions only |
| E38.03 | Shadow replay for classifiers and workflows: sanitized history + synthetic + adversarial; false allow/block, escalation, latency, cost; promote and roll back explicitly | `core` | L | Report shows disagreements |
| E38.04 | Simulated actions can never reach live executors | `core` | S | Test with a generated app trying |
| E38.05 | Apprenticeship UI: stage, scope, feedback, evaluation report, promote/revoke | `desktop` | M | Matches prototype Cipher app |

### E39 — Event bus and automation studio

**Milestone:** M9 · **Plan directions:** 021, 002, 016, 024 · **Builds on:** E15 ingestion, core Scheduler, HookStore

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E39.01 | Unified event bus: checkpoint, replay, filters, rate limits, correlation | `core` | M | Replay is idempotent |
| E39.02 | Rules → deterministic actions, agent investigation or notifications; data never grants permissions; no arbitrary shell | `core` | M | Policy checked per action |
| E39.03 | Studio: build by conversation or visual editor; test on recorded/synthetic events; preview side effects; versioned publish; pause/rollback; run history | `desktop` | L | Matches prototype Automations |
| E39.04 | Storm and recursion protection: cooldown, aggregation, bounded budgets, escalation | `core` | S | Storm test |

### E40 — Memory consolidation (“dreaming”)

**Milestone:** M9 · **Plan directions:** 011, 028 · **Builds on:** E16 memory

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E40.01 | Event-driven fact extraction after useful turns/tasks; low-priority scheduled consolidation within budget: merge duplicates, flag contradictions, compact old episodes, keep evidence; never rewrite preferences or permissions | `core` | M | Budgeted; defers under pressure |
| E40.02 | Quality metrics: retrieval relevance, corrections, stale detection, token/latency budgets | `core` | S | Dashboard in Memory settings |

### E41 — Disaster recovery and safe upgrades

**Milestone:** M10 · **Plan directions:** 033, 022, 009, 010 · **Builds on:** core Updater, packaging

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E41.01 | Restore tests in an isolated environment with connectors, outbound actions and schedules disabled; measured RPO/RTO | `pkg` | M | Numbers recorded |
| E41.02 | Safe upgrade pipeline: provenance, preflight, backup, staged migrations, smoke test, atomic activation, rollback path, maintenance windows, approval for high-impact upgrades | `pkg` | L | Failed upgrade rolls back |
| E41.03 | Migration/failover: restore identities and checkpoints, re-pair devices, rotate credentials, reconcile workers, no split-brain or duplicate actions | `core` | M | Clean-host restore test |
| E41.04 | Disk pressure and crash-loop handling | `pkg` | S | Degrades gracefully |
| E41.05 | Recovery UI: last backup, restore-test status, storage, release, health, incidents, protected manual backup/restore | `desktop` | M | Matches prototype Backups |
| E41.06 | Agents can never rewrite their own enforcement layer or deploy unreviewed privilege changes | `core` | S | Guard test |
| E41.07 | Guided export/import and recovery documentation | `docs` | S | No provider lock-in |

### E42 — End-to-end acceptance, hardening and release

**Milestone:** M10 · **Plan directions:** 038, 016, 022, 033 · **Builds on:** scripts/ smoke tests, CI runners

**Issues**

| # | Issue | Area | Size | Done when |
|---|---|---|---|---|
| E42.01 | Run the eight end-to-end scenarios on real hardware (R710 VM, Victus laptop, user’s phone) | `scripts` | L | All eight pass with evidence |
| E42.02 | Security review and penetration tests: gateway, policy, approvals, vault, app sandbox, claude-sessions | `core` | L | Findings fixed or accepted |
| E42.03 | Performance budgets: startup/boot, face animation, desktop streaming, approval latency | `desktop` | M | Budgets met on the Victus and phone |
| E42.04 | User guide, setup guide (server/Windows/Linux/phone), recovery docs | `docs` | M | Published |
| E42.05 | Release through dev → qa → main with CI and auto-release; Windows edition separately | `ci` | M | Release cut |

## Coverage: every plan direction → epics

| Direction | Epics |
|---|---|
| 001 | E01, E18, E19, E20 |
| 002 | E05, E13, E15, E17, E39 |
| 003 | E00, E18, E21, E32, E35 |
| 004 | E04, E12, E22, E23, E34 |
| 005 | E00, E12 |
| 006 | E06, E13 |
| 007 | E13, E15 |
| 008 | E00, E18, E21, E29, E32 |
| 009 | E00, E03, E04, E05, E06, E25, E33, E34, E41 |
| 010 | E00, E26, E41 |
| 011 | E00, E16, E28, E36, E37, E40 |
| 012 | E00, E16, E28, E30, E36 |
| 013 | E00, E24, E29, E32, E36 |
| 014 | E00, E14, E22, E24, E27, E28 |
| 015 | E17, E31, E37 |
| 016 | E02, E27, E28, E30, E32, E39, E42 |
| 017 | E24, E27, E29 |
| 018 | E03, E25 |
| 019 | E08, E09, E10, E24, E26, E33, E38 |
| 020 | E06, E25, E30, E31 |
| 021 | E15, E30, E39 |
| 022 | E07, E08, E11, E25, E41, E42 |
| 023 | E00, E09, E14 |
| 024 | E00, E08, E09, E24, E38, E39 |
| 025 | E04, E10, E19, E33, E34 |
| 026 | E00, E10, E21, E34 |
| 027 | E00, E35 |
| 028 | E00, E14, E27, E40 |
| 029 | E00, E15, E17, E31 |
| 030 | E00, E16, E35, E36, E37 |
| 031 | E00, E09, E38 |
| 032 | E00, E31, E36, E37 |
| 033 | E00, E03, E07, E11, E26, E41, E42 |
| 034 | E01, E18, E19, E20 |
| 035 | E01, E18, E19, E20 |
| 036 | E00, E12, E23 |
| 037 | E00, E03, E04, E06, E21, E22, E23 |
| 038 | E02, E42 |
| 039 | E10, E18, E19, E21 |
| 040 | E04, E18, E19, E20, E22, E23, E27, E32 |
| 041 | E00, E22, E27 |

## Global rules → where they are enforced

| Rule | Epics |
|---|---|
| 1 One authoritative system (server owns state; laptop not required for routine work) | E04, E05, E06, E23 |
| 2 Claude Code only on the paired laptop; no server fallback | E03, E14, E27 |
| 3 Intent and permissions; independent judge cannot grant authority; fail closed | E08, E09, E10 |
| 4 No bypass path at any execution boundary; credentials stay in brokers | E08, E12, E24, E33 |
| 5 Live apps, not decorative dashboards | E32, E29 |
| 6 Low-clutter and transparent by choice | E01, E18, E19, E20 |
| 7 Proactive but bounded; verification needs real evidence | E15, E30, E14, E39 |
| 8 Learn without silently changing rules | E16, E28, E29, E40 |
| 9 Data and device availability shown honestly; sync catches up | E26, E04, E36 |
| 10 Mechanisms not fixed until decided | E00 |

## End-to-end scenarios → milestone and epics

| Scenario | Milestone | Epics |
|---|---|---|
| First run | M4 | E03, E04, E21, E32, E15 |
| Busy April morning | M3 | E15, E13, E17, E31 |
| Deep development app | M7 | E32, E27, E08 |
| Remote coding | M6 | E27, E28, E29, E30, E06 |
| Automatic file sync | M5 | E26, E08 |
| Intent/security stress | M2 | E08, E09, E10, E38, E25 |
| Android assistant | M8 | E34, E33, E10 |
| Recovery and learning | M10 | E41, E07, E14, E16 |

## Open design questions

Every “Remaining design question” in CINDRO_PLAN.md is an M0 spike in E00 and ends in an ADR under `docs/redesign/adr/` before the dependent epic starts.
