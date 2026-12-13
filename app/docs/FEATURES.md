# Cindro app: feature parity checklist

This is the authoritative feature list for the new React + Tauri 2 app (`app/`). It covers Windows, Linux (desktop) and Android only. There is no web dashboard, no TUI/CLI and nothing for Apple.

**This checklist is the removal gate.** The QML desktop UI (`desktop/qml`, `windows/shell` UI) and the Android Compose UI may only be deleted (PLAN.md milestone M7) when every box below is ticked. Each box is ticked only when its unit (PLAN.md) has merged with all of the following:

1. Its unit and component tests were written first and are green.
2. Its fake-daemon Playwright scenario is green.
3. Its live check against a real `jarvisd` is green: a contract test, a live e2e run, or the smoke script named in the unit.
4. On Android-only or native items, the instrumented test or the manual live check recorded in the PR is green.
5. The unit's review gate has passed.

The list was built from features only: the daemon protocol (Contract A control socket, Contract C device socket), docs, non-UI native code and the product plan. No QML, desktop QML JS or Android Compose screen code was used.

## Legend

- **Platforms:** `W` Windows, `L` Linux, `A` Android.
- **Units:** the PLAN.md work units that deliver the item, for example `S04`.
- **Surface:** where the item lives in the new app (DESIGN.md §1 vocabulary).
- **RPC / Events:** Contract A/C methods, with `event:` for unsolicited events and `ev:` for `session.event` kinds.
- **Native:** what the platform shell must provide (Tauri Rust command, or Kotlin plugin on Android).
- **Core gap:** a method that the docs name but that has **no handler in `daemon/src` today** (checked with grep on 2026-12-13). The app must not invent it. The unit ships the honest fallback named in the item, and a Core PR is required before the box can be ticked.
- An item that repeats an earlier one (for example chat sessions in areas A, C and N) points to it and lists only the extra requirement. The box is still separate, because each area is verified on its own platform.

Areas: **A** Contract A control socket · **C** Contract C device socket and Android native · **N** desktop native · **P** product requirements · **M** features the other areas missed.

Totals: A 31 · C 35 · N 51 · P 48 · M 13 = **178 items**.

---

## Cross-cutting protocol requirements (gate every unit)

- [ ] **X1 Frames.** Request `{v:1,id,method,params}`, response `{v:1,id,ok,result|error{code,message}}`, event `{v:1,event,data}`. Malformed or non-v1 frames get a `bad_request` with id 0. Units: F04.
- [ ] **X2 Correlate by id, never by order.** Deferred replies (outpost and proxmox families) can take up to about 300 s. Use per-method timeouts. Units: F04.
- [ ] **X3 Error codes mapped to plain words and a fix:** `forbidden`, `bad_request`, `unknown_method`, `not_found`, `unavailable` (also used while Core shuts down), `no_session`, `stale`, `in_progress`, `proof_required`, `bad_proof`, `bad_pin`, `locked_out`, `independent_authorization_required`, `channel_not_allowed`, `emergency_stop`. Units: F04, F10.
- [ ] **X4 Idempotency.** Any request may carry `params.request_id` (128 chars or less). The app handles `idempotent_replay:true` and `in_progress`. Exempt from caching: `desktop.watch/unwatch`, `mirror.*`, `workspace.conflicts/conflict.inspect/resolve_conflict`, `connector.query`, `workspace.mobile.*`. Units: F04, F06.
- [ ] **X5 Host security proof.** Authority mutations may return `{needs_approval:true,pending_approval:true,applied:false,state:"awaiting_authorization",approval_id,card}`. The UI shows the three-state "Waiting for your fingerprint" toggle and lands it on `event:security.configuration_applied`. `independent_authorization_required` shows an in-place "Set a recovery PIN" fix. Affected: `settings.set` security keys, `session.create` with a coder cwd or proxmox target, mcp/plugin enable, grants, loosening the policy mode, widening `devices.lend`, `profile.set/remove`, `recovery_pin.set`, `mcp.provider.pair_start`. Units: F08, S12, P06.
- [ ] **X6 Session events** go only to admin sockets. `session.subscribe{session_ids,mode,since_seq}` replays before its response, then sends `event:session.replayed{session_id,last_seq}`. A socket that never subscribes gets every session's events (legacy); the app always subscribes. Units: F06.
- [ ] **X7 Binary frames:** `[u32 BE header len][JSON header][JPEG]`, header 4096 bytes or less, image 2 MiB or less. `t` is `desktop.frame` or `mirror.frame`. Units: F12.
- [ ] **X8 Host-only methods are hidden** (not disabled) on remote client devices: `hooks.*`, `update.apply`, `extension.pair_start`, `file.push`, `file.get`, `emergency.resume`, `schedule.webhook_token`, `auth.approve`, `auth.deny`. A phone also gets `channel_not_allowed` for `outpost.*`, `proxmox.*`, `proxmoxop.*`, `diff.*`, `schedule.webhook_token` and `hooks.*`. One "About this device" note explains it. Units: S12, F08.
- [ ] **X9 No sample data, ever.** When Core is unreachable, every page says "cindro-core isn't reachable" with an action. Units: F09, F10.
- [ ] **X10 Plain-words glossary** (DESIGN.md §9) is enforced by the copy lint. Units: F10.

---

## A · Contract A control socket (jarvisd ControlServer)

- [ ] **A.connection-status: connect, health, status** · W L A · Units F04 F06 F11 S01 · Surface SH.Title pill, SET › Usage & updates › About
  - Connects to Core, shows online/offline and version, has a status strip (brain, MCP counts, version) and resumes without losing events.
  - RPC: `ping`, `status.get`, `events.since{gseq,limit}`, `ui.manifest.get`, `tui.layout.list/add/edit/remove/reorder` · Events: `ui.manifest.changed`, `tui.layout.changed`.
  - Native: Linux/Windows read `$HOME/.config/jarvis/admin/admin_token` and `config.toml [ports] control` (never `%APPDATA%`). Android and remote clients use an ed25519 key in secure storage plus the Contract C handshake.
- [ ] **A.chat-sessions: chat with a bot** · W L A · Units S04 S05 F06 · Surface C Chat, B Bots, SH.Lens
  - Start a chat (brain/model/profile/folder), send text and images, stream replies, thinking, tool calls and results, diffs and usage. Cancel, wake, delete, search, page history, set goals, switch brain, open attachments.
  - RPC: `session.create`, `session.send`, `session.wake`, `session.cancel`, `session.delete`, `session.list`, `session.history`, `session.search`, `session.diagnostics`, `session.set_goals`, `session.subscribe`, `session.switch_brain`, `history.expand`, `context.budget`, `attachment.get` · Events: `session.event`, `session.replayed`, `session.opened`, `context.meter`, `context.compacted` · ev kinds: `thread_started`, `turn_started`, `thinking`, `message{role,text,via?,suggested_replies?,aside?}`, `message_delta`, `tool_call`, `tool_result`, `approval`, `chat_card`, `widget_state`, `attachment`, `diff`, `usage`, `final{cancelled?}`, `error`, `driving.state`.
  - Native: image picker and clipboard paste; a notification when a reply lands while the app is in the background.
- [ ] **A.plan-mode: plan mode** · W L A · Units S05 L04 · Surface composer mode pill, `<PlanCard>`
  - Put a chat into plan-only mode, see that it is restricted, and Approve & build or Request changes.
  - RPC: `plan.enter`, `plan.exit`, `plan.status`, `plan.approve`, `approval.respond`.
- [ ] **A.approvals-actions: approvals, questions, action history** · W L A · Units S06 S08 P07 A02 · Surface `<ApprovalCard>`, `<ApprovalSheet>`, I › Needs you, C.Panel › Action history
  - See approval cards (risk, question, options, once/task/standing). Allow or deny with a note. Confirm security asks with a phone fingerprint or recovery PIN. Answer questions, review the action timeline, cancel actions.
  - RPC: `approval.respond{session_id,approval_id,decision,scope,note?,proof?,recovery_pin?}`, `approval.pending`, `approval.request`, `approval.status`, `approval.cancel`, `approval.list`, `auth.pin`, `recovery_pin.status`, `recovery_pin.set`, `question.list`, `question.answer`, `action.list`, `action.get`, `action.cancel` · Events: `approval.requested`, `approval.resolved`, `question.asked`, `question.resolved`, `action.updated`, `security.configuration_applied`.
  - Native: Android BiometricPrompt plus the device approval key (`device.approval_key.*`); desktop PIN entry; system notifications for new approvals.
  - Desktop allow of a security-class approval returns `forwarded_to_phone`, or `proof_required` / `bad_proof`. The deny note (up to 8000 characters) is "Request changes".
- [ ] **A.policy-autonomy: approval mode, rules, Standing OKs, profiles** · W L A · Units P06 · Surface SET › Permissions
  - Global and per-bot mode (Auto-review / Run everything / Ask / Read-only), allow/ask/deny rules, Standing OKs per bot, permission profiles, dry-run and explain, policy revision and decision log, legacy trust rules.
  - RPC: `policy.mode.get/set`, `policy.profile.set/remove`, `policy.rules.list/add/remove`, `grants.list/add/revoke/set_agent`, `policy.decide`, `policy.explain`, `policy.dry_run`, `policy.rev`, `policy.consume`, `policy.decisions`, `policy.list/add/update/remove/set_default/test` · Events: `policy.changed`.
- [ ] **A.security-reviewer: Safety reviewer and House rules** · W L A · Units P06 · Surface SET › Permissions › Safety reviewer, House rules
  - Pick and test the reviewer model or profile, run and record evaluations, promote or demote, see status and verdicts. Edit the House rules (preview, propose, set, remove, roll back). Inspect active intents (Detailed only).
  - RPC: `judge.status`, `judge.profile.get/set/test`, `judge.check`, `judge.result`, `judge.eval.run`, `judge.eval.record`, `judge.case`, `judge.promote`, `judge.demote`, `constitution.list/preview/propose/set/remove/rollback`, `intent.get`, `intent.active`.
- [ ] **A.security-center: security overview, Off switches, Restore points, Activity record, STOP** · W L A · Units P06 L07 · Surface SET › Permissions › Overview, SH.Title STOP
  - Overview, diagnostics and activity. Allow or block domains. Set or clear Off switches per bot or device. Take and restore Restore points. List incidents. Browse, verify and export the Activity record. STOP, and resume (resume needs the phone).
  - RPC: `security.overview`, `security.diagnostics`, `security.activity`, `domains.list/set/clear`, `killswitch.list/set/clear`, `snapshot.take/list/restore`, `incidents.list`, `audit.ingest`, `audit.list`, `audit.verify`, `audit.export`, `emergency.stop`, `estop.trigger`, `emergency.status`, `emergency.resume` (host-only, phone).
  - Native: Android biometric for resume; desktop save-file dialog for the export.
- [ ] **A.bots-team: bots, hire, identity, inbox, holds** · W L A · Units S03 S08 P02 S09 · Surface B, C.Panel, SET › Bots, I › Messages
  - List bots, open the panel, hire from a proposal, set identity, voice and workspace, archive or restore, set the stage, choose talker or classic. Teammate links, inbox threads, resource holds, hide suggestions. Legacy agents: list, create, dispatch, result.
  - RPC: `bots.list`, `bots.get`, `bots.panel`, `bots.voice.set`, `bots.identity.set`, `bots.propose`, `bots.hire`, `bots.archive`, `bots.restore`, `bots.stage.set`, `bots.standing`, `bots.suggestion.hide`, `bots.architecture.get/set`, `team.links.set/list`, `inbox.send/list/ack/threads/thread`, `ledger.hold/list/release`, `agents.list/get/create/remove/dispatch/running/result` · Events: `bots.changed`, `inbox.message`, `inbox.delivered`, `inbox.delivery.held`.
- [ ] **A.jobs-workers: tasks (jobs) and the Queue** · W L A · Units S07 P02 · Surface SH.Rail, `<JobCard>`, ST.Code, C.Panel › Tasks
  - Live job cards (status line, timer, tail), full step log, cancel, Allow/Deny prompt, message a running CLI. Queue board: create, route, hold, resume, retry, reassign, cancel, priority, dependencies, checkpoints, events, audit. Fleet routing.
  - RPC: `jobs.list/get/cancel/respond/message`, `task.create/list/route/get/events/audit/deps/checkpoint/hold/resume/retry/reassign/cancel`, `queue.add/list/get/cancel/remove/set_priority`, `fleet.route` · Events: `job.changed`.
- [ ] **A.coding-agents: Claude Code / Codex / Cursor on laptops** · W L A · Units P04 N07 S07 · Surface SET › Connections › Devices › laptop › Coding agents
  - See installed and signed-in CLIs per laptop and their sessions. Install from Settings with progress. Coding jobs appear as job cards.
  - RPC: `coding.agents`, `jobs.respond`, `jobs.message`, `jobs.cancel` · Events: `coding.changed`, `coding.install`, `job.changed`.
  - Native: the local install goes through Core (desktop provider). Android is read-only.
- [ ] **A.notes: shared notes** · W L A · Units S08 · Surface C.Panel › Library › Notes
  - RPC: `notes.list`, `notes.put`, `notes.remove` · Events: `notes.changed`.
- [ ] **A.memory: memory** · W L A · Units P08 S08 · Surface C.Panel › Library › Memory, SET › Bots › Memory
  - Browse and search; add, edit, supersede, delete; revisions; pin and share; life profile; timeline and compactions; session context and project instructions; settings; export; per-bot memory; legacy graph.
  - RPC: `memory.list/search/add/edit/remove/get/supersede/revisions/pin/share/timeline/usage/compactions/expand/capture/session_context/project_instructions/life/life.set/settings.get/settings.set/export/bots/entities.list/entity.get/link/graph` · Events: `memory.changed`.
  - Native: desktop save dialog for the export.
- [ ] **A.skills-commands-review: skills, custom commands, proposed-write review** · W L A · Units P08 S05 S09 · Surface SET › Bots › Skills, `/` menu, I › Updates › Reviews
  - RPC: `skills.list/get/create/invoke/remove/today/pin/list_archived/unarchive`, `command.list/create/remove/invoke`, `review.list/approve/reject`.
- [ ] **A.mcp-plugins: Tool connections, Add-ons, gateway** · W L A · Units P03 · Surface SET › Connections › Tools & add-ons
  - Add, remove, enable and test Tool connections; toggle CLI-native ones; Add-on catalog, install, enable, remove; approve pinned tool definitions; gateway status and tokens; tool studio (Detailed). Legacy OAuth connectors under More.
  - RPC: `mcp.list/add/remove/set_enabled/test`, `mcp.cli_list`, `mcp.cli_set_enabled`, `plugins.catalog/install/set_enabled/remove`, `mcp.gateway.status`, `mcp.gateway.token`, `mcp.pins.list/approve`, `mcp.studio.devices/matrix/native`, `connectors.list/add/set_client/oauth_start/oauth_status/remove`.
  - Native: open the system browser for OAuth.
- [ ] **A.connectors: Accounts (Google, GitHub, Canvas) and per-bot access** · W L A · Units S11 P03 N06 · Surface `<ConnectorCard>`, SET › Connections › Accounts
  - RPC: `connector.list/scopes/grant/ungrant/revoke`, `connector.google.oauth.begin/finish`, `connector.google.watch.status/stop`, `connector.github.app.manifest`, `connector.github.app.set`, `connector.github.token.set`, `connector.canvas.set`, `connector.poll`, `connector.query`, `connector.action`, `connector.calendar.suggest`.
  - Native: system browser plus redirect capture (a desktop loopback listener; an Android app link or custom scheme).
- [ ] **A.schedules-checkins: Routines** · W L A · Units P02 S07 · Surface SET › Bots › Routines, SH.Rail › Coming up
  - RPC: `schedule.create/list/set_enabled/update/remove/run_now`, `schedule.webhook_token` (host-only), `checkin.create/list/update/remove`.
- [ ] **A.proactive: briefings, notifications, chief of staff** · W L A · Units S02 S09 P02 · Surface H briefing card, I › Updates, SET › Bots › Chief of staff
  - RPC: `briefing.run_now/list/get`, `notify.list/ack/send`, `notify.rules.get/set`, `proactive.get/set`, `proactive.items.list/get/act`, `proactive.loops.list/add/close`, `proactive.rules.list/set/remove`, `proactive.orders.list/put/approve/pause/resume/remove/run_now`, `proactive.usage`, `proactive.checkin_now`, `events.list`, `events.ingest`, `command.center` · Events: `notify.event`, `proactive.changed`.
  - Native: OS notifications (desktop toast; Android push).
- [ ] **A.modes: modes** · W L A · Units S01(TitleBar) P01 · Surface `<ModeChip>`, SET › You › Modes
  - RPC: `mode.list`, `mode.get_active`, `mode.define`, `mode.set_override`, `mode.clear_override`, `mode.rules.set/remove`, `mode.signal` · Events: `mode.changed`.
  - Native: optional Android OS signals (driving, Do Not Disturb) sent to `mode.signal`.
- [ ] **A.settings-prefs: settings, look, home summary, hooks** · W L A · Units S12 P01 P07 S02 · Surface SET, H
  - RPC: `settings.get/set`, `ui.prefs.get/set`, `home.summary`, `devices.status`, `hooks.list/add/remove/test` (host-only) · Events: `ui.prefs.changed`.
  - Native: secure input for keys and PIN.
- [ ] **A.models-signin: Brains, sign-in, usage, capacity** · W L A · Units S11 P02 P07 · Surface `<BrainPickerCard>`, `<DeviceCodeCard>`, SET › Bots › Brains, SET › Vault › Sign-ins, SET › Usage & updates
  - RPC: `model.list`, `models.overview`, `models.capabilities`, `profile.list/get/set/remove/test/propose`, `auth.chatgpt.status/login/cancel/logout/limits`, `auth.claude.status/login/code/cancel`, `auth.health`, `usage.by_agent`, `usage.by_task`, `capacity.get/set`, `capacity.reservations.get/set`, `admission.queue` · Events: `models.changed`, `profile.changed`, `profile.test.result`, `auth.chatgpt.login`, `auth.claude.login`, `auth.health`, `usage.chatgpt.limits`.
  - Native: open the browser; copy the device code to the clipboard.
- [ ] **A.onboarding: first-run onboarding** · W L A · Units S11 · Surface C (Stage mode), `<SetupCard>`
  - RPC: `onboarding.get/start/answer/select_model/objective/retry/suspend/reset/finish/card` · Events: `onboarding.changed`.
- [ ] **A.devices-pairing-lending: devices, pairing, What bots may use here, Sharing** · W L A · Units P04 · Surface SET › Connections › Devices, H Devices card
  - RPC: `devices.pair_start`, `devices.list`, `devices.revoke`, `devices.overview`, `devices.status`, `devices.lend.get/set`, `extension.pair_start`, `mcp.provider.self.status/configure/reset`, `mcp.provider.approve`, `mcp.provider.local_owner`, `mcp.provider.default_target(s)`, `mcp.provider.pair_start`, `mcp.provider.rotate_start`, `mcp.provider.group` · Events: `devices.changed`.
  - Native: QR rendering (the SVG comes from Core); Android QR scanner; an ed25519 key; for Sharing, native shell, screen and file access.
- [ ] **A.agent-desktops-takeover: bot computers: watch, drive, take over** · W L A · Units L01 N08 · Surface ST.Computer, OV `<DrivingOverlay>`
  - RPC: `desktop.list`, `desktop.budget.get/set`, `agent_desktop.info`, `desktop.watch`, `desktop.unwatch`, `desktop.browser`, `desktop.input`, `desktop.apps`, `desktop.takeover.begin/end/status`, `take_over.request`, `take_over.cancel`, `widget.viewing` · Events: `desktop.changed` · ev: `driving.state`.
  - Native: binary JPEG decode to a canvas; pointer and keyboard capture.
- [ ] **A.desktop-lock: desktop lock and unlock with phone** · W L A · Units L07 A08 · Surface OV `<LockGate>`
  - RPC: `auth.request`, `auth.status`, `auth.deny`, `auth.verify_pin`, `auth.approve` (phone only) · Events: `auth.event`.
- [ ] **A.files-workspaces: files, workspaces, diffs** · W L A · Units S08 P05 S04 A07 · Surface C.Panel › Library › Files, diff cards, SET › Connections › Folders
  - RPC: `workspace.list`, `workspace.files.list`, `workspace.read`, `workspace.write`, `workspace.rename`, `workspace.remove`, `workspace.remove_many`, `workspace.folder.get/set`, `workspace.request_root`, `workspace.grant.request`, `workspace.map_device`, `workspace.sync_peer`, `workspace.sync_status`, `workspace.manifest`, `workspace.retention.list`, `workspace.conflicts`, `workspace.conflict.inspect`, `workspace.resolve_conflict`, `workspace.mobile.roots/entries/read/upload`, `session.workspace.get/set`, `file.push` and `file.get` (host-only), `attachment.get`, `diff.stage/revert/commit/open_pr` · Events: `workspace.changed`, `workspace.roots.changed`, `workspace.folders.changed`, `workspace.conflict.detected`.
  - Native: file and folder pickers (Tauri dialog; Android SAF). Remote clients send base64 instead of host paths.
- [ ] **A.voice: voice** · W L A · Units L05 N05 A04 · Surface V, composer mic, SET › You › Voice
  - RPC: `voice.stt`, `voice.tts`, `voice.config`, `voice.list_voices`, `voice.create_clone`, `voice.delete_clone`, `voice.set_default`, `voice.rename_clone`, `voice.preview_clone`, `bots.voice.set`.
  - Native: mic capture, playback, recording clone samples.
- [ ] **A.phone-calls: phone number, calls, SMS bridge** · W L A · Units L06 P09 · Surface K, I › Messages & calls, SET › Connections › Phone calls
  - RPC: `phone.setup`, `phone.config`, `phone.http`, `phone.mcp`, `phone.native.status`, `phone.calls.list`, `phone.call.place`, `phone.call.end`, `phone.calls.settings`, `phone.policy.list/set/reset/test`, `phone.twilio_verify_start/status`, `phone.twilio_caller_ids_list`, `phone.event.subscribe` · Events: `phone.event`, `phone.call.changed`, `phone.calls.settings.changed`.
  - Native: on Android the SIM/SMS bridge needs telephony permissions.
- [ ] **A.widgets-canvas: Live cards and canvas** · W L A · Units L03 · Surface C live cards, ST.Canvas, pop-out
  - RPC: `widget.subscribe{on}`, `widget.viewing{scope,kind,active}` (15 s heartbeat) · Events: `widget.render`, `widget.remove`, `widget.clear` · ev: `chat_card`, `widget_state`.
  - Native: desktop pop-out windows.
- [ ] **A.vault-browser-profiles: Vault and bot browser profiles** · W L A · Units P07 S11 · Surface SET › Vault, `<SecureFieldCard>`
  - RPC: `vault.list/add/update/remove/login`, `vault.recovery.export/restore`, `vault.vaultwarden.configure/sync`, `browser.profile.list/create/share/remove/acquire/release`.
- [ ] **A.updates: updates** · W L · Units P07 N09 · Surface SET › Usage & updates › Updates
  - RPC: `update.check`, `update.apply` (host-only). The app shell has its own updater.
- [ ] **A.remote-machines: Remote machines (Outpost) and Proxmox** · W L A · Units P05 · Surface SET › Connections › Remote machines
  - RPC: `outpost.list/pair_start/pair_status/exec/screenshot/revoke/install_workload/install_dashboard`, `proxmox.status/inventory/report/restart_vm/set_blocklist/send_directive/scout/scout_status/vm_profile/questions/answer/ask_agent/agent_reply/pinged_list/pinged_add/pinged_remove`, `proxmoxop.policy_get/policy_set/pending_list/layout_get/layout_set/tasks_list/tasks_create/tasks_update/tool` · Events: `proxmoxop.approval`, `proxmoxop.layout`.
  - Responses may be deferred up to about 300 s. On a phone these methods return `channel_not_allowed`, so the section is hidden there with an explanation.

## C · Contract C device socket and Android native

- [ ] **C.qr-pairing: pair a phone by QR or code** · A W L · Units A01 F05 P04 · Surface AN `<PairScanner>`, SET › Connections › Devices › Add phone
  - QR `jarvis://pair?host=<tailnet-ip>:8796&code=<6>&fp=<fp>`, valid 5 minutes and once. The phone sends `hello{hello,device_pubkey,name,pair_code,kind,platform,machine_id}` and gets `{ok,paired,device_id,fp,server_pk,capabilities}`, then pins fp. The role comes from the code.
  - Native: CameraX QR with a manual fallback; Ed25519 key (raw 32-byte public key, 64-byte signature) with the seed in hardware-backed encrypted storage; cleartext `ws://` allowed.
- [ ] **C.reconnect-auth: signed reconnect, mutual auth, fp-pin warning** · A W L · Units F05 A08 · Surface BG, `<IdentityChangedBanner>`
  - Flow: `hello{client_nonce}` → `{challenge,server_sig,server_pk}`. The app verifies `server_sig` over `"cindro-server-auth-v1"+nonce+challenge`, sends `{sig}`, and gets `{ok,authed,device_id,fp,capabilities,heartbeat_ms,launcher_preview_sig?}`. An fp mismatch shows a soft warning on Android and blocks on desktop (N.remote-core-pairing). Backoff is 500 ms·2^n with jitter, capped at 15 s. Replays arrive as `notify.event` (replay) and an `approval.pending` batch.
- [ ] **C.capability-tiers: read / action / biometric gating** · A · Units F05 A02 · Surface BG `TierGate`
  - The server's capability map is the source of truth, and the server never enforces it, so the client must. A biometric prompt comes before biometric-tier calls. Stop actions (`emergency.stop`, `estop.trigger`, `killswitch.set`) are never gated.
- [ ] **C.heartbeat-liveness: heartbeat, caps, lend** · A W L · Units F05 A08 · Surface BG, SH.Title device dots
  - RPC: `device.heartbeat{caps?,resources?}` → `next_heartbeat_ms` (30 s default; 3 misses mean offline). `caps` and `resources` are objects (e.g. `caps:{claude_version, claude_models[], claude_auth{ok, account_fingerprint, detail}}`), omitted when unknown; Core keeps the last caps and `devices.list` shows them. Also `device.capabilities`, `devices.overview`, `devices.status`, `devices.lend.get/set` · Events: `devices.changed`.
  - Native: battery and network readers.
- [ ] **C.chat-sessions: chats on the device channel** · A W L · Units S04 S05 · Same as A.chat-sessions, plus:
  - `session.send{session_id,text,images[{mime,b64}],request_id,client_message_id,time_zone,replace_task_scope?}`, `session.history{limit:80,compact,before_seq}`, and `session.opened` focusing that chat. Sends fail with `emergency_stop` while STOP is engaged.
  - Native: camera or photo picker; haptics.
- [ ] **C.offline-outbox: outbox and resume from the last seq** · A W L · Units F06 · Surface bubble "Waiting to send", SH.Title count
  - On connect: resubscribe the visible sessions with `since_seq`, then flush held sends in order, each keeping its `request_id`.
  - Native: a persistent local file (`items[]`, `last_seq{}`).
- [ ] **C.signed-approvals: fingerprint-signed approvals** · A · Units A02 S06 · Surface `<ApprovalCard>`, `<ApprovalSheet>`
  - The card shows title, why, what, target, detail, destinations, risk, safer options and choices. Approve sends a proof: a signature over `"cindro-approval-v1\n"+JCS(approval_id,nonce,action_hash,policy_rev,expires_at,scope,method,device_id,daemon_fp)` with an EC P-256 key (`bio`, falling back to `cred`), SHA256withECDSA, DER. Deny needs no fingerprint.
  - RPC: `approval.pending` → `{approvals[{...,challenge}]}`, `approval.respond{...,proof{key,scope,sig}}` · Events: `approval.requested`, `approval.pending`, `approval.resolved{approval_id,decision,apply_error?,by_device}`, `approval.withdrawn`.
  - Native: Keystore keys `bio` (BIOMETRIC_STRONG, timeout 0, invalidated by a new enrollment, StrongBox where available) and `cred` (DEVICE_CREDENTIAL); BiometricPrompt with a CryptoObject; handling KeyPermanentlyInvalidatedException.
- [ ] **C.approval-key-enrolment: set up fingerprint approvals, rotation, recovery PIN** · A · Units A02 A08 · Surface `<PhoneSetup>` step 3, SET › Vault › Recovery PIN
  - RPC: `device.approval_key.challenge` → `{nonce,daemon_fp}`, `device.approval_key.register{bio{spki,sig},cred{spki,sig},attestation,prev_sig?,recovery_pin?}`, `recovery_pin.status`, `recovery_pin.set`. Each slot signs `"cindro-approval-key-v1\n"+nonce+"\n"+device_id+"\n"+slot`. Enrolment is allowed within 15 minutes of pairing, on rotation, for the first phone, or with the recovery PIN.
  - Native: key attestation (`setAttestationChallenge`, chain export); StrongBox detection.
- [ ] **C.lockscreen-approval: approve or deny from the lock screen and shade** · A · Units A02 A03 · Surface AN `ApprovalActivity`
  - A heads-up notification with a full-screen intent and a redacted public version. Deny works from the shade. Approve opens a sheet over the keyguard, and a successful fingerprint dismisses the keyguard.
  - Native: `showWhenLocked`/`turnScreenOn`, `USE_FULL_SCREEN_INTENT`, a BroadcastReceiver with `goAsync`, `requestDismissKeyguard`, `VISIBILITY_PRIVATE`.
- [ ] **C.action-history: action history and cancel** · A W L · Units S08 · RPC `action.list`, `action.get`, `action.cancel` · Events `action.updated`. States: requested, checking permissions, awaiting approval, queued, executing, completed, denied, expired, canceled, failed, uncertain.
- [ ] **C.desktop-unlock-2fa: unlock the desktop from the phone** · A · Units A08 L07 · Surface AN "Unlock Cindro" notification → `<UnlockSheet>`
  - Events: `auth.challenge{challenge_id,origin,expires_at}` · RPC: `auth.approve`, `auth.deny` (a client role gets `forbidden`). There is an optional fingerprint gate at app launch.
- [ ] **C.fcm-push: FCM push** · A · Units A03 · RPC `push.register{fcm_token}` → `{ok,backend}`. Data-only payloads routed on `kind`: approval, notify, file_offer, session_opened, auth. FCM is gated on a build flag; the foreground service is the path when the backend is the logging stub.
- [ ] **C.bg-connection-service: always-connected service** · A · Units A03 · Surface an ongoing "Cindro connected" notification with **Stop all** and the top ActivityLine
  - Turns `session.opened`, `file.offer`, `notify.event`, `auth.challenge` and `widget.render` into local notifications; `estop.trigger`, `notify.ack`, `widget.pin/unpin`.
  - Native: a dataSync foreground service (START_STICKY), POST_NOTIFICATIONS, a battery policy using `isInteractive` and the keyguard state.
- [ ] **C.routed-notifications: notification channels, Later / Not important** · A · Units A03 · Channels: attention, updates, urgent, digest, important, briefs, wake. The bot face is the large icon. Seen ids are deduplicated (300). `notify.ack`, `notify.list`, `proactive.items.act{id,action:later|not_important}`.
- [ ] **C.emergency-stop: STOP, Off switches, incidents, Restore points** · A W L · Units L07 A03 P06 · `estop.trigger{reason}`, `emergency.stop`, `emergency.resume` (biometric, phone only), `emergency.status`, `killswitch.set` (no fingerprint), `killswitch.clear` (fingerprint), `killswitch.list`, `incidents.list`, `domains.*` (set/clear with fingerprint), `snapshot.list`, `snapshot.restore` (fingerprint).
- [ ] **C.file-offers: files sent to the phone** · A W L · Units A07 S04 · Events: `file.offer{file_id,name,mime,size,session_id?,b64?}` (b64 inline up to 12 MiB) · RPC: `file.get`, `attachment.get`. The app saves the file to cache with a sanitized name, then lets the user open or share it.
  - Native: FileProvider plus share and view intents.
- [ ] **C.mobile-workspace: browse, download, upload workspace files** · A W L · Units A07 S08 · RPC: `workspace.mobile.roots`, `workspace.mobile.entries{root_id,directory,after}`, `workspace.mobile.read` (16 MiB or less, sha256 verified), `workspace.mobile.upload` (create-only, 11 MiB or less).
- [ ] **C.voice-ptt: push to talk and spoken replies** · A W L · Units L05 A04 · RPC: `voice.stt{audio_b64,mime,lang}`, `voice.tts{text,fallback_voice,format,session_id}`. Audio is 16 kHz mono PCM in a WAV wrapper. Replies play through a strict FIFO queue, and the user can barge in.
  - Native: AudioRecord (VOICE_RECOGNITION) with a level meter; playback with USAGE_ASSISTANT.
- [ ] **C.voice-library: cloned voices** · A W L · Units P01 · RPC `voice.list_voices`, `voice.create_clone{name,audio_b64,format,clean,source}`, `voice.delete_clone`, `voice.set_default`, `voice.rename_clone`, `voice.preview_clone`.
- [ ] **C.wake-word: "Hey Cindro"** · A · Units A04 · No RPC. A microphone foreground service runs SpeechRecognizer (preferring offline) and opens push-to-talk. Its notification has a Stop action.
- [ ] **C.live-mirror-remote-drive: watch and drive the agent desktop** · A W L · Units L01 · RPC `mirror.start{session_id,width:960,fps:4}` (biometric), `mirror.stop`, `desktop.input`, `desktop.apps`, `desktop.takeover.*`, `desktop.watch/unwatch`, `desktop.browser`, `desktop.list`, `agent_desktop.info`, `desktop.budget.get/set`, `take_over.request` (biometric) · Events `desktop.changed` · binary `mirror.frame`. Native: touch-to-coordinate mapping.
- [ ] **C.live-widgets-home: Live cards on the home screen** · A · Units A05 L03 · `widget.render/remove/clear` events, `widget.viewing`, `widget.pin{id,active}`, `widget.unpin`. Size tiers (compact, default, tall, xtall). Home pins refresh at most once a minute, only while the phone is unlocked, with a 30 s heartbeat against a 45 s lease.
  - Native: AppWidgetProvider with RemoteViews; a headless bitmap renderer; `requestPinAppWidget`; a configure activity.
- [ ] **C.launcher-preview-widget: saved card previews on the launcher** · A · Units A05 F05 · Allowed only while the `launcher_preview_sig` grant (verified against the pinned fp) is valid. Previews are wiped on a revoke, Off switch, not-paired or bad-signature close. At most 20.
- [ ] **C.bot-face-widget: bot face home widget** · A · Units A05 F03 · Reads `devices.overview` `server.face_state` and shows offline when Core is unreachable.
- [ ] **C.phone-calls: agent phone, screening, SMS, phone permissions** · A · Units L06 A06 P09 · RPC `phone.calls.list`, `phone.calls.settings`, `phone.call.place`, `phone.call.end`, `phone.policy.list/set/reset/test` (set and reset are biometric), `phone.event.subscribe`, `phone.mcp`, `phone.http` · Events `phone.event`, `phone.call.changed`, `phone.calls.settings.changed`.
  - Native: Telecom ConnectionService, CallScreeningService, SmsManager, READ_PHONE_STATE and ANSWER_PHONE_CALLS, Bluetooth HFP relay, a boot receiver, foreground services, a lock-screen incoming-call activity, a battery exemption.
- [ ] **C.jobs-questions-coding: jobs, questions, coding workers** · A W L · Units S06 S07 · RPC `jobs.list{session_id,active_only}`, `jobs.get`, `jobs.cancel`, `jobs.respond{id,allow,message?}`, `jobs.message`, `coding.agents`, `question.list`, `question.answer` · Events `job.changed`, `question.asked`, `question.resolved`, `coding.changed`, `coding.install`.
- [ ] **C.tasks-queue-schedules: tasks, Queue, Routines, Activity record** · A W L · Units S08 P02 P06 · RPC `task.queue{text,when}`, `task.*`, `queue.*`, `schedule.list/create/update/set_enabled/remove` (create and update are biometric), `audit.list/verify/export`.
- [ ] **C.memory-skills-agents-notes** · A W L · Units P08 S08 · Same as A.memory, A.skills-commands-review and A.notes. On the phone, `memory.export`, `agents.create/remove/dispatch` are biometric.
- [ ] **C.team-proactive-modes-connectors** · A W L · Units S03 S08 S09 P02 P03 · Same as A.bots-team, A.proactive, A.modes and A.connectors. Biometric tier: proactive rules and orders, `connector.google.oauth.begin`, `connector.github.app.set`, `bots.hire`, `connector.grant`. `bots.stage.set` may return `approval_id`.
- [ ] **C.security-policy** · A · Units P06 · Same as A.policy-autonomy, A.security-reviewer and A.security-center. Mutations are biometric, and `policy.mode`, `judge.*`, `grants.*`, `intent.*` and `security.*` require the phone role. Also `judge.eval.get`.
- [ ] **C.models-auth-usage** · A W L · Units P02 P07 · Same as A.models-signin. `model.list` returns plain id strings or objects, and the client accepts both. `usage.summary` is included.
- [ ] **C.config-tools-devices** · A W L · Units S12 P03 P04 S11 · `settings.get/set{patch}` (biometric), `mcp.add` (biometric), plugins, `devices.list`, `devices.pair_start`, `devices.revoke{id=self}` (unpair only this phone), `ui.prefs.*`, `onboarding.*`, `home.summary`.
- [ ] **C.remote-desktop-client-role: remote Windows/Linux desktop as a client** · W L · Units F05 N03 · The client pairs with a `role:client` code minted only by the local admin app. It gets the full Contract A surface except `clientMayCall` host-only methods, receives every admin event plus `judge.request`, and cannot `auth.approve`, `auth.deny` or `emergency.resume`.
  - Native: Ed25519 key in the OS keychain; a stable `machine_id`; hello `kind:laptop|pc` and `platform`.
- [ ] **C.device-provider: lend a device's tools (Sharing enrolment)** · W L · Units N04 · Sealed provider channel (`provider_protocol:1`, ephemeral key exchange, `accepted`, `rotated`, `verified`). The Windows engine owns the channel; the app drives setup (N.windows-sharing-provider-setup).
- [ ] **C.deep-links: notification and widget deep links** · A · Units A03 F09 · Routes `cindro://chat/<sid>`, `/bot/<id>`, `/unlock/<challenge>`, `/voice`, `/preview/<id>`. A launch whose referrer is another app is ignored. Native: PendingIntent extras; `onNewIntent`.

## N · Desktop native (Windows, Linux)

- [ ] **N.daemon-connect-local: connect to the local daemon** · W L · Units F11 F04 · Token from `<cfg>/admin/admin_token`, falling back to `control_token`; `<cfg>` is `$JARVIS_CONFIG_DIR`, else `$HOME/.config/jarvis` (on Windows too); the port comes from `config.toml [ports] control` (default 8795). Status: connecting / connected / no token / server unreachable · N waiting to send. On connect: `ui.prefs.get`, `ui.manifest.get`, `approval.list`, `question.list`, `ping`, `phone.event.subscribe{on:true}`, `session.subscribe`, `widget.viewing`, `agent_desktop.info`. Backoff starts at 1 s, doubles, caps at 30 s, and never reopens a socket that is still connecting.
- [ ] **N.remote-core-pairing: pair with a remote Core as a client** · W L · Units N03 S01 · Address plus 6-digit code. The pairing is pinned, saved 0600 in `<cfg>/remote_server.json`, and the key seed lives in the keychain (migrating from `client_identity.key`). "Forget server" goes back to local. An fp mismatch blocks and asks for a re-pair.
- [ ] **N.tailnet-discovery: find Core on the tailnet** · W L · Units N03 S01 · Runs `tailscale status --json` and probes each online peer on :8796 with TCP (1.5 s), reachable first. Explains when Tailscale is missing or signed out.
- [ ] **N.remote-presence-heartbeat: latency label and laptop caps** · W L · Units N03 · Title shows "Streaming from cindro-core · 23 ms". `ping` every 10 s. `device.heartbeat{caps:{claude_version,claude_models,claude_auth{ok,account_fingerprint,detail}}}` every 30 s, sending only a SHA-256 fingerprint of the credentials.
- [ ] **N.local-judge-runner: run the Safety reviewer with this laptop's Claude Code** · W L · Units N03 · Event `judge.request{request_id,system,model,effort,timeout_ms,payload}`, answered with `judge.result{request_id,text,failure,error}`. Runs a sandboxed, tool-less `claude -p` with an empty temp dir, a scrubbed environment (no tokens), a process-tree kill on timeout and validated arguments.
- [ ] **N.lend-settings: What bots may use on this computer** · W L · Units S01 P04 N04 · `devices.lend.get/set`. Pre-filled from the installer INI (`%APPDATA%\Cindro\lend-defaults.ini` or `~/.config/Cindro/lend-defaults.ini`, `[lend] files/desktop/claude=true|false, real=ask|never`).
- [ ] **N.install-mode-switch: standalone or client mode** · W · Units N04 S01 · `%APPDATA%\Cindro\client-mode.ini [cindro] mode`. Parks or unparks `remote_server.json`. A detached hidden relaunch through `jarvis-start.cmd` stops the local services in client mode. The choice persists.
- [ ] **N.windows-sharing-provider-setup: Sharing setup with the Windows engine** · W · Units N04 P04 · Spawns `<appdir>/engine/jarvis-engine.exe --device-provider --desktop-setup` (no window). One JSON in on stdin, one JSON out on stdout (45 s), allowed keys only, two-phase ack. Calls `mcp.provider.local_owner/self.status/self.configure/self.reset`. A 30 s supervisor reruns it when setup is pending.
- [ ] **N.windows-local-consent: local consent before using the real Windows desktop or Chrome** · W · Units N04 L07 · Every 400 ms, atomically writes `%LOCALAPPDATA%\Cindro\device-provider\app-alive.json{pid,updated}`. Polls `consent/request.json` and answers with an atomic `consent/reply-<id>.json{id,allow,remember}`. Also posts a toast. Surface: OV `<ConsentPrompt>`.
- [ ] **N.windows-chrome-connect: Chrome provider status** · W · Units N04 P04 · Reads `status.json` (fresh means under 30 s old), `chrome-profile.json` and the extension manifest. Finds chrome.exe through App Paths, copies `chrome://extensions` to the clipboard and launches Chrome detached.
- [ ] **N.chrome-extension-guide: add the Chrome/Edge extension** · W L · Units N07 P04 · Finds a Chromium browser on PATH and opens `chrome://extensions`. Opens the bundled extension folder (`<appdir>/extension` or `<dataDir>/extension`). `extension.pair_start` gives a one-paste code.
- [ ] **N.window-modes-linux: Float and Dock (layer-shell)** · L · Units N01 · The window floats by default, centered, up to 1280×800 and clamped to the work area. Dock uses wlr-layer-shell: top layer, anchored top/right/bottom, exclusive zone 540, scope `cindro-sidebar`, keyboard on demand. Dock and float are separate surfaces, and the choice is remembered.
- [ ] **N.window-modes-windows: placement, dock to edge, hide** · W · Units N02 · Size, monitor and maximized state persist (250 ms debounce). Dock to the right edge lasts for this session only. `present()` restores and focuses the window.
- [ ] **N.single-instance-linux** · L · Units N01 · Local socket `cindro-sidebar` (stale socket removed) with command `toggle\n`. Toggle: hidden → docked with a new chat, docked → hidden, float → re-shown with a new chat.
- [ ] **N.single-instance-windows** · W · Units N02 · Mutex `Local\cindro-sidebar-<session>-<sha256(profile)>` plus a named pipe with `present|voice|toggle|hotkey <combo>` → `ok|invalid`. `--present-if-running` exits 1 when no instance runs (the launcher relies on this). `AllowSetForegroundWindow`.
- [ ] **N.global-hotkey** · W L · Units N02 N01 N08 · Windows: `RegisterHotKey` for Win+Space, falling back to Ctrl+Alt+J, configurable, a bare key refused, `--hotkey`. It opens Summon. Linux: a Sway `$mod+j` drop-in and the KDE applet run `--toggle` / `--voice`.
- [ ] **N.tray-icon** · W · Units N02 · `Shell_NotifyIconW`: left click toggles, right or double click presents, balloons for reminders, and the tooltip is the top ActivityLine.
- [ ] **N.desktop-notifications** · W L · Units N01 N02 · Linux uses `notify-send -a Cindro`. Windows uses a WinRT toast under AppUserModelID `Cindro.Desktop`. Notifications fire on approval needed, turn finished (Windows only while unfocused) and consent asked. The switch syncs to `settings.set{notifications:{enabled}}`.
- [ ] **N.scheduled-reminders** · W L · Units N01 N02 F08 · A `notify.event` reminder shows exactly once, using a persisted dedupe set (128 per server fp), then `notify.ack{id}`.
- [ ] **N.takeover-driving-overlay: "Cindro is using your computer" overlay** · W L · Units N08 L07 · One click-through overlay per monitor. Linux: a layer-shell overlay with exclusive zone 0, keyboard exclusive (so Esc works), transparent for input with an empty mask, scope `cindro-driving-overlay`. Windows: `WS_EX_LAYERED|TRANSPARENT|TOPMOST|NOACTIVATE|TOOLWINDOW`. Esc stops it (`take_over.cancel` and `session.cancel`). It arms automatically on `ev:driving.state` and on real-screen pointer events.
- [ ] **N.agent-pointer-stream: agent cursor** · W L · Units N08 L01 · `ev:agent_pointer{nx,ny|x,y,w,h,action,button}`. In local mode the app also tails `<dataDir>/agent_pointer.jsonl`, where `session:"real"` arms the overlay.
- [ ] **N.driving-demo** · W L · Units N08 · Dev flag `--driving-demo` with a fake cursor at about 30 fps. Not product UI.
- [ ] **N.agent-desktop-mirror: in-chat peek and Computer view** · W L · Units L01 F12 · `desktop.watch{session_id,width,mode:live}` (320–1920), `desktop.unwatch`, `agent_desktop.info`, `ev:mirror.state`. Watchers are reference counted, the widest width wins, and a stream is re-watched if no frame arrives for 6 s.
- [ ] **N.bot-desktop-streams: per-bot thumbnails and big view** · W L · Units L01 · `desktop.watch{bot_id,mode:thumb|live,width,fps}`: thumbnails at about 1 fps and 320 px, live up to 4 fps and 1920 px, several at once. Lease `widget.viewing` scope `desktop-bot:<id>`.
- [ ] **N.coworker-session: start a co-worker on its own desktop** · W L · Units S05 L01 · `session.create{profile:coworker,target:agent,brain?,model?}`, `session.cancel`, `ev:mirror.state`.
- [ ] **N.in-app-browser: watch and drive the agent's browser** · W L · Units L02 · `desktop.browser{session_id,operation:status|navigate|back|forward|reload|screenshot|snapshot|click|tabs|tab_new,arguments}`, rendering base64 PNG.
- [ ] **N.personal-desktop-control: take the controls of a bot desktop** · W L · Units L01 · `desktop.takeover.*`, `desktop.input`, `desktop.apps`, `desktop.budget.get/set`, `desktop.list`. Pointer and keyboard capture.
- [ ] **N.voice-dictation: mic dictation into the composer** · W L · Units N05 L05 · 16 kHz mono s16 WAV, up to about 30 s, sent to `voice.stt`. Linux uses `pw-record`, otherwise the OS default input. The mic button is hidden when no mic exists.
- [ ] **N.voice-mode-handsfree: Voice orb** · W L · Units L05 N05 · `bots.standing{id:exec}`, `voice.stt`, `session.send`, `voice.tts{format:mp3}`, `session.history{latest_widget,compact}`. RMS voice activity detection ends a sentence after about 0.5 s of silence. Listening pauses while the bot thinks or speaks. The user picks the output device.
- [ ] **N.speak-replies** · W L · Units L05 · `voice.tts` FIFO playback with no overlap.
- [ ] **N.voice-clone-library** · W L · Units P01 N05 · Record about 20 s or pick a file. `voice.create_clone/preview_clone/set_default/delete_clone/rename_clone/list_voices`, `voice.config`.
- [ ] **N.clipboard-image-paste** · W L · Units S05 N07 · Clipboard image → chip (downscaled to 1600 px, JPEG q82) → `session.send{images}`. Shows a "can't see images" notice with a Switch action.
- [ ] **N.clipboard-copy** · W L · Units S04 · Write text to the clipboard (Tauri clipboard plugin).
- [ ] **N.system-stats: CPU/RAM/net/GPU** · W L · Units N07 S02 · 1.5 s refresh. Linux reads `/proc`; Windows uses `GetSystemTimes` and `GetIfTable2`; GPU uses `nvidia-smi` (re-probed every 4.5 s). Detailed Home only.
- [ ] **N.reduced-motion: follow the OS** · W L · Units N01 N02 F09 · KDE `AnimationDurationFactor`, GNOME `enable-animations`, Windows `SPI_GETCLIENTAREAANIMATION`, `--reduced-motion`, `CINDRO_REDUCED_MOTION=1`.
- [ ] **N.offline-outbox** · W L · Units F06 · Persisted outbox (Tauri store at `<appData>/outbox.json`), `session.send` with `request_id` and `time_zone`, resubscribe with `since_seq`, `approval.status` to refresh pending cards.
- [ ] **N.chat-sessions** · W L · Units S04 S05 · Same as A.chat-sessions, plus: an IANA time zone with every send; `session.opened` raises the window without switching chats; plan, build and co-worker modes; start a chat as a custom agent; `session.workspace.get/set`.
- [ ] **N.approvals-and-questions** · W L · Units S06 · Same as A.approvals-actions, plus `approval.withdrawn`. In local mode the app also handles the legacy question file bus (`<dataDir>/questions/*.json` answered by `<id>.answer`).
- [ ] **N.lock-gate-security: app unlock, STOP, Off switches, passwords** · W L · Units L07 P06 P07 · `auth.request/status/deny/verify_pin`, `auth.event`. Passwords are typed into a secure field and never put in a transcript.
- [ ] **N.widgets-canvas: Live cards canvas, saved cards, home order** · W L · Units L03 · `widget.viewing` (15 s heartbeat, 45 s TTL), `widget.pin/unpin`. In local mode, the legacy file bus `<dataDir>/widgets.jsonl` (`{op:remove|clear}`). Saved cards and home order go in app storage, and sync through `ui.prefs` where available.
- [ ] **N.widget-popout: pop a card out into its own window** · W L · Units L03 N08 · A frameless, always-on-top secondary window. `session.subscribe` adds the card's session, with `widget.viewing` scope `widget:<id>` and kind `popout`. The window shares the single Rust-owned Core connection (window bridge, ARCHITECTURE.md §6.4).
- [ ] **N.bot-folder-sync: two-way folder sync per bot** · W L · Units N06 P05 · Default `~/Cindro/<bot>`. Every 30 s and on connect: three-way merge; conflicts keep `name (laptop).ext`; the first sync never deletes; skips hidden files, links and files over 16 MB. `workspace.folder.set{bot,host,os,path}`, `workspace.manifest/read/write/remove/remove_many/list/sync_status/conflicts/conflict.inspect/resolve_conflict/request_root/grant.request` · Events `workspace.changed`. `--sync-once bot=dir`.
- [ ] **N.coding-provider-local: coding agents on this laptop** · L (W through Sharing) · Units N07 P04 · Spawns `cindro-coding-provider` (from PATH or `~/.local/bin`, PYTHONPATH removed) with `install|login <claude_code|codex|cursor>`, `status --json`, `folders add|remove`, `sharing on|off`, streaming its output lines.
- [ ] **N.google-oauth-loopback** · W L · Units N06 S11 · A temporary `127.0.0.1:<random>/cb` listener (closed after 5 minutes), `connector.google.oauth.begin{services,redirect_uri,client_id?,client_secret?}`, `connector.google.oauth.finish{state,code}`.
- [ ] **N.github-app-connect** · W L · Units N06 P03 · Pick a `.pem` file (64 KB at most), then `connector.github.app.set`.
- [ ] **N.auto-update** · W L · Units N09 P07 · `update.check`, `update.apply` (Core). The app shell updates itself with the Tauri updater and has a restart-after-update path.
- [ ] **N.autostart-and-launcher** · W L · Units N09 P01 · Windows: the installer's Run key (through the launcher), shortcuts with AppUserModelID, a post-install launch, the client-mode check. Linux: XDG `.desktop` (`StartupWMClass` matches the Tauri window class), an optional XDG autostart entry, systemd user units unchanged, AppImage.
- [ ] **N.launch-flags-and-diagnostics** · W L · Units N09 · `--page`, `--settings <panel>`, `--lens <query>`, `--demo` (screenshot fixtures only, never in product builds), `--selftest` (load, settle 2 s, exit 0), `--shot <png>` (+ `CINDRO_SHOT_DELAY_MS`), `--pair-once`, `--sync-once`, `--log-ui`.
- [ ] **N.devices-and-pairing** · W L · Units P04 · `devices.pair_start`, `devices.list`, `devices.revoke`, `devices.overview`, `devices.lend.set` · Events `devices.changed`. The QR SVG comes from Core.
- [ ] **N.rpc-settings-and-catalog** · W L · Units P01–P08 L08 · Settings, trust policies, Tool connections (and each brain CLI's own servers), Add-ons (`plugins.catalog`; `plugins.list` is a **Core gap**, so use `plugins.catalog`), Accounts, skills, custom agents, memory, Routines (with system time zones), notes, `ui.prefs`, `ui.manifest`, `status.get{boot:true}`, `onboarding.*`.
- [ ] **N.rpc-team-jobs-ops** · W L · Units S03 S07 S08 P02 P05 P07 P09 S04 · Bots, inbox, holds, jobs, tasks, Brains, usage, sign-in health, Remote machines, Proxmox, Activity record, phone and Twilio, and diff actions (`diff.stage/commit/revert/open_pr`).

## P · Product requirements (docs and the Dec 13 plan)

- [ ] **P.one-chat-per-bot** · W L A · Units S03 S04 · Each bot has one standing chat (`bots.standing`). Workers never become separate chats; jobs appear as cards in it. Simple mode hides helper lists.
- [ ] **P.bots-nav-pinning** · W L A · Units F09 S03 · Home, Bots, Inbox, Search, Settings (Android: Home · Bots · Inbox · More). Pinned faces live in `ui.prefs.pins` and sync. A bot is never listed twice. There is no Team page and no Desktops page.
- [ ] **P.simple-detailed** · W L A · Units F08 S04 P01 · A global level with per-screen overrides in `ui.prefs`; Simple is the default. Approvals, failures, blockers and decisions are always visible. `aside:true` text is hidden in Simple. Switching keeps the scroll anchor and loses nothing.
- [ ] **P.activity-status-line** · W L A · Units F08 S07 · One `selectActivity()` ladder: needs-OK > call > coding event > worker step > start_job label > thinking > done. After 30 s of silence it shows "Still working · 0:45". It feeds the chat header, B rows, faces badges, the rail, the Android ongoing notification and the tray tooltip. `bot.activity` is a **Core gap** (planned); until it lands the line is derived from `job.changed`, `session.event`, `phone.call.changed` and `question.asked` only.
- [ ] **P.reply-chips** · W L A · Units S04 · Up to 4 `suggested_replies` under the latest `via:send_message` message. The tapped chip morphs into the user's bubble. Horizontal scroll on compact.
- [ ] **P.copy-button** · W L A · Units S04 · On every message and tool output. On screen, text is capped at 12k characters with a notice; Copy copies the full text.
- [ ] **P.question-cards** · W L A · Units S06 · Question, up to 4 options and free text. The first answer wins, and a late answer gets "stale". The card closes when the job leaves `needs_input`, on Stop, or when the user types in chat. The app replays `question.list` on every connect.
- [ ] **P.approval-fingerprint** · W L A · Units S06 A02 · Plain words, which bot, why, which rule, risk, "If you approve…", expandable technical detail. Once / For this task / Standing / Deny. A desktop Approve becomes a "Waiting for your phone" pill. Device-PIN fallback. Recovery PIN: 3 tries, then a 30-minute lock.
- [ ] **P.job-cards-stop** · W L A · Units S07 · Detailed expands the steps. Stop on a job stops that job; Stop in the status line stops the chat. `final{cancelled:true}` shows "Stopped", with no read-back and no done haptic.
- [ ] **P.talk-while-working** · W L A · Units S05 · `session.send` never waits. Send shows "Queue" while a turn runs. `jobs.message` steers a job. Targets: activity line within 2 s, "On it" within 3 s.
- [ ] **P.thinking-indicator** · W L A · Units S04 · One collapsed block per turn: "Thinking… Ns", frozen to "Thought for Ns". The time comes from event timestamps.
- [ ] **P.chat-history-windowed** · W L A · Units S04 · `session.history{compact:true,limit:60,max_field_chars:16000,before_seq}` with Load earlier. Stop shows on reopen if a turn has no `final`. The model chip shows the model actually running and why it fell back.
- [ ] **P.secure-key-cards** · W L A · Units S11 · Lock icon, one masked field, "Goes straight to Cindro's vault. I never see it." The value goes straight to Core (`vault.add`, `connector.github.token.set`, `connector.canvas.set`; `credential.administration` exists in Core and must be checked before use). The value is never in the store, logs or the transcript. `FLAG_SECURE` on Android.
- [ ] **P.first-chat-setup** · W L A · Units S11 · Stages: look, names, personality, life, connect, facts review, pair, voice, team, laptop folder, briefing time. Progress dots: You · Brain · Phone · Laptop · Connections. Resumable and skippable. "Set up my phone" in any chat brings the card back. Ends with "You're set". Stage mode hides the nav until then.
- [ ] **P.setup-card-kinds** · W L A · Units S11 S06 · A card registry for identity, model, bot, bot_update, bot_permission, connector_access, memory, memory_edit, memory_remove, briefing, connections, calls, pair, device, voice, workspace, permissions, automation, memory_review, progress, objective. At most 4 per turn. A worker's card shows "From <bot>'s task: <task>". Raw `CINDRO_CARD` text never reaches the user. Unknown kinds render as `NoticeCard`. Uses `onboarding.card`, `onboarding.card.present` and `onboarding.answer`.
- [ ] **P.pick-brain-signin** · W L A · Units S11 · Three tiles. The ChatGPT device code is shown in 40 px mono with Copy and open and a 15-minute ring; errors are shown in plain words with one fix; success becomes a green pill. Claude: URL plus pasted code. API key: secure card.
- [ ] **P.connector-cards** · W L A · Units S11 P03 · Scope ticks: read on, write off ("asks first"). Skip grants nothing. Optional mail watch (`connector.google.watch.setup`, which exists in Core) and draft-saving toggles. `connector.connect` and `connector.access.list` are in Core.
- [ ] **P.no-dead-ends** · W L A · Units F10 all · `EmptyState` and `ErrorState` require an action. A laptop checklist card names each missing step with a fix. Honest "not available yet" cards. Never "run this command".
- [ ] **P.boot-sequence** · W L A · Units S01 · A 2–4 s Wake from real `status.get{boot:true}`. Skippable, can be turned off (`ui.prefs.boot`), and a 300 ms fade under reduced motion.
- [ ] **P.bot-faces** · W L A · Units F03 · SVG from `design/face-spec.json`, within 1e-3 of `face-fixtures.json`. Body, colour, personality. States follow `truthfulStates` (first match wins); the client adds only offline, listening and talking.
- [ ] **P.bot-studio** · W L A · Units P02 · Name, body, colour, personality with a live preview of every state; voice; laptop folder. `bots.identity.set`, `bots.voice.set`, `bots.get`, `workspace.folder.get/set`.
- [ ] **P.bot-panel** · W L A · Units S08 · Head (face, name, role, state, Pin). Tabs: Activity, Tasks, Library. `bots.panel`, `bots.suggestion.hide`.
- [ ] **P.big-views** · W L A · Units L01 L02 L03 · Stage: Computer, App, Code, Browser, Canvas, Replay. Close with Esc or the back gesture.
- [ ] **P.coding-workers** · W L A · Units S07 L02 P04 · Coding job card (terminal icon, session · repo · device · no window, live chip, last 3 lines); "n/cap running"; "<agent> wants to: …" with Allow/Deny; modes plan/ask/edit/full (full needs approval); "Laptop offline: waiting for it to come back".
- [ ] **P.per-bot-models** · W L A · Units P02 · Chat / Work / Phone tabs, each with provider, model, effort, fallback and "Use default". `profile.*`, `models.overview/capabilities`, `model.list` · Events `profile.changed`, `profile.test.result`, `models.changed`.
- [ ] **P.home-dashboard** · W L A · Units S02 · Executive face, greeting, date/time/mode, "N things need you". Sections: Needs you, Handled, apps gallery, briefing, bots, devices. Detailed adds activity by bot. `status.get`, `home.summary`, `devices.overview`, `bots.list`, `approval.list`, `briefing.get/list`, `jobs.list`, `proactive.items.list`.
- [ ] **P.devices-lending** · W L · Units S01 P04 N03 · Find the server on Tailscale, enter the code, choose what bots may use. Title bar latency label and device dots. There is no per-message run picker. Uses `devices.pair_start/list/status/overview/lend.get/lend.set/revoke` and `devices.pair`, `devices.pair_provider`, `devices.rotate_provider` (all present in Core).
- [ ] **P.phone-pair-setup** · A · Units A08 A01 · Resumable stepper: notifications (+ full-screen alerts on API 34+), keep awake, fingerprint approvals, recovery PIN, what bots may use here (7 rows, starting at ask). Finishing answers the desktop "pair" stage.
- [ ] **P.phone-calls** · W L A · Units L06 P09 · Call a bot (ext 100), Call me, approve bot-initiated calls (quiet hours, 3 per hour), "On a call · 1:42", live and recent calls with transcripts, a call card after hang-up, the setup checklist card (Mistral key paste box, Set up calling), Bots answer calls, per-bot line, call voice.
- [ ] **P.proactive-chief** · W L A · Units S09 P02 A03 · Source line "Cindro · Email · Dana", chips Later / Done / Not important / Always tell me / Mute sender. Check-ins; a morning brief after quiet hours; open loops; standing orders (the exact text approved with a fingerprint, and any edit needs approval again); alert levels, VIPs, break_quiet, caps, budget, pause.
- [ ] **P.inbox-capture** · W L A · Units S09 A07 · Android share target and desktop drag-and-drop land in the Inbox Captures filter with provenance, status, routed bot, extracted info and controls. Captures made offline are queued. There is no dedicated capture RPC beyond `session.send` with attachments; the routing UX is built on that (mark as a **Core gap** for server-side processing state).
- [ ] **P.global-search** · W L A · Units S10 · Ctrl K / the Search entry. `search.*` is a **Core gap**. Until it lands, Lens fans out `session.search`, `memory.search`, `skills.list`, `task.list` and `notes.list`, and says honestly which sources are covered.
- [ ] **P.settings-grok** · W L A · Units S12 · Six sections (You, Bots, Connections, Permissions, Vault, Usage & updates) inside the main window. Each panel has "Ask Cindro instead". Every chat card has a Settings row, and vice versa.
- [ ] **P.security-permissions** · W L A · Units P06 · The overview first, with each problem paired with a fix. Mode picker, plain-language rules, Safety reviewer setup, per-bot effective mode, activity, bot stages (observe / supervised / trusted; raising needs a fingerprint). `bots.stage.set`; `bots.stage` exists in Core.
- [ ] **P.emergency-stop** · W L A · Units L07 · No fingerprint to stop, and resume needs one. Stop cancels turns, pauses Routines and denies pending approvals. It survives a restart. A visible 600 ms hold ring.
- [ ] **P.memory-ui** · W L A · Units P08 · Shared and private memories, search, edit, pin, delete, sources, "Memories used" chip (Detailed), context usage and compaction history, dreaming settings, sharing controls.
- [ ] **P.skill-studio** · W L A · Units P08 · Search and filter, assign per bot, origin/version/sync, Markdown preview and edit, history and rollback, activate. "Create/improve this skill" from chat.
- [ ] **P.bot-apps** · W L A · Units L03 · Apps gallery on Home, "Its app" in the panel, ST.App in a sandboxed iframe (isolated origin, no Cindro cookies or tokens). `apps.*` is only partly present in Core; an honest "hasn't built its app yet" state is shown.
- [ ] **P.watch-takeover** · W L A · Units L01 N08 · Execution location is always labelled. Real-screen use needs approval and shows a banner and glowing cursor, with Esc to cancel.
- [ ] **P.files-sync** · W L A · Units N06 P05 · See N.bot-folder-sync. Android browses authorized files.
- [ ] **P.modes** · W L A · Units S01 P01 · The mode chip shows the mode, its reason and the next transition. Leaving a mode gives one backlog note. Uses `mode.*` (the docs say `modes.*`; the real names are `mode.*`).
- [ ] **P.voice** · W L A · Units L05 A04 N02 · Push to talk, FIFO TTS, per-bot voices, Win+Space to voice. On Android, the assistant role, VoiceInteractionService and a Quick Settings tile. Voice never approves anything.
- [ ] **P.notifications** · W L A · Units A03 N01 N02 · Channels, face icons, tray. A cancelled turn sends no "Task done".
- [ ] **P.offline-state** · W L A · Units F06 F09 · A banner, cached views marked "From 3 min ago", an outbox.
- [ ] **P.phone-tools** · A · Units A08 · Torch, battery, volume, timers, apps, location, share, dial, notifications, files, screen capture, each off/ask/on, with OS permission state. `devices.lend.set`. `phone.capabilities` is a **Core gap**; the lend map is used until it lands.
- [ ] **P.usage-backups** · W L A · Units P07 · Usage, limits and resets (reported vs estimated), budgets and fallbacks, last backup, restore tests, release, updates. `auth.chatgpt.limits`, `proactive.usage`, `usage.*`, `audit.verify/export`.
- [ ] **P.design-tokens** · W L A · Units F02 · The B+ "Paper plus" look (ui/BRIEF.md, motion per ui/MOTION.md), generated from the app's own `app/design/tokens.json` by `app/design/gen_tokens.ts` (`bun run tokens:check` in CI). Inter, Instrument Serif and JetBrains Mono, bundled (OFL). Never from the repo-root `design/` (Rule 0).
- [ ] **P.proxmox-fleet** · W L · Units P05 · Reports, VM questions (option pills plus free text), Pinged rules, scout progress, VM profiles. Questions go to the Inbox.

## M · Missed features (catalog addendum)

- [ ] **M.agent-phone-inapp-calls: in-app calls with bots (ext 100)** · A W L · Units L06 A06 F13 · A separate agent-phone WebSocket `/ws` (flat `{type}` frames, no envelope). `auth{token,extension:'100',clientType}`, `presence_update`, `dial`, `call_accept/reject/end`, `call_message`, `audio_start/chunk/end`. Events: `incoming_call`, `dial_result`, `call_state`, `call_message`, `call_live_log`, `transcript_final`, `tts_start/chunk/end`, `tts_local`, `audio_error`, `missed_call`, `call_timeout`, `call_failed`. HTTP: `/api/calls`, `/api/calls/:id/transcript|summary`, `/api/missed-calls`, `/api/agents`, `/api/extensions`, `/api/setup/status`, `/health`. Desktop gets `phone.event` (forwarded subset) and `phone.http`.
  - Native: Android push-to-talk PCM16 with a half-duplex gate and VAD; streaming playback; on-device Piper/sherpa-onnx TTS (model download); a lock-screen incoming-call activity; boot and reconnect worker. Desktop: mic, speaker, call pill window.
- [ ] **M.call-screening-live: live screening with Take over / End** · A W L · Units L06 A06 P09 · `screening_take_over`, `screening_end`; events `screening_started/update/ended`; `/api/screening{enabled,inbound_extension,screening_extension,transport}`.
- [ ] **M.phone-inbox-messages: bot-to-user phone messages** · A W L · Units S09 L06 · `/api/messages*`, `/api/message-threads/:id`, WS `device_message_ack/read/reply`, events `message_new/updated/read/reply`, `missed_call_fallback`, `callback_request`. Priority badges, reply buttons, offline delete queue, `/` phone slash commands.
- [ ] **M.war-room-conference: red alert, group chat, conference** · A W L · Units L06 · `/api/red-alert`, `/api/group-chat*`, `/api/conference`, dial 911/900/902; events `red_alert*`, `war_room_join`, `conference_roster`. A confirm sheet guards red alert.
- [ ] **M.sms-agent-device-sms** · A · Units A06 P09 · `/api/sms-agent{enabled,extension}`, event `send_sms{number,body}` sent through SmsManager, with a recorded failure reason.
- [ ] **M.relay-puck-mode: Bluetooth relay puck** · A · Units A06 P09 · WS `/relay/media` (`start_call`, `media`, `media_end`, `mark`, `takeover`, `end`). Bluetooth HFP, AEC and noise suppression.
- [ ] **M.call-voice-profiles** · A W L · Units P09 · `/api/voices`, `/api/voices/:id/sample`, `/api/local-voices`, `/api/extensions/:ext/voice{voiceId,speed,name}`, `/api/extensions/:ext/model`.
- [ ] **M.session-replay: Replay** · W L A · Units L04 · `session.history` with full timeline and per-event `ts`. Scrubber, first/step/play/last, 0.5–4×. Cards come from the same registry.
- [ ] **M.subagent-tree** · W L A · Units S03 · Built from `session.list` `parent_session_id` (orphans become roots). A live `✦ n` badge. A child opens with a breadcrumb. `agents.dispatch{parent_session_id}`, `agents.running`, `agents.result`.
- [ ] **M.slash-palette-quick-switcher** · W L A · Units S05 S10 · `/` menu built from `ui.manifest.get` `commands[]`, `command.list/invoke`, `skills.list/invoke`, `agents.list/dispatch`, `session.switch_brain`, `model.list`, `session.list`. Ctrl K opens Lens.
- [ ] **M.live-todo-plan-card** · W L A · Units L04 · Built from `tool_call`/`tool_result` for `todo_write/add/done/edit/del/clear/read` and `present_plan`, and `ev:chat_card`. `plan.status/approve/exit`, `approval.respond`.
- [ ] **M.workflows** · W L A · Units P02 · Schedule rows with target, report_thread or a webhook trigger. The webhook URL and token are shown once with Copy (host-only).
- [ ] **M.manifest-custom-pages** · W L A · Units L08 · `ui.manifest.get{pages,commands,settings_sections,status_segments}` and `tui.layout.*`. Refetch on `ui.manifest.changed` / `tui.layout.changed`. The app invokes only verbs the manifest declares.

---

## Core gaps summary (Core PRs required before the box can be ticked)

| Gap | Used by | Interim behaviour in the app |
|---|---|---|
| `bot.activity` event | P.activity-status-line | Derive from `job.changed`, `session.event`, `question.asked`, `phone.call.changed` |
| `search.*` | P.global-search | Fan out over the existing search and list RPCs; show coverage honestly |
| `phone.capabilities` | P.phone-tools | `devices.lend.get/set` map |
| `plugins.list` (desktop legacy name) | N.rpc-settings-and-catalog | Use `plugins.catalog` |
| Capture processing state | P.inbox-capture | Show "Sent to <bot>" plus the chat's job state |
| Deterministic test brain (if ApiBrain cannot point at a local mock) | Testing (ARCHITECTURE.md §9) | See PLAN.md unit F07 |
| A face personality id. Core's `face` is only `{body, colour, state}`, and `identity.personality` is free text (up to 240 characters, e.g. "Focused engineer who ships with tests"), not one of face-spec `personalities` (calm, zippy, curious, dramatic, shy, bouncy, steady) | P.bot-faces, P.bot-studio, C.bot-face-widget | The face falls back to `curious` for any name it does not know (`personality()` in `src/face/personality.ts`), so every Core bot moves alike until Core reports the id. Tricks, blinks and glances need nothing from Core: they are the face's own motion, never a state. |
