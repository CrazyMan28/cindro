/* Code-grounded detail for build-plan.js, from audits of the repo as it is today (2026-11-29).
   Each entry: now = what exists, change = [path, change], add = [path, new], risks, issues = replaces the epic's issue list.
   Line numbers are approximate (files move). Loaded after build-plan.js; applies itself to BUILD. */
const BUILD_DETAIL = {};
function bdApply(B, D){ for(const [id, d] of Object.entries(D)){ let e=B.epics.find(x=>x.id===id); if(!e){ e={id, issues:[]}; B.epics.push(e); } const {extraIssues, ...rest}=d; Object.assign(e, rest); if(extraIssues) e.issues=(e.issues||[]).concat(extraIssues); } B.epics.sort((a,b)=>a.id.localeCompare(b.id)); }

/* ───────── Server, devices, Outpost, Proxmox, installer, DR ───────── */
Object.assign(BUILD_DETAIL, {
 E43: {m:'M1', t:'Remote clients: connect laptop, web and TUI to cindro-core', dirs:['009','037','040'], builds:'daemon ControlServer + DeviceServer, desktop Bridge, cli config, web config',
  now:[
   'ControlServer (Contract A, :8795) listens only on 127.0.0.1 and rejects non-loopback peers (daemon/src/ControlServer.cpp ~353–375); auth is one shared static control_token in ?token= (~412).',
   'Clients hardcode loopback: desktop Bridge::controlUrl() → 127.0.0.1 (desktop/src/Bridge.cpp ~395–409); CLI and web read JARVIS_CONTROL_HOST defaulting to 127.0.0.1 (cli/jarvis_cli/config.py ~70, web/src/core/config.ts ~36).',
   'DeviceServer (Contract C, :8796) already binds the tailnet IP with ed25519 challenge auth, but dispatchAuthed rejects outpost.*/proxmox.*/diff.*/hooks.* and exposes a phone-only tier map.',
   'So today a laptop desktop app, web dashboard or TUI cannot use a remote cindro-core at all — the first blocker for the server-first design.'],
  change:[
   ['daemon/src/DeviceServer.cpp','Add a “client” device role (laptop/PC/web) that, once paired and signed in, is routed into the full Contract A handleRequest dispatch with role scopes; keep phone tier rules'],
   ['daemon/src/ControlServer.cpp ~353','Keep loopback + control_token for local admin only; refactor handlers so both transports share one dispatcher'],
   ['desktop/src/Bridge.cpp ~395','Connect to a paired server URL with the device key (ed25519) instead of 127.0.0.1 + token; show “Streaming from cindro-core · N ms”'],
   ['cli/jarvis_cli/config.py, web/src/core/config.ts','Accept --server / paired server URL + device key; drop the loopback assumption'],
   ['daemon/src/ControlServer.cpp outpostHttp ~8807/8924','Replace the nested QEventLoop (up to 600 s on the main thread) with async QNetworkReply callbacks so one slow Outpost call never stalls every client'],
   ['core/src/AgentDesktop.cpp ensure()','Move the 45–60 s blocking desktop bring-up off the main loop (same reason)']],
  add:[['daemon/src/ClientAuth.cpp','Per-device client identity, role scopes (admin/client/phone), session tokens bound to the device key'],['scripts/remote_client_smoke.py','Laptop-side client connects over the tailnet, opens a session, streams events']],
  risks:['Every redesigned surface assumes loopback + shared token; nothing in M1 can be demoed until this lands.','Single-threaded Qt daemon: any remaining nested event loop blocks all clients.'],
  issues:[
   ['Client device role on DeviceServer routed into the full dispatcher with role scopes','daemon','L','Laptop sidebar talks to cindro-core over the tailnet without the control_token'],
   ['Shared request dispatcher for loopback admin and remote clients','daemon','M','Same handler table, scope-checked per role'],
   ['desktop Bridge connects to a paired server URL with the device key','desktop','M','Titlebar shows server + latency; reconnects after drop'],
   ['CLI/TUI and web accept a paired server URL + device key','cli','M','`cindro --server` and the web dashboard work remotely'],
   ['Async outpostHttp (remove the 600 s nested QEventLoop)','daemon','M','Other clients stay responsive during a long Outpost install'],
   ['Move AgentDesktop::ensure off the main thread','core','M','No client stalls while a desktop starts'],
   ['remote_client_smoke.py over the real tailnet','scripts','S','Runs in the nightly acceptance job'],
  ]},
 E03: {
  now:[
   'packaging/install.sh is user-level only (no sudo): builds the superbuild, installs to ~/.local, copies jarvisd.service / outpost-mcp.service as user units but does not enable them; bootstrap-install.sh installs distro packages then runs install.sh and assumes a desktop user.',
   'jarvisd.service is a user unit with Restart=on-failure and QT_QPA_PLATFORM=offscreen; no WatchdogSec, StartLimit or Type=notify.',
   'No system cindro user, no Tailscale join, no VM provisioning, no Codex device-code step, no guard against Claude Code on the server.',
   'Profile isolation already exists via JARVIS_CONFIG_DIR / JARVIS_DATA_DIR (core/src/Config.cpp ~33); Config.defaultBrain is "codex".',
   'Proxmox access today is root shelling out to qm/pvesh (proxmox-mcp/proxmox_mcp/proxmox_ops.py ~39–75); units in proxmox-mcp/packaging run User=root; no API-token client anywhere.',
   'outpost.install_workload (ControlServer.cpp ~9010) can already deploy a release AppImage + units onto a paired host via outpost.exec.'],
  change:[
   ['packaging/jarvisd.service','System unit variant (User=cindro, JARVIS_CONFIG_DIR/DATA_DIR under /srv/cindro), StartLimitBurst/IntervalSec, WatchdogSec + Type=notify, OnFailure alert'],
   ['daemon/src/main.cpp','sd_notify READY and watchdog pings'],
   ['core/include/jarvis/Config.h, core/src/ClaudeBrain.cpp / makeBrain','Add Config.role ("server"|"client"); on role=server refuse ClaudeBrain with a hard error + audit (the laptop-only rule)'],
   ['.github/workflows/linux-release.yml','Build the AppImage on an older glibc baseline (Fedora-built 2.43 breaks on Debian 2.41)']],
  add:[
   ['packaging/cindro-core-install.sh','curl … | sh entry: detect Proxmox host (pvesh present) vs existing VM; state file /var/lib/cindro/install.state for resume; prints each step'],
   ['proxmox-mcp/proxmox_mcp/provision.py','PVE API-token client (no root CLI): create a least-privilege token after y/N, create the VM from a cloud-init template, dry-run + confirm'],
   ['packaging/units/cindro-*.service|timer','cindro-jarvisd, cindro-outpost (hub now on the server), cindro-watchdog, cindro-backup; all User=cindro'],
   ['packaging/tailnet-acl.hujson','Tag tag:cindro-core; only paired devices reach 8796/8798'],
   ['scripts/installer_idempotency.sh, scripts/server_no_claude_guard.sh','Re-run is a no-op; no claude binary or ~/.claude on the server']],
  risks:['Private repo: the installer needs a GitHub token flow (GIT_ASKPASS pattern) until releases are public.','Hub topology inverts: the Outpost hub moves to cindro-core and the laptop becomes an agent, so every machine re-pairs (migration step).'],
  issues:[
   ['cindro-core-install.sh: detect host vs VM, resumable state file, idempotent, every step shown','pkg','L','Re-run after a failed step resumes; second full run changes nothing'],
   ['provision.py: PVE API-token VM creation with y/N before any host change','proxmox','M','Refuses without confirmation; creates the sized VM from a template'],
   ['System units under an unprivileged cindro user with /srv/cindro/{state,workspaces,backups}','pkg','M','Services up after reboot with nobody logged in'],
   ['Graphical stack for per-bot desktops (headless nested Sway + KDE pieces per ADR) in the VM image','pkg','M','A bot desktop starts headless'],
   ['tailscale up --advertise-tags=tag:cindro-core + ACL template','pkg','S','Only tagged/paired devices reach cindro-core ports'],
   ['Codex device-code sign-in step (codex login --device-auth)','pkg','S','Install log shows Codex signed in'],
   ['Server Claude guard: only the pinned Claude Code 2.1.112 (sandboxed, auto-update off) may run on the server; any other version refused + audited','core','S','Guard script passes in CI'],
   ['Print laptop Outpost one-liner and phone QR (devices.pair_start) at the end; main bot wakes','pkg','S','Both pair successfully'],
   ['AppImage glibc baseline fix (older build image)','ci','M','AppImage runs unpatched on Debian trixie and Fedora'],
   ['Default sizing from the footprint spike','pkg','S','Installer applies documented vCPU/RAM/disk'],
  ]},
 E04: {
  now:[
   'Two disjoint registries: phones in ~/.config/jarvis/devices.json (core DeviceRegistry: id=pubkey fp, name, pubkey, pairedAt, lastSeen) and machines in outpost_machines.json (outpost-mcp registry.py: SHA-256 token hash, online/offline only on WS register/unregister).',
   'PairingManager: 6-digit code, 5-min TTL, single use, jarvis://pair QR, shared brute-force throttle (5 fails → 30 s).',
   'Devices advertise no capabilities and send no heartbeat; lastSeen is touched only on auth (DeviceServer.cpp touch() ~473).',
   'handleDevicesRevoke (ControlServer.cpp ~5998) removes the row and push token but does not close the live socket or touch sessions/tasks.',
   'Outpost pairing: 10-min in-memory bootstrap; the 6-digit pairing_code is generated but never checked; install is curl http://… | bash over plain HTTP; Windows agent runs as a Scheduled Task with RunLevel Highest.',
   'Outpost exec is full trust: sh -c / PowerShell with no allow-list (outpost-agent/exec.go ~58); the Go agent only handles exec and screenshot (outpost-agent/main.go ~39–61) and sends hello{os,arch} with a fixed 5 s reconnect.'],
  change:[
   ['core/include/jarvis/DeviceRegistry.h','Add kind (phone/laptop/pc/vm/server), platform, role, capabilities JSON, lend settings, last heartbeat, connectivity, revoked; schema version + devices.json migration'],
   ['daemon/src/DeviceServer.cpp handleHello/dispatchAuthed','Accept device.heartbeat{caps,resources} and device.capabilities; offline sweep timer (3 missed → offline)'],
   ['daemon/src/ControlServer.cpp handleDevicesRevoke','Emit deviceRevoked(id): DeviceServer closes matching sockets, invalidates that device’s pending approvals, calls outpost /api/revoke for linked machines'],
   ['outpost-mcp/outpost_mcp/registry.py','Add caps, labels, groups, approved_dirs, lend; heartbeat tracking (server already answers ping ~server.py 250; the agent never sends it)'],
   ['outpost-agent/main.go','hello{caps,version,lend}, periodic ping, exponential backoff, typed extensible handle(); exec gated by local allow_exec, default OFF for newly paired client laptops'],
   ['outpost-mcp pairing.py','Validate pairing_code or drop it; serve /pair/* only over TLS or tailscale serve'],
   ['windows/ outpost agent','Scheduled Task without RunLevel Highest by default; lend UI']],
  add:[['core/src/LendPolicyStore.cpp','Per-device lend settings (files, laptop apps, Claude Code, real screen ask/never; phone categories)'],['daemon RPC devices.overview','Server + laptop + phone with lent tools and queued-work counts (feeds the Devices card)'],['scripts/revoke_live_socket.py, scripts/outpost_lend_toggle.py','Smoke tests']],
  risks:['Gating outpost.exec breaks install_workload and the Proxmox pages unless the Proxmox host gets an explicit privileged grant.'],
  issues:[
   ['Unified device model: merge DeviceRegistry rows and Outpost machines into one devices.overview','core','M','Overview lists phone, laptop and VMs with kind and state'],
   ['Heartbeat + capability advertisement on Contract C and the Outpost hello/ping','daemon','M','3 missed heartbeats → offline; capabilities listed'],
   ['Revoke closes live sockets and invalidates that device’s approvals','daemon','S','revoke_live_socket.py: socket dropped instantly'],
   ['LendPolicyStore + agent-side enforcement; Outpost exec OFF by default for client laptops','outpost','L','Pairing alone grants nothing; exec needs a grant'],
   ['Dynamic tool registration in the MCP gateway on connect/disconnect','daemon','M','Laptop sleep removes its tools; wake restores them'],
   ['Pairing over TLS / tailscale serve; validate or remove the unused pairing_code','outpost','S','No plain-HTTP curl|bash off the tailnet'],
   ['Devices card on Home on every surface (server/laptop/phone, tools on/asks/off/paused, work waiting)','desktop','M','Matches the prototype; updates live'],
   ['Windows PC as a lending client (lend UI; hub no longer local)','windows','M','Windows PC lends tools to cindro-core'],
  ]},
 E05: {
  now:[
   'SessionStore::appendEvent assigns a per-session seq (core SessionStore.h ~162) and history paging uses before_seq.',
   'The live path drops it: ControlServer appendEvent → broadcastSessionEvent (~11214–11237) and Protocol makeSessionEventFrame carry no seq; no since_seq resume, no global stream, no idempotency keys.',
   'session.subscribe replaces the client’s whole set of session ids (~4963); createSession broadcasts session.opened to everyone.',
   'Pending approvals are in memory only (m_pendingApprovals, expiry ~4507) and are lost on restart.',
   'docs/ARCHITECTURE.md says Contract C uses a P-256 handshake; the code uses ed25519.'],
  change:[
   ['core/src/Protocol.cpp makeSessionEventFrame','Add seq and ts; broadcastSessionEvent/DeviceServer::onSessionEvent take the seq appendEvent returns'],
   ['daemon session.subscribe / session.history','Add since_seq and replay on subscribe; additive subscribe option'],
   ['docs/ARCHITECTURE.md','Fix P-256 → ed25519; document seq, heartbeat, approval and claude frames']],
  add:[['core/src/EventLog.cpp','Global ordered event log + idempotency table (request_id → response)'],['core/src/ApprovalStore.cpp','Persisted approvals, first-valid-wins, approval.resolved{by_device} broadcast (shared with E10)'],['scripts/cross_device_stream.py','Start on device A, replay on B, same seq']],
  risks:['Persisted approvals must be the same store E10’s fingerprint proofs bind to — build one, not two.'],
  issues:[
   ['seq + ts on live session events; since_seq replay on subscribe/history','core','M','Reconnecting client receives exactly the missed events'],
   ['Global EventLog + request_id idempotency on mutating requests','core','L','Double-submitted message creates one turn'],
   ['ApprovalStore: persisted approvals, first-valid-wins, approval.resolved broadcast','core','M','Restart keeps pending approvals; second responder gets stale'],
   ['Cross-device stream smoke: start on phone, watch on laptop','scripts','S','cross_device_stream.py passes'],
   ['Server-unreachable client states: cached view, outbox held on device, replayed once','desktop','M','No duplicate after reconnect'],
   ['ARCHITECTURE.md Contract A/C update (fix P-256 → ed25519)','docs','S','Merged'],
  ]},
 E07: {
  now:['No backups, no external watchdog and no emergency-stop verb anywhere (grep core/daemon/packaging).','AuditLog is a plain SQLite table with no tamper chain.','jarvisd.service has Restart=on-failure only.'],
  change:[['core/src/AuditLog.cpp','Hash-chain rows, redaction, export'],['packaging/jarvisd.service + daemon/src/main.cpp','WatchdogSec + sd_notify, StartLimit, OnFailure alert']],
  add:[['packaging/cindro-watchdog.sh + timer','No LLM: health RPC, PRAGMA integrity_check, disk %, backup age, restart count; bounded restart with backoff; alert via device WS or ntfy'],['packaging/cindro-backup.sh + timer','SQLite .backup of jarvis.db, age encryption, sha256 manifest, retention, rsync/rclone off-host; excludes secrets.json, identity.key, control_token, outpost_mcp_token'],['daemon RPC emergency.stop','On every channel, no model needed']],
  issues:[
   ['Audit hash-chain, redaction and export','core','M','Tamper detected in a test'],
   ['jarvisd sd_notify + WatchdogSec + StartLimit','daemon','S','Hung daemon restarted; crash loop capped'],
   ['cindro-watchdog script/timer (no LLM) with bounded restarts and alerts','pkg','M','Crash loop stops after N tries and alerts the phone'],
   ['cindro-backup: encrypted, manifest, off-host, secrets excluded','pkg','M','Verify passes; grep finds no tokens in the archive'],
   ['emergency.stop RPC on every channel without any model','daemon','S','Works with all providers down'],
  ]},
 E25: {
  now:['Restricted agent catalog proxmox-mcp tools_proxmox.py (:8799) has no power/create tools by design; the operator catalog tools_operator.py (:8800) can create VMs via pvesh behind the daemon operatorGate and a guarded_write deny backstop (proxmox_ops_operator.py ~119).','Inventory is root CLI only; VM scout, profiles, Pinged and mailbox exist (AGENTS.md); registerProxmoxMachine is called from exactly two places.','Machine status is just online/offline; no labels, groups, approved dirs or per-agent fleet grants.'],
  change:[['proxmox-mcp/proxmox_mcp/proxmox_ops.py','Read-only inventory through a PVE API token instead of root qm/pvesh'],['outpost-mcp/outpost_mcp/registry.py','Enrollment metadata: labels, purpose, domain, groups, approved directories'],['proxmox-mcp/packaging/*.service','Drop User=root where the API token suffices']],
  add:[['core fleet grants','Per-agent access to fleet groups (CI/dev/school/business/lab/production) evaluated by the policy engine']],
  issues:[
   ['Proxmox API-token inventory (read-only, no root CLI)','proxmox','M','Inventory works with a least-privilege token'],
   ['Explicit enrollment metadata in the Outpost registry; unenrolled machines get no tools','outpost','M','Unenrolled VM exposes nothing'],
   ['Per-agent fleet-group grants; routing by affinity, health and headroom','core','M','Production requires its own grant'],
   ['VM tools: scoped files/logs/metrics, service status, approved builds/tests; deploy only if granted; no auto-restart/resize beyond bounds','proxmox','M','Voidcraft restart asks'],
   ['Job leases and reconciliation; drain/maintenance states','core','M','No duplicate run after a disconnect'],
   ['R710 CI headroom: quotas, service profiles, deduplicated health alerts','proxmox','S','CI keeps its headroom'],
   ['Fleet views in Rack’s app and Settings','web','M','Drill-down per VM'],
  ]},
 E26: {
  now:['Nothing exists yet: no workspace registry, file broker, sync engine or worktrees.','core GitOps (GitOps.h) has QProcess wrappers for stage/revert/commit/openPr and a pathInside helper — reuse for the broker’s containment check.'],
  add:[['core/src/WorkspaceRegistry.cpp','Roots, owners, sharing, read/write, server path + per-device paths; native approval for new roots'],['core/src/FileBroker.cpp','Canonical paths, O_NOFOLLOW, symlink/traversal blocking'],['core/src/GitOps.cpp (extend)','git worktree add/remove per task'],['core/src/SyncManager.cpp','Drives Syncthing REST: GUI/API on 127.0.0.1 only, discovery and relays off, peers by tailnet IP, runs as user cindro']],
  issues:[
   ['WorkspaceRegistry with native approval for new roots or wider access','core','M','Agent cannot grant itself folders'],
   ['FileBroker: canonical paths, O_NOFOLLOW, traversal blocking; OS sandbox mounts for CLI workers','core','M','Path escape rejected'],
   ['Syncthing integration via SyncManager (loopback API, tailnet only, no public relay)','pkg','L','Offline edits catch up; conflicts keep both'],
   ['Per-root sync status and conflict review','core','M','No silent overwrite'],
   ['Default excludes (secrets, .env, vault/CLI auth, browser profiles, sockets, DBs, Cindro state, .git internals, caches)','core','S','Credential sync rejected'],
   ['Deletes/renames with retention and bulk-delete confirmation; sync is not backup','core','S','Bulk delete asks'],
   ['Phone virtual file browser for authorized roots','android','M','Preview/download/upload; no whole-phone replication'],
   ['Large/partial files and Linux↔Windows case/symlink/permission tests','pkg','M','Test matrix green'],
  ]},
 E27: {
  now:[
   'There is NO existing Outpost Claude supervisor: the Go agent handles only exec and screenshot; outpost-mcp tools_outpost.py has six tools (list_machines, pair_start, pair_status, exec, screenshot, revoke); no claude_session code anywhere. This epic is entirely new.',
   'The only Claude CLI driver is the server-side ClaudeBrain (core/src/ClaudeBrain.cpp ~164–237): claude -p --output-format stream-json --verbose, --session-id/--resume, --mcp-config --strict-mcp-config, --permission-mode, --disallowedTools; parser in C++ (ClaudeParser.cpp). Use it as the flag/schema reference; it must not run on the server under the new rule.',
   'agent_hub.py correlates request/response by req_id only — no streaming from agent to server.'],
  add:[
   ['outpost-agent/claude.go','Supervisor: spawn claude -p --output-format stream-json --session-id/--resume with an argv allow-list and no shell; cwd allow-list from ~/.config/outpost-agent/claude.json; git worktree per task; tail stream-json; messages claude_status/start/send/stop/interrupt/events{since}/diff'],
   ['outpost-mcp/outpost_mcp/tools_claude.py','claude_device_status, claude_session_start/list/status/send/events/diff/stop/interrupt/resume/result; advertised only while the agent is online and lend Claude Code is on'],
   ['outpost-mcp agent_hub.py','Streamed frames (claude_event) buffered per session with seq'],
   ['daemon claude.* RPCs + core session map','Durable follow-up queue, provider↔Cindro session map, reconcile on reconnect'],
   ['core assigned-issue watcher','GitHub issues assigned to the user in chosen repos → session with context pack'],
   ['scripts/claude_sessions_contract.py','Contract tests against the real CLI']],
  risks:['Headless -p with laptop credentials must be checked against current Claude Code terms and version; stream-json drifts between versions, so parse defensively.','A PTY mode can come later; stream mode first.'],
  issues:[
   ['outpost-agent claude supervisor: spawn without shell, argv/cwd allow-lists, worktree per task, headless (no window)','outpost','L','Cwd escape and flag injection rejected in tests'],
   ['Hub streaming frames + claude_session_* MCP tools (only operations the spike verified)','outpost','L','Contract tests pass against the real CLI'],
   ['Capability negotiation: claude --version, auth status, quota; advertised only when lend Claude Code is on','outpost','M','Lend off → start refused'],
   ['Daemon claude.* RPCs, durable follow-up queue, session map, reconcile on reconnect','daemon','L','Reconnect delivers queued follow-ups once; no duplicate session'],
   ['Server guard: only the pinned older Claude Code runs on the server; tasks needing newer Claude models go to the laptop; moving a Claude-only task to Codex needs approval','core','S','Guard test in CI'],
   ['Concurrency cap and queue; the next waiting issue starts when a slot frees','core','S','Cap test'],
   ['Assigned-issue watcher for chosen repos (e.g. the family business repo) with context pack','core','M','New assigned issue appears in the bot panel'],
   ['Panel “Claude Code on your laptop”: session cards with live CLI tail, assigned issues with Start; full-screen CLI with tabs, send and Stop (desktop, Android, web)','desktop','L','Same stream on every device'],
   ['CLI permission prompts become fingerprint approvals; results go through verification; nothing merges without the user','core','M','Merge requires approval'],
  ]},
 E41: {
  now:['Updater (core Updater.h, packaging/update.sh) does AppImage atomic rename with .old backup (Updater.cpp ~385–412), a Windows Inno installer and git pull + rebuild; it only checks ELF/MZ magic — no checksum, signature, provenance, preflight, DB backup, migration staging, smoke test or auto-rollback.','CI publishes no checksums (no sha256/cosign/attest in workflows).'],
  change:[['core/src/Updater.cpp releaseApply','Verify signed SHA256SUMS (minisign or cosign), snapshot the DB before swap, post-restart health probe, auto-revert to .old on failure'],['.github/workflows/linux-release.yml, windows build','Publish SHA256SUMS + signature']],
  issues:[
   ['Release checksums + signature in linux-release and the Windows build','ci','S','SHA256SUMS.sig attached to releases'],
   ['Updater: verify signature, pre-upgrade DB snapshot, health-probe rollback; maintenance windows; approval for high-impact upgrades','core','L','A failed upgrade reverts automatically'],
   ['Isolated restore test with connectors, outbound actions and schedules disabled; measured RPO/RTO','pkg','M','Numbers recorded'],
   ['Migration/failover: restore identities and checkpoints, re-pair devices, rotate credentials, reconcile workers, no split-brain','core','M','Clean-host restore test passes'],
   ['Disk pressure and crash-loop handling','pkg','S','Degrades gracefully'],
   ['Recovery UI: last backup, restore-test status, storage, release, health, incidents, protected manual backup/restore','desktop','M','Matches prototype Backups'],
   ['Agents can never rewrite their own enforcement layer or deploy unreviewed privilege changes','core','S','Guard test'],
   ['Guided export/import and recovery documentation','docs','S','Published'],
  ]},
});
/* ───────── Security, policy, approvals, vault, MCP, shadow ───────── */
Object.assign(BUILD_DETAIL, {
 E44: {m:'M1', t:'Close today’s bypass paths (before any policy work)', dirs:['019','022','024','039'], builds:'daemon ControlServer, computer-use policy.py/ask_bus.py, CodexBrain/ClaudeBrain',
  now:[
   'One control token, no actor identity: ControlServer accepts any WebSocket with ?token=<control_token> (~412); the token file (~/.config/jarvis/control_token, 0600) is also read by the computer-use engine (daemon_client.py ~24–40) and by anything a model runs in its native shell.',
   'Brains run with broad native powers: Codex danger-full-access + approval_policy="never" / --dangerously-bypass-approvals-and-sandbox whenever driveMcp is set (CodexBrain.cpp ~107–176); Claude with bypassPermissions (ControlServer.cpp ~2538/2547).',
   'So a model shell can call policy.set_default allow, policy.add, approval.respond, plan.approve, settings.set and hooks.add (HookStore runs sh -c unsandboxed = RCE); none of these handlers check the caller (handlePolicy* ~1443–1500, handlePlanApprove ~4823) and policy.* mutations are not audited.',
   'Trust-policy “ask” answers are files: policy.py gate() → ask_bus.ask() writes ~/.local/share/jarvis/questions/<qid>.json and polls <qid>.answer; the qid is predictable and free-text “yes/ok” counts as approval (ask_bus.py ~38–90, Bridge::answerQuestion ~3277). present_plan Approve & Build has the same weakness.',
   'The phone “biometric tier” is a label: DeviceServer::tierFor marks approval.respond/policy.*/auth.approve as biometric but no proof is ever checked.',
   'makeBrain injects the global real-screen engine for any profile=="coworker" session without a nested desk, including the transient sandbox_busy case — real-screen use without approval.'],
  change:[
   ['daemon/src/ControlServer.cpp handlers','Require an admin-capable client identity for policy.*, settings.set, hooks.*, plan.approve, approval.respond, phone.policy.*, mcp.add approve:true; audit every mutation with actor'],
   ['computer-use daemon_client.py + engine launch','Engine gets its own scoped token that can only call policy.decide, memory.* and similar; the admin token is never readable by model shells'],
   ['computer-use policy.py / ask_bus.py','Security asks go to the daemon approval registry; file answers accepted only for ask_user Q&A; no free-text affirmatives for approvals'],
   ['daemon/src/ControlServer.cpp makeBrain ~2479','No global real-screen engine without an explicit take_over approval (coworker and sandbox_busy paths)'],
   ['core/src/HookStore.cpp','Hooks run under PluginSandbox; hooks.add admin-only']],
  risks:['Until this lands any shell-capable brain can self-approve or rewrite policy, which would make E08–E10 hollow.','Fail-closed changes must not brick the user: recovery path and emergency stop ship alongside.'],
  issues:[
   ['Split admin vs engine tokens; model shells cannot read the admin token','daemon','L','Script holding the engine token gets forbidden on policy.*, settings.set, hooks.*, plan.approve, approval.respond'],
   ['Role checks + audit on every policy/settings/hooks/plan/phone-policy mutation','daemon','M','audit.list shows actor for each mutation'],
   ['Security asks go through the daemon approval registry, not files; no free-text approvals','cu','M','A forged .answer file cannot approve (test)'],
   ['Close the real-screen fallback without approval (coworker/sandbox_busy, Chrome side panel)','daemon','S','No global-engine injection without take_over approval'],
   ['Hooks sandboxed via PluginSandbox; hooks.add admin-only','core','M','Hook cannot write outside its allowed paths'],
   ['mcp.add / plugins.install approve:true requires a real approval (later a fingerprint proof)','daemon','S','Missing approval → needs_approval'],
  ]},
 E08: {
  now:[
   'core TrustPolicyStore: flat rules {tool glob, app glob, allow|ask|deny}, default allow, most-specific wins; evaluates tool name + focused app only (no args, actor, resource, revision). Real enforcement is computer-use policy.py; parity kept by core/tests/fixtures/trust_policy_vectors.json.',
   'policy.py install() wraps FastMCP call_tool with: _plan_mode_gate (fails closed) → gate() (trust rules + ask, 120 s timeout = deny) → _phone_gate → cmd_scan regex → _scan_tui_layout; logs to policy_log.jsonl (separate from AuditLog). It covers only the engine’s MCP tools — not Codex/Claude native tools, user MCP servers, plugins or Outpost.',
   'Proxmox operatorGate (ControlServer ~9656) has the richest rule format (match tool/verb/method/path/vmid, deny > ask > allow, “always” appends a standing rule) but blocks with a nested QEventLoop and only works for ApiBrain (Options.approveTool).',
   'Modes: agent_mode coworker/plan/build and permission_level low/medium/high are prompt-only except Plan Mode, which is enforced for MCP tools via plan.status and Claude --disallowedTools; Codex native tools are not blocked under driveMcp (asserted in codex_buildargs_test.cpp).',
   'Daemon approvals: m_pendingApprovals {random id, session, 10-min TTL} for takeover / inject (ApiBrain only) / proxmox-op; single-use, in memory; event carries only {approval_id, summary, risk} (Protocol.cpp ~215). No brain overrides Brain::respondApproval, so CLI-brain approvals do not exist.',
   'InjectionGuard (heuristic; blocks only ApiBrain turns) and ToolLoopGuard (3 soft / 5 hard repeats, after the fact).'],
  change:[
   ['core/src/TrustPolicyStore.cpp','Migrate v1 file to the v2 schema; keep a v1 reader and the shared vectors'],
   ['computer-use policy.py gate()','Call daemon policy.decide{session_id, tool, args, server}; fail closed for non-read tools when the daemon is unreachable; keep the plan-mode fast path'],
   ['daemon ControlServer::operatorGate','Re-implement on the shared engine (the proxmox rule format becomes a resource matcher); async wait instead of nested loop'],
   ['outpost-agent claude.go (laptop) + ControlServer makeBrain','Claude runs only on the laptop (claude-sessions): its blocking permission-prompt-tool / PreToolUse hook calls policy.decide before execution; server ClaudeBrain is refused (E03)'],
   ['core/src/CodexBrain.cpp','No danger-full-access on the host; native exec only inside the bot’s nested desktop or a sandbox (may need the E24 gateway first)']],
  add:[
   ['core/src/PolicyEngine.cpp','Pure decide(CanonicalAction, Context) → {decision, layer, rule_ids, policy_rev, action_hash, reason}; precedence platform/hard deny > mandatory ask > narrow allow (never broad shell) > classifier > fail-closed'],
   ['core/src/ActionCanon.cpp','RFC 8785 JCS canonicalization + SHA-256, shared C++/Python fixture'],
   ['Rule v2 schema','{id, rev, owner, layer, match{agent, actor_kind, server, tool, schema_hash, resource{kind, device, repo, path_glob, domain, account, vmid}, args{jsonpointer: glob}, destination, trust_domain}, scope session|task|standing, expires_at, created_by_proof}'],
   ['RPCs','policy.decide, policy.explain, policy.dry_run, policy.rev, approval.request (event), approval.list_pending, approval.revoke, grants.list/revoke']],
  risks:['policy.decide must be non-blocking in the daemon even though the engine calls it synchronously.','The Windows engine has no policy.py copy; Windows core copies must mirror new methods.'],
  issues:[
   ['PolicyEngine + rule v2 + precedence table test (migrate TrustPolicyStore v1 and operator rules)','core','L','decide() table test passes; v1 vectors still pass'],
   ['ActionCanon (JCS + SHA-256) with a shared C++/Python fixture','core','M','Identical hashes in both languages'],
   ['policy.py calls policy.decide; fail closed for non-read tools','cu','M','Daemon-down test denies writes'],
   ['Gate native CLI tools: Codex without danger-full-access on the server; Claude’s blocking hook lives in the laptop supervisor (E27)','core','L','Native Bash/exec denied before execution on both hosts'],
   ['Modes Read-only/Plan, Ask, Auto, custom scoped profile on top of the engine; no global bypass','core','M','Auto still asks on high impact'],
   ['Subagent grant = intersection; temporary grants expire; broad shell never a safe allow; cumulative/batch limits','core','M','Delegation and batch tests pass'],
   ['Approval binding (action hash, args, actor, nonce, expiry, policy rev); re-decide at execution; policy change rechecks pending (uses E05 ApprovalStore)','core','M','TOCTOU/substitution tests pass'],
   ['operatorGate on the shared engine, async (no nested QEventLoop)','daemon','M','Proxmox approvals unchanged for the user; loop not blocked'],
   ['Approval card content on all surfaces: plain why/what/target, exact diff or command, destinations, risk, safer options; once/task/standing/deny','desktop','M','Same card everywhere'],
   ['Policy Studio: matrix by agent/tool/VM/repo/path/domain, dry-run, explain, review/revoke grants','desktop','L','Dry-run explains the matched rule'],
   ['Negative test pack: injected tool output, confused deputy, path escape, schema change, lost connectivity, delegation, direct CLI bypass','core','M','Runs in CI'],
  ]},
 E09: {
  now:['None of it exists. Pieces to reuse: ApiBrain’s provider-agnostic HTTP loop, ModelCatalog/model.list discovery, session.set_goals (audited), the daemon ed25519 identity key in DeviceRegistry identity.key.','Scheduled jobs and the queue run stored prompts with whatever permissions the brain has; there is no standing-authorization record.'],
  add:[
   ['core/src/IntentEnvelope.cpp','{intent_id, user_text_hash, objective, actor, parent_intent, allowed_side_effects, bounds{repos, devices, domains, paths, budget}, standing_authorization_id, trigger, expires_at}; signed with the daemon identity; narrow() enforces child ⊆ parent'],
   ['core/src/SecurityJudge.cpp','One-shot adapter on ApiBrain’s HTTP client (no tools); input = envelope + rule ids + canonical action + provenance-labelled context; output {verdict, reason ≤200 chars, rule_ids, risk, uncertainty}; schema failure/timeout/stale rev → ask; cache keyed (action_hash, policy_rev, intent_id)'],
   ['core/src/Redactor.cpp','Redaction + egress check before any external judge call (shared with E28)'],
   ['core/src/ConstitutionStore.cpp','Owner, version, effective date, exceptions, expiry, hard|preference; edits need a fingerprint proof; changes bump policy_rev and recheck pending'],
   ['scripts/judge_eval.py + core/tests/fixtures/judge_cases.jsonl','Eval harness'],
   ['settings security_judge_profile','{provider, model, effort, fallback}; admin token only']],
  issues:[
   ['IntentEnvelope signed with the daemon identity; scheduler/queue jobs carry standing_authorization_id','core','M','Child cannot widen; unattended job without authorization → ask'],
   ['SecurityJudge adapter with redaction/egress and fail-closed handling','core','L','Invalid output or timeout → ask; secrets never in the payload'],
   ['ConstitutionStore: rules from chat proposal + fingerprint approval or settings; preferences vs hard rules; rollback; recheck pending','core','M','Agent edit rejected'],
   ['Judge profile selectable only by the user (admin token); no silent weaker fallback','core','S','Agent cannot change the judge'],
   ['Security Center decisions view: auto decision, reason, rule, actor, target, model/version, side-effect preview','desktop','M','Every decision explainable'],
   ['Judge eval harness + Voidcraft acceptance (logs/metrics allowed, unrelated VM shutdown denied, restart asks, credential export denied)','scripts','M','Report generated per candidate'],
  ]},
 E10: {
  now:[
   'Server push: DeviceServer::onSessionEvent (~1407–1440) FCM-pushes approval events with kind "approval" only to sockets subscribed to that session; Android JarvisNotifier routes only "approval_needed"/"auth" to the attention channel, so approvals land on the low-priority channel (bug). FcmSender is normally the LoggingFcmSender stub (no service account).',
   'Notifications have no Approve/Deny actions and no lock-screen flow; WebSocket (no-Firebase) delivery exists only for auth challenges (auth.challenge → JarvisConnectionService ~132 → ApproveScreen).',
   'Android Biometric.kt tries STRONG → WEAK → DEVICE_CREDENTIAL and returns true when the phone has no lock; no CryptoObject; Deny also asks for the fingerprint. DeviceIdentity is a Tink software Ed25519 seed in EncryptedSharedPreferences (handshake only, not user-auth bound).',
   'Server side: DeviceRegistry::verify (ed25519 via libsodium) and AuthChallengeStore (120 s lifecycle, unit-tested) exist; respondApprovalFor only checks the id in m_pendingApprovals; desktop Bridge::respondApproval, web and TUI execute approvals themselves.',
   'Desktop PIN: salted single SHA-256 (SettingsStore.cpp ~19–48), lockout held in memory (resets on restart); handleAuthRequest fails open when no phone is reachable.'],
  change:[
   ['android ui/util/Biometric.kt','authenticateWithCrypto(signature), STRONG only for approvals; remove WEAK and no-lock fail-open for approvals (keep lenient only for the app-open gate)'],
   ['android fcm/JarvisNotifier.kt','notifyApproval with Approve/Deny actions, VISIBILITY_PUBLIC with redacted public version, attention channel, group by approval_id; fix the "approval" kind'],
   ['android net/JarvisConnectionService.kt, DeviceClient.kt, Models.kt','Collect approval.request/approval.resolved; on reconnect call approval.pending and reconcile; cancel notifications when resolved'],
   ['android ui/chat/ChatScreen.kt, ui/auth/ApproveScreen.kt','Deny without biometric; scopes once/task/standing; ApproveScreen generalized into ApprovalSheet'],
   ['daemon DeviceServer.cpp','Broadcast approval.request to all authed devices; devApprovalRespond requires and verifies a proof'],
   ['daemon ControlServer::respondApprovalFor','Every approval (brain-issued included) goes through ApprovalStore; desktop/web/TUI approve = forward to phone'],
   ['core SettingsStore PIN','Argon2id (crypto_pwhash) with persisted lockout'],
   ['core/CMakeLists.txt + windows/CMakeLists.txt','Add OpenSSL for P-256 verification (libsodium has no P-256)']],
  add:[
   ['android security/ApprovalKey.kt','Two Keystore EC P-256 keys: K_bio (setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG), invalidated on new enrollment, StrongBox if present) and K_pin (DEVICE_CREDENTIAL); server learns the method from which key signed; attestation challenge = server nonce'],
   ['android approvals/ApprovalActivity.kt + ApprovalActionReceiver.kt','showWhenLocked + turnScreenOn; Deny straight from the shade; fingerprint success dismisses the keyguard'],
   ['core/src/ApprovalProof.cpp','Verify ECDSA P-256 over "cindro-approval-v1\\n"+JCS{approval_id, nonce, action_hash, policy_rev, expires_at, scope, method, device_id, daemon_fp}; reject forged, replayed, stale, relabelled'],
   ['core/src/RecoveryPin.cpp','Usable only when every approval key is revoked; 3 tries → 30-min lockout, persisted; every attempt an incident'],
   ['Protocol','device.approval_key.register{pub_bio, pub_cred, attestation}, event approval.request{approval_id, summary, risk, action, action_hash, nonce, expires_at, policy_rev, scopes, actor}, approval.pending, approval.respond{…, proof}, event approval.resolved{by_device}, estop.trigger'],
   ['scripts/approval_proof_check.py','Live smoke (extends auth_gate_check.py)']],
  risks:['Keystore user-auth parameters need API 30; minSdk is 26 → raise minSdk to 30 (no degraded approval path: the plan allows no relaxing).','Samsung often won’t show STRONG and DEVICE_CREDENTIAL in one prompt — hence two keys and two prompts.','Android 14/15 limit dataSync foreground services (~6 h/24 h on API 35) and background starts; the no-Firebase WebSocket path needs a battery-exemption step and a connectedDevice/remoteMessaging justification (ADR measures delivery latency in Doze; Firebase is not a dependency).'],
  issues:[
   ['Keystore approval keys (fingerprint key + device-PIN key) with attestation enrolment at pairing','android','L','Keys non-exportable; server knows the method from the key id'],
   ['Signer in Biometric.kt (CryptoObject, STRONG only, no fail-open)','android','M','Approval impossible without class 3 biometrics or the device PIN key'],
   ['ApprovalProof verifier (P-256 via OpenSSL in core and windows CMake); nonce/replay/relabel/stale rejection; re-decide before execution','core','M','Unit tests reject every bad proof'],
   ['approval.request to all authed devices over the WebSocket; approval.pending on reconnect; approval.resolved makes other prompts stale','daemon','M','Offline phone gets it exactly once on reconnect'],
   ['Actionable heads-up + lock-screen ApprovalActivity; Deny without biometric; fix the "approval" channel bug','android','M','Approve from the shade and the lock screen on the user’s phone'],
   ['Desktop/web/TUI Approve forwards to the phone (waiting state, resend); no local execution path remains','desktop','M','Clients never execute approvals'],
   ['approval.respond without a valid proof is rejected on every channel; voice never approves','daemon','S','Test passes'],
   ['Recovery PIN (Argon2id, 3 tries / 30 min persisted, incident) + estop.trigger without fingerprint','core','M','Lockout survives restart; stop works with no phone'],
   ['Raise minSdk to 30 for the approval path (S25+, private install)','android','S','build.gradle minSdk 30'],
   ['No setting relaxes fingerprint-for-every-approval','core','S','Test asserts no such toggle'],
   ['approval_proof_check.py live smoke','scripts','S','Passes against a live jarvisd'],
  ]},
 E11: {
  now:['core AuditLog: SQLite audit {ts, tool, ok, risk, summary, session_id, remote}; not append-only, no chain, no actor/policy rev. Audit is split across AuditLog, policy_log.jsonl (engine) and outpost-mcp audit.py.','Only partial stops exist: session.cancel, take_over.cancel, devices.revoke (self-only from phone), abortOperatorApprovals, the phone-policy deny. No global stop, no trust domains.'],
  add:[['core/src/TrustDomainStore.cpp','personal/school/business/lab/production; every agent, device, MCP server, repo and vault entry tagged; cross-domain denied by default'],['core/src/KillSwitch.cpp','Scopes agent/device/tool/domain/global: cancel sessions, kill process trees, stop sandboxed plugins, revoke grants, disconnect device/Outpost sessions, persist estopped flag checked first by policy.decide, reconcile and report'],['AuditLog v2 + audit.ingest','actor, action_hash, policy_rev, decision_layer, rule_ids, evidence_ref, prev_hash/row_hash; ingest policy_log.jsonl and Outpost logs; export']],
  issues:[
   ['TrustDomainStore + domain tagging of agents, devices, MCP servers, repos, vault entries','core','L','Cross-domain access denied by default'],
   ['KillSwitch with real reconciliation; estopped flag checked first','daemon','M','Stop-all leaves no process, plugin or session running'],
   ['AuditLog v2 hash chain + ingest of policy_log.jsonl and Outpost audit','core','M','verify_chain passes; tamper detected'],
   ['Incident view (desktop ActivityPage, web, Android): denied actions, stale permissions, unusual usage, connector changes, recovery-PIN events','desktop','M','Incidents link to evidence'],
   ['Dry-run and pre-change snapshots for risky operations','core','S','Dry-run available on risky tools'],
   ['Policy administration outside agent authority (agents get read-only policy views)','core','S','Agent write → forbidden'],
  ]},
 E12: {
  now:['No vault, autofill or credential broker exists (the only “vault” hit is a test). SecretCipher encrypts secrets.json (DPAPI / Secret Service, plaintext 0600 fallback) for API keys and MCP bearers, which are resolved into stdio MCP env (resolveConnectorEnv ~2763) and Claude’s --mcp-config temp file — readable by the model’s native shell.','browser_eval (arbitrary JS) and browser_cdp (raw CDP) are exposed to the model (tools_browser.py ~194, 212); browser tools are served by the user’s real Chrome extension over ws://127.0.0.1:8794/ws/extension (one connection, newest wins); per-session engines have no browser bridge and no CDP browser.','apps.py _isolate_browser_argv forces --user-data-dir=agent/<sid>/chrome (never cleaned up); there is no profile store, lock or trust-domain binding.'],
  add:[['core/src/VaultStore.cpp (per ADR)','Integrated audited manager or libsodium secretbox with the key held through SecretCipher'],['computer-use vault_broker.py','login(origin) returns only success/failure; fills over a trusted CDP channel in an isolated profile where agent eval/cdp/snapshot/devtools are blocked; origin binding; new-domain approval'],['core/src/BrowserProfileStore.cpp','{id, botId, trustDomain, grants, lockHolder}; persisted'],['screen.py / clipboard.py redaction hooks','No secrets in frames, screenshots, clipboard, logs']],
  issues:[
   ['VaultStore per ADR (encrypted at rest, key recovery documented)','core','M','Encrypted; recovery tested'],
   ['Vault broker: origin-bound fill, model-blind; block browser_eval/cdp/snapshot on vault-bound profiles','cu','L','Agent can log in, never read the password'],
   ['Secret redaction in tool output, logs, frames, screenshots and clipboard','cu','M','Leak tests pass'],
   ['Move MCP bearers/env secrets out of model-readable temp files and env (via the E24 gateway)','core','M','Model shell cannot read bearers'],
   ['BrowserProfileStore: bot + trust domain, grants, profile lock; migrate and clean up agent/<sid>/chrome','core','M','Unshared profile refused, shared works; no leaked profiles'],
   ['New-domain approval; prefer OAuth/passkeys','core','S','First use of a domain asks'],
  ]},
 E24: {
  now:['core McpRegistry: SQLite rows {id, name, transport, endpoint, token, enabled, builtin, risk, env}; test()/callTool() over http and stdio; generates Codex (-c mcp_servers.*, isolated CODEX_HOME) and Claude (--strict-mcp-config) configs; mcp.cli_* imports CLI servers.','OsvAdvisory checks npx/uvx endpoints for MAL-* advisories on mcp.add, fails open offline; approve:true overrides with no proof (~5229).','PluginSigner (ed25519 manifests, plugin_keys.json), PluginRegistry and PluginSandbox (systemd-run with ProtectHome/ProtectSystem, ReadWritePaths, PrivateNetwork; Windows copy returns isSandboxed=false) exist — but mcp.add stdio servers are not sandboxed; the CLIs launch them directly with bearers.','jarvis-mcp (:8797) exposes memory/skill tools to external Claude/Codex with one global bearer, bound on 0.0.0.0, not session-scoped.'],
  add:[['core/src/McpGateway.cpp','One Streamable-HTTP MCP endpoint per session that the CLIs see instead of N servers; per-session audience-bound token; tools/list filtered by grant; tools/call = canonicalize → policy.decide → upstream (bearer injected server-side) → redact → audit'],['McpToolPin table','(server_id, tool, schema_hash, version, approved_at); changed hash quarantines the tool'],['mcp.studio.* RPCs','Wizard, OAuth, test, schemas, access matrix, health/latency, audit, revoke, permission preview']],
  issues:[
   ['McpGateway per-session proxy; agents see only granted tools; bearers stay server-side','core','L','Agent sees only granted tools; bearers never reach the CLI'],
   ['Tool/schema pinning and quarantine on change; approval for privilege expansion','core','M','Changed schema quarantined'],
   ['Every stdio upstream launched under PluginSandbox (mcp.add included)','core','M','Escape test fails'],
   ['Remote transport: TLS, audience-bound tokens, no token passthrough, SSRF/egress controls, confused-deputy prevention; fail closed','core','M','Security tests pass'],
   ['jarvis-mcp session-scoped tokens with agent/repo scope (reverse MCP for laptop Claude Code)','outpost','M','A repo-A token cannot read repo-B data'],
   ['Generated Codex/Claude configs point at the gateway; execution records carry policy rev + skill version','core','M','Same tools in both CLIs, through the gateway'],
   ['MCP Studio UI (desktop/web/Android)','desktop','L','Matches the prototype MCP settings'],
   ['Outpost exec goes through policy (no full trust by default)','outpost','M','Unallowed command denied'],
  ]},
 E38: {
  now:['Nothing exists. Agents come from core AgentStore (agents.create/dispatch); skill curation (sweepStaleSkills) is the only lifecycle automation.'],
  add:[['core/src/AgentStageStore.cpp','observe/recommend/supervised/scoped; only an admin call with a fingerprint proof changes it'],['policy.decide hook','Observe/recommend stages turn every non-read into a proposal record and never execute'],['core/src/ShadowReplay.cpp','Replays sanitized approvals/audit rows + synthetic + adversarial cases through a candidate PolicyEngine/SecurityJudge; false allow/block, latency, cost, disagreements'],['Action envelope flag simulated','Every executor rejects it']],
  issues:[
   ['AgentStageStore; stage changes only by the user with a proof','core','M','No self-promotion'],
   ['Proposal-only execution for observe/recommend stages','core','M','Observe agent provably writes nothing'],
   ['Record proposals, decisions and outcomes → suggested rules/skills (approval required)','core','M','Suggestions only'],
   ['ShadowReplay harness with promotion and rollback','core','L','Disagreement report; explicit promote'],
   ['simulated flag rejected by every executor (incl. a generated app trying)','core','S','Test passes'],
   ['Apprenticeship UI: stage, scope, feedback, evaluation report, promote/revoke','desktop','M','Matches the prototype Cipher app'],
  ]},
});

/* ───────── Agents, tasks, scheduler, models, modes, verification, objectives, events, App Engine ───────── */
Object.assign(BUILD_DETAIL, {
 E06: {
  now:[
   'Four separate task concepts, none a real fabric: (a) KanbanStore work_queue (core/src/KanbanStore.cpp ~140) — the only one that executes; (b) Contract C tasks table (SessionStore.cpp ~226) written by DeviceServer devTaskQueue (~1057) but never run, so the Android task.queue button is effectively broken; (c) proxmoxop.tasks_* JSON todo file; (d) model TODOs as per-session JSON (tools_todo.py).',
   'Dispatcher tickWorkQueue (ControlServer ~8116, every 5 s): “heartbeat” = worker session row exists; kMaxQueueWorkers=2, kQueueStaleMs=3 min; reclaimStale(0) at boot re-runs items from scratch in a new session (no checkpoint, duplicate side effects possible); workers are top-level “Queue: …” sessions that clutter lists.',
   'queue.* RPCs exist (~8024) with UI only in the legacy TUI; not on the device channel. No schema version table: migrations are ad-hoc ALTER TABLE with duplicate-column errors ignored.'],
  change:[
   ['core/src/KanbanStore.cpp → TaskStore','Add type[user|agent|side_effect], spec_json, device_affinity, lease_owner, lease_until, attempt, checkpoint_json, idempotency_key UNIQUE, deadline, budget_json, objective_id, worktree; task_deps table; keep queue.* as aliases'],
   ['daemon tickWorkQueue','Lease renewal driven by brain events; reclaim resumes from checkpoint in the same session/thread (resumeThreadId) instead of a fresh session'],
   ['daemon DeviceServer devTaskQueue','Enqueue into TaskStore; deprecate the orphaned tasks table'],
   ['daemon createSession for workers','parentSessionId = the owning agent’s standing session so workers leave the roster']],
  add:[['core/src/SchemaMigrator.cpp','schema_version table + ordered migration steps for jarvis.db'],['core/src/TaskRouter.cpp','Pure route(spec, devices, lends) → server_desktop | laptop | real_screen | queue_until_online, with reason; claude-only → laptop or queue, never server'],['core/src/WorktreeManager.cpp','git worktree add/remove + lock table'],['RPCs task.*','create/get/list/hold/resume/retry/reassign/cancel/deps/audit (device-exposed with tiers)']],
  risks:['Unifying four task concepts touches Android task.queue, TUI queue.*, the Proxmox dashboard proxmoxop.tasks_* and TODO widgets — keep aliases for a release.'],
  issues:[
   ['Schema version table and migration runner for jarvis.db','core','S','All stores migrate through versioned steps'],
   ['TaskStore: typed spec, deps, idempotency key, leases, checkpoints (evolved from KanbanStore)','core','L','Killed worker resumes with no duplicate side effects'],
   ['Event-driven lease heartbeat; reclaim resumes the same session/thread','daemon','M','Reclaim test shows the same thread_id'],
   ['TaskRouter (pure) with laptop-only Claude rule, lend settings and offline queueing','core','M','Prototype routeWork cases pass'],
   ['WorktreeManager with locks','core','M','Two tasks cannot take the same worktree'],
   ['Execute or retire orphaned Contract C task.queue rows (phone queue works)','daemon','S','Phone-queued task runs once through TaskStore'],
   ['Worker sessions parented to the agent’s standing session','daemon','S','Roster shows only permanent bots'],
   ['Runaway-delegation guard: spawn caps, depth 1 for workers, no recursive promotion','daemon','S','Recursive spawn refused'],
   ['Separate user tasks, agent tasks and external side effects','core','S','Type visible in API and UI'],
   ['Tasks view on desktop, web and Android; task.* on the device channel with tiers','desktop','M','Hold/retry/reassign call the real API'],
  ]},
 E13: {
  now:[
   'core AgentStore: AGENT.md files under ~/.local/share/jarvis/agents/<slug>/; identity is the slug, only identity field is color; no permanent/temporary flag, memory, workspace or schedule binding; mirrors to ~/.claude/agents (must stop on the server).',
   'agents.dispatch → handleAgentsDispatch (~7181) → createSession(parentSessionId, agent); guesses a parent if none; wake via in-memory m_subagentPendingWake → wakeParentForSubagent (~3430) as a [SUBAGENT DONE] turn; no spawn caps, depth limits or budget inheritance (plan-mode inheritance exists).',
   'Lost on restart: m_subagentPendingWake, m_pendingTurns (queued follow-ups), m_selfPlanModeSessions, m_planApprovedSessions, m_queueItemBySession — no foundation for durable inboxes.',
   'No bot identity (face/body/personality/pins/executive) anywhere; sessions.agent holds a free-text name.'],
  change:[
   ['core AgentStore','Add id (ULID), kind executive|specialist|worker-template, parent_agent_id, identity{name, body, colour, personality}, memory_scope, workspace_root, profile_ref, trust_domain; slug stays as alias; no ~/.claude/agents mirror in server mode'],
   ['sessions table','agent_id + role standing|worker|chat'],
   ['daemon handleAgentsDispatch','max depth 1 for workers, per-parent concurrency caps, inherited budget/permission scope'],
   ['daemon m_subagentPendingWake, m_pendingTurns','Persist into the inbox table']],
  add:[['core/src/AgentInbox.cpp','agent_messages(id, to_agent, from, thread, kind msg|status|escalation|deferral|result, body, dedupe_key UNIQUE, state queued|delivered|acked); delivery = inject into the standing session via sendToSession; RPCs inbox.send/list/ack/threads; model tools inbox_send/inbox_read; ACL table agent_links'],['core/src/PriorityLedger.cpp','priority_holds(requester, target, scope, until, reason) + ledger.* RPCs'],['RPCs bots.list/get, bots.identity.set','Face spec + state per bot for every surface'],['Tool-call human label','ToolLabeler in core adds a label to Contract B tool_call (“Checking your schedule”) so Simple mode never invents text']],
  issues:[
   ['Bot identity: stable IDs, kind, body/colour/personality, profile ref in AgentStore; sessions.agent_id; executive entry','core','M','Rename keeps history linked; bots.list returns faces'],
   ['Executive creates permanent specialists (approval); specialists spawn temporary workers only; archive lifecycle','core','M','No recursive promotion'],
   ['AgentInbox with ack/dedupe; persist subagent wakes and pending turns','core','L','Restart delivers exactly once'],
   ['Agent-to-agent messaging with scoped ACLs; escalation messages','core','M','Unlinked agents cannot message each other'],
   ['PriorityLedger + deferral message kind','core','M','Deferral visible to both bots'],
   ['Standing session per permanent bot; user messages any specialist directly','daemon','S','Each bot has one canonical chat'],
   ['ToolLabeler: human activity label on every tool_call event','core','M','Every built-in tool maps; unknown tools fall back to the name'],
   ['Workers hidden from roster but visible in Detailed','desktop','S','Matches the prototype'],
   ['Specialist proposals from the life interview','core','S','Used by onboarding'],
  ]},
 E14: {
  now:[
   'ModelCatalog.cpp (61 lines) merges `codex debug models --bundled` and Anthropic /v1/models; handleModelList (~2349) has a TTL cache, coerceModelForBrain, firstModelForBrain. Claude discovery reads OAuth tokens from the server’s claudeConfigDir — must move to a laptop-advertised capability.',
   'Effort is hardcoded: Claude --effort xhigh (ClaudeBrain.cpp ~176), Codex model_reasoning_effort="high" (CodexBrain.cpp ~185). Settings: default_brain/default_model, claude_account pro|max.',
   'ApiBrain: provider list, credential pool rotation on 429, maxBackoffRetries; tools disabled for anthropic (ApiBrain.cpp ~129).',
   'Usage events are emitted by all three parsers and stored as session events but nothing aggregates them; ClaudeParser ignores rate_limit_event (~163).'],
  change:[['CodexBrain/ApiBrain Options; claude-sessions start args','effort option (defaults = current values); Claude effort passed through claude-sessions on the laptop'],['core/src/ClaudeParser.cpp','Map rate_limit_event → RateLimit{resetsAt, source=reported}'],['daemon onBrainEvent','Write usage rows'],['core/src/ModelCatalog.cpp','Structured entries {id, provider, efforts, vision, tools, source, fetched_at}']],
  add:[['core/src/ProfileStore.cpp','profiles(role_key, provider, model, effort, ctx_budget, concurrency, timeout_s, device_affinity, auth_ref, fallback); role keys executive, agent:<id>, worker.default, coding, review, classifier, escalation, memory, stt, tts; makeBrain resolves session → agent profile → role default'],['core/src/UsageLedger.cpp','usage(ts, provider, account, model, host, session, agent, task, in/out tokens, cost_est, source reported|estimated|unavailable, rate_limit_reset)'],['core/src/AdmissionController.cpp','Pure admit(request{priority, class interactive|urgent|security|background}, state) with a reserved interactive slot; used by queue, scheduler and rules'],['RPCs','profile.get/set/test, usage.summary/by_agent/by_task, capacity.reservations.*, admission.queue']],
  issues:[
   ['ProfileStore + makeBrain resolution; effort option replaces hardcoded values','core','M','Switching a provider keeps agent_id, memory, apps and history'],
   ['Structured ModelCatalog capabilities; Claude catalog from the laptop capability, not server credentials','core','S','Unsupported combinations flagged'],
   ['UsageLedger from Usage events; parse rate_limit_event','core','M','Rows labelled reported/estimated/unavailable'],
   ['AdmissionController wired into queue, scheduler and rules','core','L','Quota test keeps the interactive slot'],
   ['Limits: per-provider/agent caps, Claude concurrency cap, budgets, approved fallbacks only; never a weaker judge','core','M','No unauthorized paid fallback'],
   ['ApiBrain anthropic tool loop or explicit chat-only capability flag','core','M','A profile cannot silently lose tools'],
   ['Intelligence Resource Center UI (desktop/web/Android)','desktop','M','Matches prototype Usage settings'],
  ]},
 E15: {
  now:[
   'Scheduler (core Scheduler.cpp): schedules table; CronSpec Interval, DailyAt, 5-field Cron, Webhook; server local time only, no user time zone, no one-shot; ticks every 15 s; tick() fires before persistRunTimes (crash re-fires); overdue jobs fire once however stale (a 6:58 briefing at 3 pm).',
   'fireScheduledJob (~8237) creates a new session every fire (fragments awareness) and pushes “Scheduled task started” (~8270) — the spam 002 forbids.',
   'DeviceServer::onSessionEvent (~1395) pushes “Task done” on every non-cancelled final from any session; NotifyService is notify-send on the desktop host; FcmSender is a stub without a service account.',
   'buildTodayDigest (~7320, skills.today, TodayBriefing.qml) summarizes recent sessions and memories only — no calendar, CI or capacity. No quiet hours, time zone or briefing settings; wake_notify is prompt-only.',
   'Webhook ingestion lives in computer-use tools_workflows.py (~225): bearer/token check then schedule.run_now — the body is discarded, GitHub X-Hub-Signature-256 is not verified, no delivery dedupe. No GitHub API client and no daemon-side calendar/mail reading (Google connectors are brain-only stdio MCPs).'],
  change:[['core Scheduler','tz column (IANA), Once and DailyAt@tz kinds, catchup_policy (skip/once/within N), persist last_run before firing with idempotency key (id, scheduled_ts)'],['daemon fireScheduledJob','Route into the target bot’s standing session/inbox; drop the unconditional “started” push'],['daemon DeviceServer onSessionEvent','No per-final pushes; everything through NotificationRouter; exclude child/queue/schedule sessions by default'],['computer-use tools_workflows.py','Forward body + headers to daemon events.ingest (size cap), per-source HMAC, delivery-id dedupe']],
  add:[['core/src/NotificationRouter.cpp','urgency × mode × quiet hours, aggregation window, digest queue; notifications(id, agent, kind, urgency, dedupe_key, payload, state, deliver_after); notify.list/ack/rules.*; device frame notify.event replayed on reconnect'],['core/src/BriefingBuilder.cpp','Collectors: calendar, CI, overnight outcomes, approvals, objectives, capacity; briefings history; briefing.list/get/run_now; checkin.create/list/update/remove'],['core GitHub + calendar pollers','Daemon-held OAuth (refresh tokens already in secrets.json) for calendar; GitHub check-runs, PRs, assigned issues']],
  issues:[
   ['Stop “Scheduled task started” and per-final “Task done” pushes for child/queue/schedule sessions','daemon','S','20 background finals → 0 pushes'],
   ['Scheduler fire-once: persist before firing, idempotency key, catch-up policy','core','S','Crash-between test produces no double fire'],
   ['IANA time zone + Once kind in schedules','core','M','DST tests pass; one-off check-in fires once'],
   ['Schedules target a bot’s standing session instead of a new session','daemon','S','Ten check-ins share one session'],
   ['NotificationRouter with urgency rules, aggregation, digest, notify.event frame replayed on reconnect','core','L','Offline phone receives the briefing on reconnect'],
   ['BriefingBuilder + briefing history + briefing.*/checkin.* RPCs','core','M','Fires on the server with the laptop off and reaches the phone'],
   ['EventBus core with cursors and replay (moved earlier from E39 so briefings and replanning can use it)','core','M','Replay is idempotent'],
   ['events.ingest with GitHub HMAC and delivery-id dedupe (moved from computer-use)','daemon','M','Duplicate delivery ignored; bad signature 401'],
   ['One GitHub poller (check-runs, PRs, assigned issues) via the connector broker — shared by briefings, E27 and E39','core','M','New assigned issue becomes one event'],
   ['Calendar poller using the existing Google OAuth secrets','core','M','Calendar change becomes a normalized event'],
   ['Command center (live milestones, active work, blockers) and evening recap/tomorrow prep workflows','desktop','M','Driven by real events'],
   ['Executive skill/memory proposals go to a review queue (no direct writes)','core','S','Proposal needs approval'],
  ]},
 E17: {
  now:['agent_mode (plan/build/coworker) and wake_notify are prompt-only behaviour settings (SettingsStore.h ~148–167), not personal modes; no time zone or quiet hours exist.'],
  add:[['core/src/ModeStore.cpp + ModeResolver','modes(name, channels, urgency_threshold, quiet_hours, digest, budgets, layout_preset, cadence) and mode_rules(manual|schedule|calendar|signal, priority, expiry); precedence manual > rule > suggestion, hysteresis, IANA tz/DST; output feeds only NotificationRouter, AdmissionController and UI'],['RPCs','mode.list/get_active/set_override/clear_override/rules.*, event mode.changed']],
  issues:[
   ['ModeStore + ModeResolver (precedence, expiry, hysteresis, time zones)','core','M','Overlapping events do not flap'],
   ['Modes never touch TrustPolicyStore (policy-hash unit test)','core','S','Policy hash identical across modes'],
   ['Return to normal flushes one consolidated backlog','core','S','No burst of old notifications'],
   ['Active-mode indicator with reason, next transition and override on every surface','desktop','M','Desktop, web, Android'],
  ]},
 E30: {
  now:['A queue item resolves done the moment its turn ends using only subagentSummary (~3556) — no criteria or evidence. Recovery = ToolLoopGuard, Python selfheal.run and ApiBrain 429 backoff.'],
  change:[['daemon onTurnFinished (~3482)','Queue/task workers go to verifying, not done']],
  add:[['core/src/Verifier.cpp','Adapter interface verify(task, criterion) → {state, evidence}; first adapters: dev (diff present, test exit code, GitHub check-runs), files (exists/hash); criteria and failures tables'],['core/src/RecoveryPolicy.cpp','max attempts, backoff, budget, transient vs deterministic vs unsafe, irreversible → escalate']],
  issues:[
   ['Acceptance criteria required before execution; completion → verifying','core','M','Claimed ≠ done'],
   ['Verifier framework + dev and files adapters','core','L','Missing tests keep the task blocked'],
   ['More adapters: UI (browser/responsive/a11y), scheduling, research, infrastructure, skills, communications, live Minecraft','core','L','Each adapter has fixtures'],
   ['Failure records + RecoveryPolicy with idempotency and no blind replay','core','M','Repeated failure escalates'],
   ['Verification UI: per criterion, evidence, re-verify, accept as unverified (explicit, retained)','desktop','M','Matches prototype task rows'],
  ]},
 E31: {
  now:['No objective model exists. Nearest: work_queue.parent_item_id (decomposition), sessions.goals (free text), memory graph links.'],
  add:[['core/src/ObjectiveStore.cpp','objectives(owner, title, priority, deadline, tz, constraints, criteria, state, locked, rev, source), objective_revisions, deps(from, to, hard|soft) with DFS cycle check, milestones(weight, criteria, needs_user, verified_at); progress = verified milestone weights or null'],['core/src/CapacityForecaster.cpp','Pure: calendar blocks + p50/p90 estimates → per-day load, at-risk deadlines'],['RPCs','objective.*, deps.*, capacity.forecast, plan.proposal.*; replan via event-bus subscription']],
  issues:[
   ['ObjectiveStore with cycle-checked dependency graph and revisions','core','M','Cycle rejected'],
   ['Milestones with criteria and “needs you personally”','core','S','No AI substitution for personal work'],
   ['Replanning on events; locked commitments kept; external changes only proposed','core','M','Deadline change recalculates'],
   ['CapacityForecaster (pure, unit-tested); progress null when unverified','core','L','At-risk deadline flagged'],
   ['Plans UI: objectives, graph, tasks, capacity, proposals to approve (desktop, web, Android)','desktop','M','Matches prototype Plans'],
   ['Typed objective/task API for agents, apps and CLI sessions','core','S','Used by the App SDK'],
  ]},
 E39: {
  now:['“Workflows” are schedules rows with target_ref, report_thread and webhook_token; HookStore fire points (SessionStart, UserPromptSubmit, Pre/PostToolUse, Stop, SubagentStop, Notification) are observational sh -c hooks; polling precedents: pollProxmoxMailboxes (5 min, dedupe file) and Proxmox Pinged rules. UIs: web workflows.tsx/schedules.tsx, desktop SchedulesPage.qml, legacy TUI.'],
  add:[['core/src/EventBus.cpp','events_in(id, source, type, object_ref, occurred_at, received_at, dedupe_key UNIQUE, payload, sig_ok) + cursors(consumer, last_id); Scheduler becomes one source'],['core/src/RuleEngine.cpp','rules(version, match, action notify|enqueue_task|wake_agent|deterministic_op, cooldown, aggregate_window, budget, enabled), rule_runs; recursion guard on cause chains'],['RPCs','events.list/replay/ingest, rules.*, rules.test{recorded|synthetic} dry run → proposed side effects']],
  issues:[
   ['RuleEngine: notify / enqueue / wake / deterministic op; data never grants permissions; no arbitrary shell','core','M','Policy checked per action'],
   ['Storm and recursion protection: cooldown, aggregation, correlation, budgets','core','S','Storm test passes'],
   ['Automation Studio: conversational or visual, test on recorded/synthetic events, preview side effects, versioned publish, pause/rollback, history','desktop','L','Matches prototype Automations'],
   ['DeviceServer denylist covers rules/events/task/profile writes','daemon','S','Phone cannot run deterministic ops'],
  ]},
 E32: {
  now:[
   'No App Engine exists. Apps today are the widget DSL (WidgetRenderer.qml / web WidgetRenderer.tsx / tui widgets, docs/WIDGETS_CANVAS.md) with WidgetLeaseRegistry viewer leases — keep for inline cards. core UiManifest is a surface manifest (pages, commands, settings sections) consumed only by tui/, not the widget DSL.',
   'The desktop does not link QtWebEngine (BrowserPage.qml: “We do NOT embed QtWebEngine”) — hosting real apps on desktop is a new dependency for both desktop/ and windows/ builds.',
   'Codex runs workspace-write but is forced to danger-full-access whenever MCP is injected (CodexBrain.cpp ~109–115); no worktree or app-project concept. The web dashboard keeps the control token in localStorage, so generated apps must never share its origin.'],
  add:[['core/src/AppEngine.cpp','apps(id, owner_agent_id, version, source_dir, build_dir, manifest, state, last_good_version); build pipeline as TaskStore task type app_build run by a Codex worker without MCP injection (narrow sandbox)'],['App static server + broker','Separate origin from the dashboard; per-app short-lived scoped sessions; SDK calls go through policy.decide'],['desktop AppHost.qml (QtWebEngine), web AppFrame.tsx, Android AppWebView','Sandboxed isolated origins, no Cindro cookies/storage'],['RPCs','apps.list/get/versions/rollback/detach, app.build events (code stream, stages, preview)']],
  risks:['QtWebEngine adds size to AppImage/Flatpak/winget and needs its own sandbox review.','Windows builds glob desktop/qml non-recursively — new QML must stay flat or windows/CMakeLists.txt must change.'],
  issues:[
   ['Implement AppHost with QtWebEngine embedded (decided: DECISIONS.md E00.08) on desktop + windows build: sandbox flags, packaging size','desktop','M','Sandboxed origin loads; size measured'],
   ['AppEngine project store + app_build task (Codex worker without MCP); lifecycle plan → code → isolated build → tests 390/1280 → dependency scan → manifest validation → preview → immutable publish → rollback','core','L','Failed test keeps the last good version live'],
   ['Manifest: IDs, version, routes, capability requests, exported summary widgets, backend needs; validated server-side, never grants','core','M','Manifest cannot widen scope'],
   ['Static app server on its own origin + per-app scoped sessions; CSP; no access to dashboard token/cookies','web','L','Sandbox escape tests'],
   ['App SDK + data/action broker through policy.decide; deep links; shared summaries; app-to-agent messages','web','L','Actions report real outcomes'],
   ['Optional isolated Node backend per app (container, limits, no host sockets/credentials)','core','M','Only when needed'],
   ['Change by conversation, layout proposals previewed, pinned elements kept, versions/rollback/detach','core','M','Matches prototype version menu'],
   ['First-run builds: every hired bot and the executive plan and build v1 live in the setup chat','core','M','Every bot has its own app after setup'],
   ['Where apps appear: Home gallery (opens big), panel “Its app”, bot page','desktop','M','Same app, same version everywhere'],
   ['Android home-screen (Glance) summary widgets exported by apps','android','M','One canonical owner per widget'],
   ['Domain apps v1: Forge dev control room (PR → diff → CI logs → actions), Sage study desk, Brief trial prep, Cipher cyber range, Ledger books, Rack fleet, executive Today','web','L','Deep drill-down acceptance passes'],
   ['Keep the widget DSL (WidgetRenderer + WidgetLeaseRegistry) for inline chat cards and simple widgets','core','S','Hybrid retained'],
  ]},
});

/* ───────── Memory, engineering memory, skills, search, graph, dreaming ───────── */
Object.assign(BUILD_DETAIL, {
 E16: {
  now:[
   'core MemoryStore: one flat SQLite+FTS5 store in jarvis.db — memories(id, text, tags, created, updated, scope global|project|agent, entity_ref), memories_fts (manually synced), entities, memory_links (MemoryStore.cpp migrate ~219–282). search() bm25 with LIKE fallback; prefetch(q, k=6) with agent round-robin and graph expansion; renderPromptBlock().',
   'There is no MemoryProvider abstraction: the Hermes hooks (docs/HERMES_FEATURES.md) are hand-wired in ControlServer. prefetchMemoryBlock (~2876) prepends the memory block to the user text on every turn for every brain — for resumed Claude/Codex sessions this piles up inside the CLI history every turn. syncTurnMemory (~3093) only saves on “remember that…” cues; firePostTurnReview (~3594, opt-in) sends the last 10 turns to Mistral cloud and writes memories directly with no dedupe.',
   'Tier 1 only in ApiBrain: estimateHistoryTokens = bytes/4 (~425), compressHistory(keepTail=8) into a [CONTEXT DIGEST] (~551, off by default via api_context_max_tokens=0); ApiBrain history is lost on daemon restart (resumeSessionId TODO, ApiBrain.h ~110). Usage events are never summed; ModelCatalog has no context windows.',
   'Bugs: replace() re-adds with scope="global" so editing an agent-scoped memory makes it global and drops entity_ref; replace() leaves stale links; remove() leaves memory_links rows and orphan entities. “ACLs” are just a caller-supplied agent parameter.',
   'Surfaces: desktop MemoryPage.qml/MemoryGraphPage.qml, web memory.tsx/memorygraph.tsx, legacy TUI screens, Android MemoryViewModel (phone has no memory.edit). proxmox-mcp memory_store.py mirrors the memories columns (proxmox.report sync).'],
  change:[
   ['core/src/MemoryStore.cpp replace()/remove()','Keep scope and entity_ref on edit; drop old links before re-extracting; delete links and orphan entities in one transaction'],
   ['core/src/MemoryStore.cpp migrate()','kind fact|preference|episode|procedure_ref, source_type/ref, session_id, origin user_stated|inferred|imported, confidence, sensitivity, expires_at, pinned, superseded_by, domain, owner_agent; memory_revisions table (columns stay optional for the proxmox mirror)'],
   ['daemon sendToSession (~3950)','For resumed CLI brains inject only memories not yet injected this session (injected_memories record)'],
   ['daemon prefetchMemoryBlock / memorySystemBlock','Route both through ContextCompiler'],
   ['core/src/ApiBrain.cpp','Provider-keyed token estimator; implement resume from SessionStore (drop unresolved tool calls); keep system prompt and pinned constraints outside compressHistory'],
   ['daemon firePostTurnReview / syncTurnMemory','Write to a candidate queue with FTS dedupe; local reviewer preferred over cloud'],
   ['daemon DeviceServer.cpp','memory.edit (write tier) and new memory RPCs for the phone']],
  add:[['core/src/ContextCompiler.cpp','Inputs session, provider, model, text, agent scope → block + manifest (memory IDs, reason, score, tokens per tier); budgets for rules, objectives, semantic, episodic, recent, skills'],['core/src/TokenEstimator.cpp','Conservative per-provider estimates + context windows from ModelCatalog'],['memory_episodes, memory_usage tables','Timeline and “why this memory”'],['core Embedder interface + memory_vectors (per ADR)','Local embeddings; hybrid bm25 + cosine'],['RPCs','memory.usage, memory.revisions, memory.supersede, memory.pin, memory.export, memory.timeline, context.budget']],
  risks:['jarvis.db is shared by SessionStore, MemoryStore, AuditLog and KanbanStore — migrations must stay additive (E06 schema versioning first).','CLI brains own their compaction, so Tier 1 is only partly controllable for Claude/Codex (depends on the E00 CLI ADR).','The opt-in self-improve review sends transcripts to Mistral cloud — needs a policy decision before it stays.'],
  issues:[
   ['Fix replace() scope reset and stale links; remove() cleans links and orphan entities (+ memory_store_test cases)','core','S','Edited agent memory keeps its scope; deleted memory leaves 0 links'],
   ['Typed semantic facts + memory_revisions; memory.supersede/revisions/pin','core','M','Correction supersedes the old fact, which stays in history'],
   ['Episodic timeline memory_episodes filled at turn end and task completion; memory.timeline','core','M','Timeline lists decisions with evidence links'],
   ['Domain/agent ACLs in SQL for search/prefetch/graph; identity from the session row, not request params','core','M','School bot session gets 0 business rows'],
   ['TokenEstimator + context windows; per-session token meter; context.budget RPC','core','M','Desktop shows a per-session meter'],
   ['ContextCompiler replacing prefetchMemoryBlock/memorySystemBlock, with memory_usage records','core','L','memory.usage returns injected IDs and reasons'],
   ['Stop re-injecting the full memory block into resumed CLI brains every turn','daemon','S','Turn N+1 carries only new memories'],
   ['ApiBrain resume from SessionStore; immutable rules outside compressHistory','core','M','Conversation survives a jarvisd restart'],
   ['Phone parity: memory.edit + new memory RPCs on the device channel; Android Memory screen','android','M','Edit from the phone works'],
   ['Memory UI v2: sources, revisions, why-used, pin/never-store, export, retention (desktop, web, tui/)','desktop','M','Deleting removes index entries too'],
   ['Cross-model handoff package on brain switch','core','S','Codex → Claude keeps task context'],
   ['Optional local embeddings behind Embedder after the ADR benchmark','core','L','Hybrid recall ≥ FTS-only baseline'],
  ]},
 E28: {
  now:['Nothing exists (no findings/lessons/debrief code). Reusable: GitOps isRepo/git() for repo identity and commit; HookStore events PreToolUse/PostToolUse/Stop/SubagentStop/SessionStart/SessionEnd/PreCompact as capture points; KanbanStore completion; session.search for evidence.'],
  change:[['daemon ControlServer turn end (~3510)','Emit a debrief candidate for sessions with a git cwd'],['daemon sendToSession','Add an engineering context pack through ContextCompiler when cwd is a repo'],['core ApiBrain compressIfNeeded','Checkpoint open findings before compaction'],['computer-use tools_jarvis_ops.py, jarvis-mcp tools_jarvis.py','eng_* tools (record/search/update/link_evidence/supersede)']],
  add:[['core/src/EngineeringMemoryStore.cpp','eng_findings(repo_id, subsystem, branch, commit, env, title, symptom, error_fingerprint, repro, expected, observed, root_cause, status suspected|reproduced|verified|disproven|obsolete, confidence, owner, acl_domain, superseded_by, event_id UNIQUE), eng_attempts, eng_evidence(kind pr|issue|commit|log|test|file|symbol, ref, excerpt_redacted), eng_tests, eng_findings_fts'],['RPCs','eng.record/search/update/link_evidence/supersede/checklist/context_pack/for_session'],['Repo identity','remote URL + root commit via GitOps']],
  issues:[
   ['EngineeringMemoryStore schema + eng.* RPCs + core/tests/eng_memory_test.cpp','core','M','Record → supersede → search round trip'],
   ['eng_* tools in the engine and in jarvis-mcp (session-scoped) for laptop Claude Code','cu','S','Claude Code records a finding'],
   ['Engineering context pack when cwd is a git repo; revalidate against the current commit','daemon','M','Fresh session on the other provider gets the lesson'],
   ['Debrief + checkpoint on turn end, PreCompact and cancel','daemon','M','Failed session still records evidence'],
   ['Redactor on eng evidence and memory writes','core','S','No secret patterns stored'],
   ['Regression checklist and test recommendations on PR review; never mark verified from memory','core','S','Checklist shown on review'],
   ['Lessons UI: per-session “relevant lessons” and repo view (Forge’s app + panel Library)','web','M','Shows what was injected per session'],
  ]},
 E29: {
  now:[
   'core SkillStore is filesystem only: ~/.local/share/jarvis/skills/<group>/<name>/SKILL.md + scripts/; flat frontmatter (name, description, tags, group, self_authored, extra); _stats.json sidecar; create() overwrites in place (no versions, history or hash); edit_skill just calls create again.',
   'mirrorToCli (~435) copies to ~/.codex/skills/<group>/<name> and ~/.claude/skills/<group>/<name> when the dirs exist; Claude Code documents ~/.claude/skills/<name>/SKILL.md, so group-nested discovery must be verified. listAll also scans CLI dirs (Jarvis copy wins).',
   'Archive/unarchive/sweepStale hourly; built-in skills seeded (docs, phone, planning) with group builtin; RPCs skills.list/get/create/invoke/remove/today/pin/list_archived/unarchive; jarvis-mcp exposes skill tools with one global bearer. No skill sync or file watcher in outpost-mcp/outpost-agent.'],
  change:[['core/src/SkillStore.cpp','In server mode no ~/.claude mirror (the laptop bridge materializes skills there); versioned snapshots + content hash; create() refuses silent overwrite without expected_version; flat <name> mirror for Claude if needed; atomic temp+rename mirrors; origin in frontmatter metadata; lossless nested YAML round trip'],['daemon handleSkillsCreate (~7009)','Audit + version + approval path for scripts']],
  add:[['core/src/SkillRegistry.cpp','skills(id, name, scope, owner_agent, project_ref, status draft|active|disabled|archived, current_version, origin, compat, permissions), skill_versions, skill_sync_state, skill_tombstones'],['Laptop skill bridge (outpost-agent skillsync.go or jarvis-mcp skill_bridge.py)','fsnotify on ~/.claude/skills and project .claude/skills; hash dedupe; Git-tracked project skills read-only'],['RPCs','skills.update/history/diff/rollback/set_status/assign/search/sync_status/test'],['seedDashboardDevSkill()','Built-in dashboard-development skill']],
  issues:[
   ['SkillRegistry tables + versioned snapshots + hash; skills.update/history/diff/rollback/set_status','core','M','Rollback restores the previous body'],
   ['Verify Claude Code/Codex discovery of group-nested mirrors; switch to a flat layout if needed','core','S','Mirrored skill appears in a real Claude Code /skills'],
   ['Lossless frontmatter round trip; flag non-portable fields','core','S','Round-trip test lossless'],
   ['Laptop skill bridge: watch, import, dedupe, tombstones, offline catch-up, Git-tracked read-only','outpost','L','Claude-made skill appears in Cindro and back'],
   ['Reverse MCP for Claude Code (list/search/get/propose/update/test), session-scoped','outpost','M','Repo-scoped token'],
   ['Sandbox tests + approval for skill scripts; skills never grant permissions','core','M','New script needs approval'],
   ['Skill proposals and approval for executive improvements','core','S','Proposal needs approval'],
   ['Skill Studio upgrade (desktop SkillsPage, web skills.tsx, Android SkillsScreen): history/diff/status/sync','desktop','L','Matches the prototype'],
   ['Seed the versioned dashboard-development skill, mirrored to Claude Code','docs','M','Used by App Engine builds'],
  ]},
 E36: {
  now:['Two separate FTS indexes: memories_fts and events_fts (events_fts indexes per-delta Thinking rows from ApiBrain, filling search with reasoning fragments; SessionStore.cpp ~25). Skills, tasks, schedules and connectors are not indexed.','Palettes only jump between pages (web CommandPalette.tsx, desktop CommandPalette.qml + 6 recent sessions, legacy TUI); content search only via `cindro search` and Memory pages; searchEvents capped at 50.'],
  add:[['core/src/SearchIndex.cpp','search_docs(uri cindro://<type>/<id>, type, title, snippet_src, domain, acl_labels, owner_agent, source_version, ts, indexed_at, deleted) + search_fts (+ vectors per ADR); ACL filter in SQL before ranking and again on open'],['RPCs','search.query{q, types, filters} → {results{uri, type, title, snippet, ts, deep_link}, coverage{source, last_indexed, status}}, search.open, search.reindex; device mirror']],
  issues:[
   ['Stop indexing per-delta Thinking rows; backfill to remove them','core','S','Search no longer returns reasoning fragments'],
   ['SearchIndex with URIs and ACL labels fed by sessions, memory, skills, tasks and engineering memory','core','L','One query returns a session, memory, skill and finding'],
   ['ACL filter before ranking; leak tests for counts/titles/snippets across domains','core','M','Cross-domain test passes'],
   ['Federated connector search; invalidation on revoke/delete; coverage + last-indexed','core','M','Revoked grant hides results immediately'],
   ['Content results in every palette (desktop, web, tui/) and phone search','desktop','M','Deep links open native detail views'],
   ['Semantic answers cite evidence and separate fact from inference','core','S','Citations required'],
  ]},
 E37: {
  now:['Graph phase 1 already exists inside MemoryStore: entities + memory_links; autoExtractEntities (tags → topic, project:X → project, up to 5 capitalised phrases → misc “mentions” — noisy, speculative); upsertEntity/link/unlink/neighborIds (BFS); graph(root, depth) capped at 300 nodes; RPCs memory.entities.list/entity.get/link/graph; UIs MemoryGraphPage.qml, memorygraph.tsx.','Types limited to person/project/topic/place/misc; edges have no validity, confidence, verification, source or access labels; no merge, impact traversal or ACL filtering.'],
  change:[['core/src/MemoryStore.cpp','valid_from/valid_to/confidence/verified/source_ref/domain/acl on entities and links; mark auto-extracted misc as inferred; ACL-filter graph()']],
  add:[['core/src/KnowledgeGraph.cpp (same tables)','graph.node.upsert/merge/delete, graph.edge.upsert/correct, graph.impact{node, relation_types, depth}; ingestors from tasks, schedules, devices/Outpost/Proxmox, agents and engineering memory']],
  issues:[
   ['Graph schema upgrade: device/VM/agent/task/deadline/skill/repo types, validity, confidence, verified, source, domain','core','M','Migration + tests'],
   ['Ingestors (tasks, devices, agents, engineering memory, capture) with careful dedupe; corrections and deletions propagate','core','M','Removing a source removes derived links'],
   ['graph.impact traversal with ACLs (R710 → CI VM → pipeline → deadline)','core','M','Restricted edges never returned'],
   ['Graph explorer merge/correct/delete controls (desktop, web)','web','M','Merging keeps edges'],
  ]},
 E40: {
  now:['No consolidation job exists; firePostTurnReview writes memories directly from a cloud model; skill sweep runs on an hourly timer (m_skillSweepTimer) that can host the job.'],
  issues:[
   ['Memory candidate queue replacing direct writes (FTS dedupe, optional local reviewer)','daemon','M','Candidates need approval or a threshold; no duplicates'],
   ['Dreaming job on the hourly timer: merge duplicates, flag contradictions, compact old episodes, token budget, never touch origin=user_stated','core','M','Budgeted; defers under pressure; preferences untouched'],
   ['Memory quality metrics: retrieval hits, corrections, stale counts','core','S','Shown in Memory settings'],
  ]},
});

/* ───────── UI surfaces, Android, desktops, Windows ───────── */
Object.assign(BUILD_DETAIL, {
 E01: {
  now:[
   'Every surface still carries the HUD: desktop Theme.qml (“IRON-MAN x CYBERPUNK”, cyan #3DD6FF, Orbitron, glow, reactor periods, railWidth 148) plus ArcReactor.qml, HudFrame.qml, HudFx.qml, HudStatusStrip.qml, GlowCursor.qml referenced by ~50 of 52 QML files; web core/theme.css + theme.ts (1:1 port) with components/ArcReactor.tsx and HudStatusStrip.tsx in ~15 pages; tui/src/theme/tokens.ts + ui/ArcReactor.tsx; extension sidepanel.html uses a third cyan #29E7FF; legacy cli arc_reactor.py; android ui/theme/Color.kt (#070A10 / #3DD6FF) and JarvisOrb.kt.',
   'No face component and no boot sequence anywhere; Geist fonts are not bundled. Bots are not a core concept (AgentStore only has a color).'],
  change:[
   ['desktop/qml/Theme.qml','Rewrite to prototype tokens (#000, s1–s4, line/line2, fg/mut/faint, amber/red/green/blue, radii, motion); keep temporary aliases (accent, ok, warn, danger) so all 50 files still compile'],
   ['web/src/core/theme.css + theme.ts, tui/src/theme/tokens.ts, extension/sidepanel.html :root, android ui/theme/*','Generated from one docs/redesign/tokens.json'],
   ['Delete','desktop ArcReactor.qml, HudFrame.qml, HudFx.qml, GlowCursor.qml (check DrivingOverlay first), HudStatusStrip.qml; web ArcReactor.tsx, HudStatusStrip.tsx; tui ArcReactor.tsx/arc-reactor.ts; deprecate cli arc_reactor.py; remove the ArcReactor special case in windows/CMakeLists.txt ~278'],
   ['AGENTS.md conventions','Drop “reuse ArcReactor/HudFrame”; document tokens + face spec']],
  add:[['docs/redesign/tokens.json + generators','QML, CSS, TUI, extension, Compose'],['docs/redesign/face-spec.json + fixtures','Bodies, colours, personalities → tempo + tricks, states'],['desktop/qml/BotFace.qml','Shape/Canvas bodies, eyes, states, personality tricks, pointer tracking, reduced motion'],['web/src/components/Face.tsx','Near 1:1 port of the prototype Face'],['tui/src/ui/FaceGlyph.tsx','Glyph fallback'],['android ui/face/BotFace.kt','Compose Canvas; honours ANIMATOR_DURATION_SCALE']],
  issues:[
   ['tokens.json + generators for QML/CSS/TUI/extension/Compose','docs','M','All theme files generated; prototype colours match'],
   ['Face spec v1 + fixtures from the prototype Face','docs','M','Spec merged; fixtures render identically'],
   ['Theme.qml black rewrite with temporary aliases','desktop','M','gui_selftest passes; no cyan or Orbitron'],
   ['BotFace.qml (bodies × states, personality tricks, tap reactions, reduced motion)','desktop','L','Offscreen face gallery under --demo'],
   ['Face.tsx (web) + FaceGlyph (tui/)','web','M','Same fixtures render'],
   ['BotFace.kt (Android, notification icon and widget variants)','android','L','All bodies × states'],
   ['Truthful state mapping from daemon bot events (never a state the bot isn’t in)','core','S','Unit test maps every state'],
   ['Delete ArcReactor/HudFrame/HudFx/HudStatusStrip/GlowCursor on every surface (incl. windows/CMakeLists.txt, tui/)','desktop','M','grep finds zero references'],
   ['Bundle Geist / Geist Mono on desktop, web, Android','desktop','S','Fonts load offline'],
  ]},
 E18: {
  now:[
   'desktop/qml: 52 files (~26k LOC); Bridge has 178 Q_INVOKABLEs (~6.1k LOC). Main.qml hosts a floating window and a docked layer-shell surface sharing one reparented AppShell, plus LockGate (phone fingerprint 2FA) and SetupWizard overlays.',
   'AppShell = NavRail + HudStatusStrip + 20 index-coupled pages (0 Home, 1 Chat, 2 Voice, 3 Computer, 4 Browser, 5 Canvas, 6 Widgets, 7 Sessions, 8 Memory, 9 Skills, 10 Agents, 11 Schedules, 12 Activity, 13 Graph, 14 Replay, 15 MCP, 16 Plugins, 17 Outpost, 18 Phone (9 tabs), 19 Settings); Ctrl+K CommandPalette (page jumper) and “/” SlashPalette must both stay.',
   'Chat: JarvisPanel.qml (2680) + ChatDelegate.qml (1198); tool cards collapsed by default but show raw output (no human label in Contract B); thinking collapsible; right peek panel AgentPeek + PLAN/TODO + SubAgentTree. Approvals exist only inline in the chat that raised them (event has only id/summary/risk; no approval.list).',
   'HomePage.qml (620): greeting, reactor hero, quick actions, recent sessions, CPU/RAM/GPU, pinned widgets. SettingsPage.qml (2850) is one scroll of 17 SectionCards — the “dense wall” 035 retires. FrameProvider holds one frame (image://jarvisframe/agent).',
   'Chat gotchas to keep (AGENTS.md): Chat at a stable index (onSessionOpened → 1), typewriter reveal latching, wheel bounds via originY, windowed session.history + loadOlderHistory, Stop beside Send, model picker adopts the session model, no per-message MultiEffect, single TTS FIFO, JarvisPanel owns onSkillInvoked, peek opens only on TODO or a real desktop, widget viewer leases per page.'],
  change:[
   ['desktop/qml/NavRail.qml','Home / Bots / Inbox + Search + Settings icon rail with badges'],
   ['desktop/qml/AppShell.qml','Keyed routing (Home, Bots, Inbox, Plans, Files, Settings) + overlays (Palette, Voice, BigView, Boot, Onboarding); update onSessionOpened, CommandPalette, updateWidgetViewing, --page and tests together'],
   ['Rehome pages','Memory/Graph → Settings › Memory + panel Library; Skills → Skill Studio; MCP/Plugins → Tools & MCP; Outpost → Devices; Phone tabs → Phone tools; Schedules → Automations; Activity → Detailed Home + Security; Agents → Bot Studio/Bots; Sessions/Replay → bot chat history; Computer/Browser → BigView; Canvas/Widgets → inline + Home pins; Voice → overlay'],
   ['desktop/qml/HomePage.qml','Rewrite: face + “N things need you”, Needs-you grid (global approvals + decisions), Handled just now, workspaces gallery, briefing (reuse TodayBriefing), bots list, DevicesCard, More (Plans, Files), Detailed-only grouped audit'],
   ['desktop/qml/ChatDelegate.qml + JarvisPanel.qml','Simple: tool rows → one activity pill row per turn with the daemon label; Detailed: today’s cards + reasoning summary + memories used; approvals/errors identical in both'],
   ['desktop/qml/SettingsPage.qml','Replace with SettingsShell.qml (17 plain rows) + one panel per row, moving existing SectionCard bodies so no setting is lost'],
   ['desktop/src/FrameProvider.h','Multi-slot frames image://jarvisframe/<bot> for panel thumbnails'],
   ['desktop/CMakeLists.txt','List every new/deleted QML file (Linux lists explicitly; Windows globs desktop/qml flat)']],
  add:[['BotsPage.qml, BotPanel.qml, BigView.qml','Pinned faces + chats (never duplicated), panel tabs, big views for computer/app/Claude Code'],['DevicesCard.qml, ApprovalCard.qml, DecisionCard.qml','Shared by Home and chat'],['PlansPage.qml, FilesPage.qml, BootSequence.qml, DetailToggle.qml','From the prototype'],['Daemon RPCs needed','ui.prefs.get/set (detail level, overrides, motion, boot, pins) synced; approval.list + approval.changed; devices.status; per-bot agent_desktop.info; bots.*']],
  risks:['Rewriting JarvisPanel/ChatDelegate risks reintroducing documented chat bugs; keep and extend tst_session_reconcile.qml.','The docked layer-shell surface is narrow: the panel must collapse to an overlay below ~1100 px.','Shared QML: Windows copies desktop/qml via a non-recursive glob — keep new QML flat.'],
  issues:[
   ['ui.prefs RPC (detail level, per-screen overrides, motion, boot, pins) synced across devices','core','S','Change on desktop shows on web and phone'],
   ['Home uses approval.list_pending + approval.changed from E05/E08 (no second listing RPC)','desktop','S','Home shows approvals from any session'],
   ['DevicesCard consumes devices.overview from E04 (no second aggregate)','desktop','S','DevicesCard reflects laptop down'],
   ['Multi-slot FrameProvider + per-bot agent_desktop.info','desktop','M','Two bots’ thumbnails live at once'],
   ['NavRail/AppShell keyed routing (Home/Bots/Inbox/Search/Settings) with all chat gotchas intact','desktop','L','onSessionOpened, palette, leases, --page and tst_session_reconcile green'],
   ['HomePage rewrite','desktop','L','Every tile drills down; Detailed adds grouped audit'],
   ['BotsPage + BotPanel + pinning','desktop','L','Pin moves a bot up; never shown twice'],
   ['BigView (computer / app / Claude Code), Esc closes','desktop','M','Streams live'],
   ['Simple/Detailed chat rendering with daemon activity labels','desktop','L','Approvals visible in both modes; no reveal/scroll regressions'],
   ['Shared ApprovalCard.qml / DecisionCard.qml','desktop','S','Used by Home and chat'],
   ['SettingsShell + 17 panels (migrate SectionCards) incl. Bot Studio and Bot desktops','desktop','L','Old settings key list diff shows nothing lost'],
   ['BootSequence from real status.get (skippable, can be disabled, reduced-motion fade)','desktop','M','Status lines come from real state'],
   ['Inbox, Plans and Files pages; palette that searches and asks','desktop','M','Reachable from Home and palette'],
   ['--demo smoke for every new page in CI','desktop','S','ctest runs it'],
   ['Desktop consumes ui.manifest for advanced settings pages (generic ManifestPage)','desktop','M','A manifest-only page appears on desktop and tui/'],
  ]},
 E19: {
  now:[
   'One Gradle module android/app (com.cindro.app 0.16.6, versionCode 56, minSdk 26, targetSdk 36, arm64) plus an embedded telephony app com.agentphone.* (Twilio/VOIP: IncomingCallActivity, ScreeningActivity, foreground services, call screening) talking to the vendored phone/server (:8801).',
   'Navigation is drawer-first (ui/AppNav.kt routes PAIR, CHAT_HOME, CHAT, APPROVE, SESSIONS, CANVAS, COMPUTER, SKILLS, AGENTS, SETTINGS, QUEUE, MCP, PLUGINS, MEMORY, FILES, PHONE, PHONE_PERMISSIONS; ui/drawer/AppDrawer.kt 13 destinations); every route except pair/approve wrapped in Gated() whose appUnlocked resets on process death; HomeScreen.kt used only by PreviewActivity; MoreScreen.kt orphaned.',
   'net/DeviceClient.kt speaks Contract C (ignores the capabilities in authed; does not handle the phone.event frame); net/JarvisRepository.kt wraps ~90 methods with a client-side tier table. Theme is the cyan HUD. ComputerScreen.kt mirrors one desktop with take-over; SettingsScreen.kt is 931 lines.'],
  change:[['android ui/AppNav.kt','Scaffold + NavigationBar (Home/Bots/Inbox/More), each tab a nested graph keeping Gated(); retire the popUpTo(chat) drawer pattern; keep PendingFirstMessage’s single-slot guard'],['android ui/theme/*','Black tokens from tokens.json'],['android ui/computer/ComputerScreen.kt','Becomes the bot panel’s “computer → big view”'],['android ui/settings/SettingsScreen.kt','Split into Grok-style rows → panels'],['android net/DeviceClient.kt','Handle phone.event (or document as agentphone-only); parse bots/home/devices/claude frames']],
  add:[['ui/home/HomeTab.kt','Needs you, briefing, workspaces strip, devices card (home.summary, devices.status)'],['ui/bots/BotsScreen.kt + BotPanelSheet.kt','Face row (pinned first), chat, ModalBottomSheet panel with Activity/Tasks/Library'],['ui/claude/ClaudeSessionsSection.kt + ClaudeCliBigView.kt','Tail, send, stop via device-safe claude_sessions.* (never outpost.exec)']],
  risks:['Aggressive OEM background killers end dataSync services: battery-exemption step is mandatory.','The app already runs 3–4 foreground services including the vendored telephony ones.'],
  issues:[
   ['Bottom tabs + nested graphs keeping Gated() across process death','android','L','Process-death restore stays gated'],
   ['Black theme tokens + BotFace (from E01)','android','M','HUD theme removed'],
   ['Home tab with home.summary and devices.status','android','L','Live data'],
   ['Bots tab: pins, panel sheet, big views for computer/app','android','L','Same data as desktop'],
   ['Claude Code sessions section + CLI big view over device-safe claude_sessions.*','android','M','Tail, send and stop from the phone'],
   ['Grok-style settings split + Detail level; Bot Studio','android','M','Row → panel'],
   ['Handle phone.event in DeviceClient or document it; remove dead MoreScreen/HomeScreen','android','S','No dead code paths'],
   ['Version bump on every shippable change; build and push to the phone','android','S','Release checklist'],
  ]},
 E20: {t:'Web, TUI and extension parity', builds:'web/, tui/ (Bun + OpenTUI, the real TUI), extension/',
  now:['web/src (SolidJS, ~14k LOC): App.tsx auto-registers pages/**/*.tsx via core/router.ts (hash routes, WORKSPACE/MIND/SYSTEM); pages mirror the desktop’s 20 plus web-only workflows.tsx; settings is already master-detail (settings/index.tsx, 14 sections); SetupWizard.tsx is a token/pairing gate; chat ApprovalCard “✋ AUTHORIZE”; web/src/pve/ is a separate Proxmox dashboard sharing ArcReactor.','The real TUI is tui/ (Bun + OpenTUI/SolidJS, “TUI v2”) — cli/jarvis_cli/tui is the legacy Textual TUI. tui/ is the only consumer of ui.manifest (generic TablePage/CustomPage).','extension/ MV3 “Computer Use Bridge”: sidepanel.html (1255 lines, inline CSS, #29E7FF) + sidepanel.js (3602) with chat, plan panel, approval card, phone-auth gate; sw.js engine bridge; no contextMenus permission.'],
  issues:[
   ['web shell/router to Home/Bots/Inbox + panel and big views','web','L','Prototype parity checklist'],
   ['web settings → the same 17 Grok rows','web','M','Same rows as desktop'],
   ['web boot sequence and onboarding chat component (SetupWizard stays a pairing gate only)','web','M','Matches desktop'],
   ['tui/: bots with pins, panel summary, approvals forward to phone, devices list','cli','M','tui/test snapshot tests'],
   ['Deprecate the legacy Textual TUI (cli/jarvis_cli/tui) once tui/ has parity','cli','S','Docs updated'],
   ['Extension side panel black restyle from tokens.json; approvals forward to phone','ext','S','No #29E7FF left'],
   ['iphone_app/ frozen: no new features (Android-only); drop from parity checklists','docs','S','Recorded in AGENTS.md'],
  ]},
 E21: {
  now:['Onboarding today is a form wizard on every surface: desktop SetupWizard.qml (5 steps: name, voice, brain/Mistral key, permissions, optional Twilio → settings.set{setup_complete}); web SetupWizard.tsx is a token/pairing gate; tui gates/SetupWizard.tsx is a form; Android pairs via ui/pairing (CameraX + ML Kit QR jarvis://pair?host&code&fp) then asks POST_NOTIFICATIONS and syncs the FCM token; the agentphone setup wizard covers telephony only. No battery-optimization step; plaintext ws:// on the tailnet.'],
  change:[['desktop/qml/SetupWizard.qml','Replace with OnboardingChat.qml; keep setup_complete gating in Main.qml and Twilio/key handoffs as inline cards'],['web','components/Onboarding.tsx; SetupWizard.tsx stays the pairing gate']],
  add:[['onboarding.state.get/set','Six resumable stages; the main bot drives the chat in a real session emitting structured card events (new kind or widget-DSL card)'],['android ui/setup/PhoneSetupFlow.kt','Pair by QR → notifications (+ full-screen-intent consent on API 34+) → battery-optimization exemption → approval key enrolment → default assistant role → “what may bots use here?” → hand off to the server chat']],
  issues:[
   ['OnboardingChat: look first (body + colour live preview), then name, your name, personality — no form screens','desktop','M','Matches the prototype'],
   ['onboarding.state (six resumable stages) + structured card events from the main bot','core','M','Resumes after restart'],
   ['Life interview → proposed team; connector cards wired to connectors.oauth_start/status with scope review','core','L','Connected with the user’s own accounts'],
   ['Phone pairing QR inside the chat (devices.pair_start)','desktop','S','Pairs over Tailscale'],
   ['Android PhoneSetupFlow (pair, notifications, battery exemption, approval key + recovery PIN, lends); default-assistant step added when E34 lands','android','M','First run ends in the server chat'],
   ['Linux laptop and Windows PC installers with “what may bots use here?”','pkg','L','Matches the prototype Setup tab'],
   ['Settings rows: run first-run chat again; run server setup again','desktop','S','Both idempotent'],
  ]},
 E22: {
  now:[
   'windows/ is a full standalone Cindro, not a client: windows/CMakeLists.txt builds jarvisd.exe and cindro-sidebar.exe from shared sources read-only, with copied variants in windows/shell/ (AgentDesktop.cpp 1623 lines, PluginSandbox.cpp returning isSandboxed=false, WindowController, main.cpp).',
   'Engine: windows/engine/server_windows.py monkeypatches input/screen/session and adds UIA ui_*, sheet_*, excel_/word_/ppt_*, screen_ocr, held-input tools. Isolation: Windows Sandbox v2 by default (single instance → sandbox_busy, disposable, engine reverse-tunnelled to 127.0.0.1); childsession and hyperv tiers are stubs.',
   'Installer (jarvis.iss, build.ps1) ships the engine, outpost-mcp + agent binaries, phone server, cindro-tui.exe and the web dashboard; adds PATH and an autostart Run key; no code signing anywhere; hotkey Ctrl+Alt+J (WindowController.cpp ~285). The Outpost agent on Windows runs as a Scheduled Task with RunLevel Highest.'],
  change:[['windows/shell/WindowController.cpp','Configurable hotkey, default Win+Space'],['windows/scripts/build.ps1 + windows-build workflow','Code signing step'],['windows/shell/AgentDesktop.cpp','Sandbox v2 as the ephemeral “Windows apps” desk; sandbox_busy queues instead of falling back to the real screen'],['windows Outpost agent task','No RunLevel Highest by default']],
  add:[['windows/client/','Thin-client mode for cindro-sidebar.exe connecting to cindro-core (E43), lend agent, lend-settings installer page'],['claude-sessions Windows build','Same MCP contract as Linux']],
  risks:['Hard rule: windows/ changes never touch core/daemon/desktop/computer-use; shared Bridge changes for remote connect must be no-ops on Linux.','Windows Sandbox is single-instance and disposable — persistent per-bot Windows desktops need childsession/hyperv.','Core pool/cap logic must be mirrored by hand into windows/shell/AgentDesktop.cpp unless it lives in a new DesktopPool file.'],
  issues:[
   ['Windows thin-client mode (in windows/ only) connecting to cindro-core','windows','L','cindro-sidebar.exe works against a remote core'],
   ['Lend agent + lend settings page (files, Windows apps, Claude Code, real screen asks)','windows','M','Router can target the PC'],
   ['Sandbox v2 as ephemeral Windows-apps desk; sandbox_busy queues; childsession for persistent','windows','M','No fallback to the real screen'],
   ['claude-sessions on Windows when Claude Code is installed','windows','M','Same contract as Linux'],
   ['Code signing in build.ps1/CI; Outpost task without RunLevel Highest','windows','S','Signed Setup.exe'],
   ['Configurable Win+Space hotkey + voice overlay','windows','M','Hotkey opens the overlay'],
  ]},
 E23: {
  now:[
   'core AgentDesktop (775 lines, no ctest) keys desks by sessionId; ensure(sid) is synchronous up to 45 s: writes sway-<sid>.conf (HEADLESS-1 1600×1000), runs nested sway with WLR_BACKENDS=headless, per-session XDG_RUNTIME_DIR, launches the engine via uv run with CU_CONFIG_DIR/COMPUTER_USE_PORT/BEARER, waits on /health and /ready; ports from 8810 up.',
   'teardown deletes runtime dir, config dir and sway conf (keeps port/bearer reservation); no CPU/RAM caps, cgroups or concurrent-desk limit; the Chrome profile agent/<sid>/chrome is never cleaned (leak).',
   'Daemon: createSession chooses explicitAgent (coworker target=agent) or autoComputer (provisionAutoComputerDesktop ~2724); sweepIdleDesktops (~2884) destroys unviewed desks idle 8 min (destroy, not suspend); subagents get their own session desk (no borrowing); agent_desktop.info returns loopback video URLs and the per-engine bearer.',
   'Streaming: engine has /video/frame, /video/mjpeg and an unused WS /video/stream (frames + pointer); phone gets frames via DeviceServer mirror.start (biometric tier, ref-counted pump, binary mirror.frame); desktop Bridge and web poll the engine directly over loopback (same host only, view-only).',
   'Naming clash: today “take over” means the agent takes the user’s real screen (take_over.request → approval → driving overlay); the plan’s “user takes over the bot’s desktop” does not exist. Engine /browser/* routes called by Bridge and web browser.tsx do not exist in server.py.'],
  change:[
   ['core/src/AgentDesktop.cpp','ownerKey (botId or sessionId) + kind persistent|ephemeral|borrowed; state in ~/.local/share/jarvis/desktops/<botId>/{profile,downloads,scratch,state} kept across teardown; suspend/resume (SIGSTOP/SIGCONT then cgroup freeze); systemd-run --user --scope with MemoryMax/CPUQuota; lock(owner, holder); async ensure() with a ready signal'],
   ['daemon createSession / provisionAutoComputerDesktop','Resolve the desk by bot ID; workers borrow or go ephemeral by policy'],
   ['daemon sweepIdleDesktops','Suspend persistent desks; enforce the active cap with LRU suspend'],
   ['daemon agent_desktop.info','Stop returning the bearer and loopback URLs; return a daemon-relayed stream handle'],
   ['daemon DeviceServer startPump/mirror.frame','Key by desk ID; fps/width params for thumbnails; input frames; reconsider biometric tier for thumbnails'],
   ['computer-use server.py','Implement /browser/* routes; input-injection endpoint; “user has control” gate that makes agent input tools refuse; use /video/stream as pump source'],
   ['computer-use apps.py / browser_bridge.py','Profile dir from JARVIS_DESKTOP_PROFILE_DIR (per bot + trust domain); per-desk CDP Chromium with the extension bound to the per-desk engine'],
   ['desktop Bridge pollFrame/videoFrameUrl, web computer.tsx/browser.tsx','Consume the daemon relay instead of direct engine URLs'],
   ['computer-use input.py ~237','Fix drag overshoot when steps=1']],
  add:[['core/src/DesktopPool.cpp + core/tests/desktop_pool_test.cpp','botId → desk registry, cap, LRU suspend, locks (holder, lease, queue), budgets; first AgentDesktop test coverage'],['Protocol (Contract A and C identical)','desktop.list{bot_id, state asleep|awake|working|user_control, location, cpu, rss}, desktop.watch{desk_id, mode thumb|live, fps, width} → binary desktop.frame, desktop.unwatch, desktop.pause/resume, desktop.takeover.begin/end (user control; distinct from today’s take_over.*), desktop.input, desktop.lock.acquire/release, desktop.budget.get/set'],['cindro desktops (CLI debug command)','Read-only list for operators; the app has no Desktops page (040) — only the simulation shows all desktops']],
  risks:['Remote viewing depends on E43 remote clients plus the daemon relay.','A 6 fps 1280 px grim poll per watched desk is CPU-heavy on the R710 — thumbnails need a separate low-fps path.','Fingerprint on every thumbnail would make the panel unusable — needs a policy decision (E09/E11).'],
  issues:[
   ['Key desktops by bot ID; persistent state dir survives teardown; clean up leaked agent/<sid>/chrome','core','M','Restarted bot keeps profile, downloads and cookies'],
   ['DesktopPool: active cap + LRU suspend/resume','core','M','Cap holds; resumed desk keeps its windows'],
   ['Per-desk CPU/RAM via systemd-run scope; budget in Settings → Bot desktops','core','M','MemoryMax enforced; usage shown'],
   ['Async ensure() so seven desks provision in parallel','core','M','Other RPCs stay responsive'],
   ['Measure idle/active RSS per nested sway + engine + Chromium; choose default cap','docs','S','Numbers in an ADR'],
   ['Per-desk CDP Chromium with per-bot profile and the extension bound to that desk’s engine','cu','L','browser_* tools work inside the bot desk; the user’s Chrome untouched'],
   ['Implement the missing engine /browser/* routes','cu','S','Browser page works'],
   ['Daemon video relay (desktop.watch thumbnails + live) for remote clients; no bearer to clients','daemon','L','Laptop/web over the tailnet see live desks'],
   ['User takeover/pause/hand-back with input relay; agent tools refuse while the user holds (rename to desktop.takeover.*)','daemon','M','Agent click during takeover returns user_control'],
   ['Borrow lock + ephemeral worker desks (agent.spawn policy Borrow/Throwaway)','daemon','M','Second worker waits; ephemeral destroyed with the worker'],
   ['Laptop lend agent: isolated desktop + real screen (approval) via Outpost; execution location labelled','outpost','L','Router targets the laptop; label shown'],
   ['Fix input.py drag steps=1 overshoot','cu','S','Unit test'],
  ]},
 E33: {
  now:['No device-local phone tools exist (no torch, battery, volume, timer, location or intents; no CameraManager/setTorchMode anywhere). Today’s “phone tools” (computer-use tools_phone.py: call_user, device_sms, twilio_*, notify_user, request_approval_by_phone) are telephony tools on the vendored server, proxied by ControlServer::handlePhoneMcp behind PhonePolicyStore (capabilities outbound_calls, send_sms, device_sms, answer_calls, spend_money, computer_use_on_call, access_files/memory). The tool→capability map is duplicated in PhonePolicyStore.cpp buildToolMap() and policy.py _PHONE_TOOL_CAPS.','There is no server→phone RPC direction at all (events only). Naming hazard: phone.* and PhonePolicyStore already mean telephony.'],
  change:[['daemon DeviceServer.cpp','Accept device.capabilities.report; route device.invoke to the owning socket; add methods to capabilityMap()/tierFor()'],['android ui/phone/PhonePermissionsScreen.kt','Becomes the “Telephony” section of the new Phone Tools page'],['android AndroidManifest.xml','ACCESS_COARSE/FINE_LOCATION, SET_ALARM, <queries> entries (not QUERY_ALL_PACKAGES), camera.flash required=false']],
  add:[['core/src/DeviceCapabilityStore.cpp','Separate from telephony PhonePolicyStore; wire names device.*'],['android device/CapabilityRegistry.kt + DeviceExecutor.kt','Re-check user toggle, OS permission, keyguard and grant expiry before every call; status ok|denied|unavailable|locked|expired|unsupported'],['android device/tools/','TorchTool (setTorchMode / strength on API 33+), BatteryTool, VolumeTool, TimerTool (ACTION_SET_TIMER), AppOpenTool (allow-list), LocationTool (approximate first), ShareComposeTool, DialComposeTool, NotificationPostTool, FilesPickTool (SAF), ScreenCaptureRequestTool'],['computer-use tools_device.py','device.call{device_id, tool, args} → event device.invoke{call_id, tool, args, actor, task_id, expires_at} → device.result{call_id, status, result}'],['android ui/phonetools/PhoneToolsScreen.kt','Toggles, OS status, grants, active indicators, history, tests, emergency stop']],
  issues:[
   ['DeviceCapabilityStore separate from telephony PhonePolicyStore (naming ADR)','core','S','No phone.* collision'],
   ['device.invoke/device.result reverse RPC + device.capabilities.report','daemon','M','Tools visible only while the phone is online'],
   ['CapabilityRegistry + DeviceExecutor with local re-check and structured status','android','L','Revoked/locked/expired → denied or unavailable'],
   ['Tools: torch, battery, volume, timer, app.open, location, share/dial compose, notification.post, files.pick','android','L','Each has a real outcome on the user’s phone'],
   ['tools_device.py MCP adapter through policy','cu','M','Brain toggles the torch with policy honoured'],
   ['Phone Tools page with emergency stop','android','M','Matches the prototype'],
   ['Torch voice command runs locally without waiting on the server (on-device intent parse)','android','M','Works offline; server records it on reconnect'],
  ]},
 E34: {
  now:['voice/VoiceController.kt: push-to-talk; whole WAV to voice.stt (daemon → Mistral Voxtral), replies via voice.tts + TtsPlayer; no streaming partials, VAD or barge-in on the Cindro side (vendored agentphone VadSegmenter, HalfDuplexGate, LocalTtsEngine (sherpa-onnx) could be reused). voice/WakeService.kt loops SpeechRecognizer in a microphone foreground service for “Hey Cindro”.','None of these exist: VoiceInteractionService, ROLE_ASSISTANT, TileService, app shortcuts, MediaProjection, AccessibilityService. A RoleManager request pattern exists only for ROLE_CALL_SCREENING (agentphone CallScreeningCard.kt). Core has VoiceService/VoiceProvider. Desktop has Bridge voiceDictate/voiceSpeak and a sway --toggle binding; Windows hotkey Ctrl+Alt+J.'],
  add:[['android assist/CindroVoiceInteractionService.kt, CindroVoiceSessionService.kt, CindroVoiceSession.kt, res/xml/voice_interaction_service.xml','Manifest service with BIND_VOICE_INTERACTION + stub RecognitionService (required for a valid assistant); ACTION_ASSIST activity fallback'],['android assist/AssistSheet.kt','Face/orb, captions, push-to-talk, waveform, typed fallback, stop, inline approvals (signed), link to app'],['android assist/CindroTileService.kt, res/xml/shortcuts.xml','QS tile, shortcuts, notification action fallbacks'],['android capture/ScreenShareService.kt','FGS type mediaProjection, consent activity, stop action, screen.frame upload'],['android a11y/CindroAccessibilityService.kt','Only in a private product flavor; playstore flavor without it'],['Voice protocol','voice.stream.start/chunk/end, events voice.partial/final, voice.cancel']],
  issues:[
   ['VoiceInteractionService + session + RecognitionService stub; guided ROLE_ASSISTANT selection','android','L','Cindro selectable as default assistant; side key opens the sheet on the user’s phone (per spike)'],
   ['AssistSheet (router places work; no device picker)','android','M','Matches the prototype sheet'],
   ['QS tile, shortcuts and notification action fallbacks','android','S','Each opens the sheet'],
   ['Streaming STT/TTS with VAD and barge-in (reuse agentphone pieces)','core','L','Interrupt within budget'],
   ['MediaProjection screen share with consent, indicator and stop','android','M','Cancel means no frames'],
   ['Product flavors private/playstore; optional AccessibilityService in private only','android','M','Play build has no autonomous accessibility'],
   ['Lock-screen limits; voice never approves','android','S','Locked request refused'],
   ['WakeService off by default; HotwordDetector only where supported','android','S','Opt-in only'],
   ['Desktop voice: Meta+Space push-to-talk overlay using the engine without hijacking input','desktop','M','Overlay works on Linux and Windows'],
  ]},
 E35: {
  now:['No capture/inbox backend (no CaptureStore or capture.* RPC). Desktop “Inbox” today is PhoneInboxTab.qml (Twilio SMS). Android has no ACTION_SEND share target; JarvisRepository.pushFile (file.push, single-frame base64) has no callers. Extension has captureVisibleTab for the engine but no capture-to-inbox and no contextMenus.'],
  add:[['core/src/CaptureStore.cpp + pipeline','capture.begin{name, mime, size, sha256, note, target_bot} → capture.chunk → capture.commit, capture.list/update/retry/archive, event capture.updated; isolated parsing'],['android capture/ShareReceiverActivity.kt, CaptureQueue.kt, CaptureUploadWorker.kt','SEND/SEND_MULTIPLE for image/*, PDF, text (links), audio/*; offline queue; resumable chunked WorkManager upload'],['desktop InboxPage.qml (DropArea), web pages/inbox.tsx, extension “Send to Cindro” context menu','Same capture protocol']],
  issues:[
   ['capture.* protocol: chunked, resumable, sha-verified; CaptureStore','core','L','Items persist; states broadcast'],
   ['Pipeline: validate → extract (text/vision/transcribe) → classify/dedupe → facts/tasks/dates → route → reconcile → propose/execute authorized → evidence','core','L','Mock-trial photo routed to Brief'],
   ['Isolated parsing, type/malware checks, quotas, encryption; embedded instructions are data','core','M','Injection test passes'],
   ['Android share target + offline queue + chunked upload','android','M','PDF shared offline uploads after reconnect'],
   ['Android Inbox tab: states, preview, destination bot, editable fields, retry, archive','android','M','Matches the prototype'],
   ['Desktop InboxPage with drop + web inbox upload','desktop','M','Dropped file becomes an inbox item'],
   ['Extension contextMenus “Send to Cindro” (page, link, selection, image, screenshot)','ext','S','Lands in the inbox'],
  ]},
});


/* ───────── Fixes from the independent plan reviews ───────── */
function bdMerge(D, M){ for(const [id, d] of Object.entries(M)){ const cur=D[id]||(D[id]={}); for(const [k,v] of Object.entries(d)){ if(k==='extraIssues') cur.extraIssues=(cur.extraIssues||[]).concat(v); else cur[k]=v; } } }
bdMerge(BUILD_DETAIL, {
 E45: {m:'M3', t:'Connector broker (Google, GitHub, Canvas)', dirs:['003','008','002','017','019','022'], builds:'core Connectors (OAuth start/status), secrets.json refresh tokens',
  now:['connectors.oauth_start/status exist and refresh tokens already sit in secrets.json, but Google connectors are stdio MCPs only the brain can call; there is no daemon-side reader for Calendar/Gmail/Drive/Canvas and no GitHub API client (only `gh pr create` in GitOps.cpp ~98).'],
  add:[['core/src/ConnectorBroker.cpp','Typed read/action APIs: Google Calendar/Gmail/Drive, GitHub (PRs, diffs with line numbers, checks and step logs, comments, rerun, request review, reply, merge), Canvas (courses, assignments, due dates); tokens stay server-side; per-agent scopes; revoke'],['RPCs','connector.list/scopes/revoke, connector.<source>.query/action — all actions through policy.decide']],
  issues:[
   ['ConnectorBroker core: server-held tokens, per-agent scopes, revoke, audit','core','L','Revoke removes access immediately; tokens never reach models or apps'],
   ['GitHub read + actions (PR list/detail/diff/checks/step logs/comments, rerun, request review, reply, merge) through policy','core','L','Forge’s app drills down on real data; merge asks'],
   ['Google Calendar/Gmail/Drive readers (scopes the user picked) + calendar proposals (no silent edits)','core','M','Briefing reads the real calendar'],
   ['Canvas reader (courses, assignments, due dates)','core','M','Sage’s app shows real assignments'],
   ['Scope review and connection management UI (desktop, web, Android)','desktop','M','Each scope visible and revocable'],
   ['Connector data only through the broker for App SDK, BriefingBuilder and search indexers','core','S','No component holds its own token'],
  ]},
 E02: {extraIssues:[
   ['Acceptance traceability matrix: every per-direction Acceptance bullet and global rule → test/script ID; generator fails on gaps','scripts','M','Pending count published; no untested bullet'],
   ['Stage each end-to-end scenario into gates with one final milestone; CI checks every step maps to an epic at or before its gate','scripts','S','Gate map checked in CI'],
   ['Test: rules survive memory compaction, model swaps and restarts (global rule 3)','scripts','S','Passes on a live jarvisd'],
 ]},
 E27: {extraIssues:[
   ['LaptopClaudeBrain: Brain adapter that proxies a Claude-profile bot’s turns to claude-sessions on the laptop (newest Claude Code and models)','core','L','Claude bot can use the newest models when the laptop is on'],
   ['Laptop supervisor implements the blocking permission hook (policy.decide before execution), effort and skill materialization; server mode disables all Claude mirrors','outpost','M','Native tool denied before execution on the laptop; no ~/.claude on the server'],
   ['Remaining operations as supported: logs, artifacts, skills_sync; OS sandbox and output redaction in the supervisor; real-auth offline-recovery prototype','outpost','M','Contract tests cover every advertised operation'],
 ]},
 E19: {extraIssues:[
   ['Android handles notify.event: urgency channels, digest, reconnect replay, bot face icon','android','M','Briefing arrives with the laptop off; no duplicate after reconnect'],
   ['Android nav per 040: Home / Bots / Inbox / Search / Settings (phone tools, files and modes live inside Settings)','android','S','Same five destinations as desktop'],
   ['Android boot sequence from real status: tap to skip, setting, reduced-motion fade','android','S','Parity with desktop'],
 ]},
 E11: {extraIssues:[['Global stop control on desktop, web, Android, assistant sheet and TUI + per-agent/device/tool/domain switches in Security; no fingerprint needed','desktop','M','Stop reachable in ≤2 taps everywhere with all models down; reconciliation report shown']]},
 E15: {extraIssues:[['Proactive settings panel + chat tools: briefing time, check-ins (daily/weekly/one-off), rules, background budget, optional wake signal — on desktop, web and Android','desktop','M','Any rule can be paused from the phone']]},
 E10: {extraIssues:[
   ['Desktop LockGate / handleAuthRequest fail closed when the phone is unreachable (recovery PIN path instead)','daemon','S','Test: no phone → no silent approval'],
   ['ADR: background delivery without Firebase on the user’s phone (FGS type, battery exemption, Doze latency); no degraded approval path below API 30','android','S','Measured latency recorded'],
 ]},
 E13: {extraIssues:[
   ['Per-turn/tool detail record on the event stream: policy layer + rule IDs, route + reason, duration, model/provider, tokens, evidence refs','daemon','M','Detailed chat shows all six on desktop, web and Android'],
   ['bots.panel RPC: suggestions (hideable), current activity, computer state, app, tasks, library (files, memory, skills), voice & brain','core','M','Panel shows no client-invented data'],
 ]},
 E14: {extraIssues:[
   ['Brains & voice settings: profile cards per bot, judge/escalation selectors (admin + fingerprint), health/test button; per-bot “voice and brain” in the panel','desktop','M','Unsupported combinations flagged; agents cannot write'],
   ['Provider auth health and expiry alerts (server Codex, laptop Claude)','core','S','Expired auth shows on Home and blocks only affected tasks'],
 ]},
 E06: {extraIssues:[['Placement hints only from the task spec or explicit user words (“use my real screen”); remove per-message target pickers (e.g. coworker target=agent) on every surface; location label on every task','core','M','Prototype routeWork cases pass; UI test finds no picker']]},
 E21: {extraIssues:[['Initial ingestion with a fact-review card, optional voice choice, and the briefing question last (creates the schedule)','core','M','First run ends with reviewed facts and a scheduled briefing']]},
 E32: {extraIssues:[
   ['Live app-build cards in the setup chat (code stream, stage chips, preview) — shared with E21','desktop','M','Every hired bot and the executive publish v1'],
   ['App runtime: SDK streaming + pagination, cache and offline snapshot, timestamps and loading/empty/error/offline/stale states, lazy load + idle suspend, health monitor, source viewer, pin summaries to the executive, temporary project workspaces','web','L','Refresh uses no model call; stale state visible offline'],
 ]},
 E41: {extraIssues:[['Backup manifest covers every 033 state class (identities/config, sessions/checkpoints, memory/graph, skills, app source/releases, policies/audit, schedules, connector config, sync mappings, file-based stores); separate vault recovery procedure','pkg','M','Clean-host restore brings back apps, skills, agents and policies']]},
 E39: {extraIssues:[['Event sources for mail (via the broker), VM health, file/sync changes and task/agent events','core','M','Each becomes a normalized, deduplicated event']]},
 E33: {extraIssues:[['Remaining device tools: vibration, media controls, alarms, contacts and calendar with granular consent, camera/mic only in a visible authorized session, phone.interaction.request/stop; per-category/agent/task grants','android','M','Each returns a structured status on the real phone']]},
 E34: {extraIssues:[['Assist-structure / screenshot context from VoiceInteractionSession with per-use consent and secure-window exclusion','android','M','Deny means nothing is captured']]},
 E36: {extraIssues:[['Indexers for workspace files, claude-sessions, objectives, captures, app metadata and CI runs; encrypted local index, per-domain quotas and backpressure','core','M','030 acceptance query finds a PR, a code session and a skill']]},
 E35: {extraIssues:[['Desktop clipboard/explicit screenshot capture, voice notes and text entry on every surface, direct capture to a chosen bot; trust-domain egress check before vision/transcription','desktop','M','A business capture is never sent to a disallowed provider']]},
 E12: {extraIssues:[['Vault panel: add/list/delete credentials typed outside any transcript, bound to bot profile and trust domain','desktop','M','A password never appears in events or logs']]},
 E43: {extraIssues:[['wss for device and client WebSockets, or an ADR accepting tailnet encryption only; device transport/capability-routing/offline-reconciliation ADR','daemon','S','Decision recorded and tested']]},
 E01: {extraIssues:[['Schema test: no surface or spec exposes animation, eye or head pickers','docs','S','Face-spec schema test passes']]},
 E28: {extraIssues:[['Finding → skill proposal; CI/PR outcome capture; cross-repo leak test','core','M','Unrelated repo receives nothing']]},
 E26: {extraIssues:[['Sync mappings/status UI on desktop, web and Android; laptop installer sets up the sync peer; project mirror-mode ADR','pkg','M','Mappings manageable from any device']]},
});

/* Opus review additions */
bdMerge(BUILD_DETAIL, {
 E24: {m:'M2'},
 E45: {extraIssues:[
   ['OAuth for a headless cindro-core: consent started on a paired client, refresh tokens kept server-side only, short-lived scoped tokens','core','M','Google and GitHub connect from the laptop; no token in any worker context or tool output'],
   ['Calendar writes are a policy ask, separate from suggestions; approved edit writes exactly once','core','M','A suggestion never writes'],
   ['Gmail/Drive feed the event bus (mail events) and capture email references','core','S','A new mail produces one normalized event'],
 ]},
 E27: {extraIssues:[
   ['Blocking permission hook in the supervisor → approval.request → fingerprint proof → allow/deny (timeout denies)','outpost','L','A native Bash call blocks until a valid proof'],
   ['Supervisor writes --mcp-config pointing laptop Claude at the cindro-core gateway with a session-scoped token','outpost','M','Laptop Claude sees exactly the granted tools'],
   ['claude_session_approvals/respond_approval operations; diff and test tabs in the CLI big view (desktop, web, Android)','outpost','M','Phone and laptop see the same diffs and test results'],
 ]},
 E03: {extraIssues:[
   ['Server role keeps ClaudeBrain only for the pinned Claude Code 2.1.112 (separate server login via setup-token; no ~/.claude mirrors from the laptop); guard runs after skills and MCP tests','core','S','Only the pinned version is ever launched on the server'],
   ['Migrate today’s laptop state (sessions, memories, skills, agents, schedules, secrets re-wrapped) to cindro-core, then disable the laptop jarvisd','pkg','M','One authority; store diff shows no data loss'],
 ]},
 E09: {extraIssues:[
   ['A judge profile that uses the Claude CLI routes to the laptop and fails closed when the laptop is offline','core','S','Laptop off → ask, never allow'],
   ['Judge runs shadow-only (logs verdicts, decides nothing) until a minimal shadow replay is promoted with a fingerprint proof and eval report','core','M','No autonomous verdicts before promotion'],
 ]},
 E20: {extraIssues:[['Extension connects through the laptop lend agent; driving the real Chrome is an approval-gated lent tool','ext','M','browser_* on the real Chrome needs a fingerprint approval']]},
 E10: {extraIssues:[
   ['Recovery PIN set up during onboarding; entry on an admin client; lost-phone flow (revoke, enrol the new phone’s keys with the recovery PIN or the old phone)','core','M','Lost phone revoked, new keys enrolled, incident logged'],
   ['Device-PIN key usable only after a BiometricPrompt error/lockout; method recorded in audit','android','S','PIN without a fingerprint failure is impossible'],
 ]},
 E26: {extraIssues:[['workspace.history/restore with a restore panel; lend agent installs and maps the sync peer on Linux laptop and Windows PC (windows/ separately), mapping approved by fingerprint','outpost','M','A deleted file is restored; mapping syncs both ways']]},
 E31: {extraIssues:[['Propagation tests: a blocked prerequisite never completes downstream work; duplicate events or restarts create no duplicate tasks; locked events stay intact','core','S','015 acceptance passes']]},
 E42: {extraIssues:[['Global-rules conformance suite: one CI test per rule 1–9 (rules survive compaction, model swap and restart; Bot Studio/bots.identity.set schema has no animation, trick or idle fields)','scripts','M','Runs on every PR']]},
 E02: {extraIssues:[
   ['Per-surface prototype parity checklist (desktop, web, tui, Android) used by the M4 exit criterion','docs','S','Checklist committed'],
   ['Nightly acceptance run on a disposable cindro-core VM starts once E03’s installer lands (M1)','ci','S','First nightly run green on the installer VM'],
 ]},
 E18: {extraIssues:[['Honest “not available yet” states for panel/nav features that land in later milestones (search, inbox, computer, app, library)','desktop','S','No dead or fake UI before the feature lands']]},
 E13: {extraIssues:[['Newly hired bots start in Observe or Supervised (default until the E38 stage store lands)','core','S','A new bot cannot write on day one without approval']]},
});

BUILD_DETAIL.E02.extraIssues.unshift(['CI runs outpost-mcp and proxmox-mcp pytest and go test ./outpost-agent/... (none run in CI today)','ci','S','Jobs green on every PR']);


/* Decisions from the user (DECISIONS.md) turned into work */
(function(){ const D=BUILD_DETAIL; const add=(id,iss)=>{ (D[id]=D[id]||{}).extraIssues=((D[id]||{}).extraIssues||[]).concat(iss); };
 add('E27',[
  ['PTY mode: claude-sessions runs the real interactive Claude Code in a hidden pseudo-terminal on the laptop and streams it to Cindro; keystrokes go back (subscription sign-in)','outpost','L','Full Claude Code TUI usable inside Cindro; nothing opens on the laptop screen'],
  ['Terminal view on every surface for the full-screen CLI (desktop QML, web xterm, Android) with keyboard input, resize and copy','desktop','L','You can type, answer prompts and press keys in Cindro'],
  ['Check current Claude Code terms and limits for subscription use driven this way; record in the ADR','docs','S','ADR states what is allowed'],
 ]);
 add('E04',[['Dual-boot Victus: one physical laptop with two OS identities (Fedora, Windows), never online together; per-OS lend settings and Claude Code; queued work runs on the first OS that can do it','core','M','Booting into Windows lends Windows tools; Linux-only work waits for Fedora']]);
 add('E10',[['Validate fingerprint keys, notifications and lock-screen approvals on the Galaxy S25+ (One UI)','android','S','All approval flows pass on the S25+']]);
 add('E34',[['S25+ side key: verify One UI long-press → Digital assistant opens Cindro; document the setting in setup','android','S','Side key opens the sheet on the S25+']]);
 add('E23',[['CPU-budget defaults for a 4 vCPU VM (6 max): 2–3 awake desktops, low-fps thumbnails, capped live streams, per-desktop CPU quotas, background deferral under load','core','M','Seven bots run within 4 vCPU without starving chat']]);
 add('E12',[['Vaultwarden integration: dedicated “Cindro” collection via a service login limited to it; per-site “log in by itself” vs “ask me each time” (fingerprint); un-sharing removes access','core','M','Cindro sees only the shared collection; whole vault never readable']]);
 add('E09',[['Pluggable judge providers: Anthropic, OpenAI, Gemini, any OpenAI-compatible API, Codex CLI on the server, Claude Code CLI on the laptop (fails closed when offline); warn when judge = acting model','core','M','Any configured provider works; laptop-off Claude judge never allows']]);
 add('E41',[
  ['Termux package cindro-backup: nightly at a set time (termux-job-scheduler/Termux:Boot) plus catch-up when Termux opens; pulls the encrypted backup over Tailscale; verifies manifest + hashes; retention; storage check','pkg','L','A missed night is caught up on next Termux open; every copy verifies'],
  ['Restore from the phone to a new cindro-core using the recovery passphrase (key never stored with the backup)','pkg','M','Clean-host restore from the phone copy brings everything back'],
 ]);
 add('E03',[['Installer targets Fedora KDE for the cindro-core VM (DECISIONS.md: Fedora KDE)','pkg','S','Installer runs on a fresh Fedora KDE VM']]);
})();


/* Round 3 decisions: memory vision (MEMORY_VISION.md), GitHub App, per-bot folders */
(function(){ const D=BUILD_DETAIL; const add=(id,iss)=>{ (D[id]=D[id]||{}).extraIssues=((D[id]||{}).extraIssues||[]).concat(iss); };
 add('E16',[
  ['MemoryProvider abstraction over the four layers (working, episodic, semantic, procedural); replace the hand-wired Hermes hooks','core','L','Each layer has its own store, API and budget; no single text bucket'],
  ['Per-bot private memory + permission-based shared memory; executive “life model” (responsibilities, preferences, projects, deadlines, goals) kept current','core','M','Each bot sees its own memory and only the shared memory it is allowed'],
  ['Compaction contract: decisions, constraints, unfinished work and evidence references kept verbatim; compaction history recorded per session','core','M','Long-chat test keeps every decision and open item'],
  ['history.expand / memory.expand tool: the model pulls the exact original turns or tool output when a summary is not enough','core','M','Model recovers an exact earlier detail after compaction'],
  ['Per-provider context windows and capabilities (Claude, Codex, local, API models) drive the compiler’s budgets','core','S','Switching to a smaller model shrinks the injected context correctly'],
  ['Session-start context for laptop Claude Code and Codex through the gateway; generated project instructions (CLAUDE.md / AGENTS.md sections) from scoped project memory only — never private memories','core','M','A new Claude session gets its project context; no private facts in project files'],
  ['Capture memories from Claude Code and Codex: session events, hooks and task-completion reports become memory candidates','core','M','Something Claude Code learned on the laptop is recallable in Cindro'],
  ['Credential guard: passwords, OAuth tokens and raw secrets can never be stored as memories (redactor on every write)','core','S','Secret-pattern test rejects the write'],
  ['Deletion cascade: deleting a memory removes its search index rows, embeddings, graph edges, summaries and derived memories','core','M','No trace remains in any index'],
  ['Migrate existing memories into the layered schema with provenance “imported”','core','S','All current memories preserved and typed'],
  ['Memory UI: what each bot remembers, private vs shared, search/filter, edit/correct/pin/delete, sources and evidence (desktop, web, Android)','desktop','L','Matches MEMORY_VISION §10; default view stays clean'],
  ['Memory UI: memories retrieved per conversation, context usage and compaction history, sharing controls between agents','desktop','M','“Why did it know that?” answerable from the chat'],
  ['Memory acceptance suite: persistence across devices, conversations, server restarts and model changes; permission isolation; retrieval accuracy; outdated info; compaction; deletion','scripts','L','All pass on a live cindro-core'],
  ['Token-efficiency benchmark: compiled context vs naive history injection on real sessions','scripts','M','Fewer tokens per turn with equal or better recall'],
 ]);
 add('E28',[
  ['Schema covers race conditions, architectural limitations, where-to-look pointers (files, classes, functions, systems), unresolved problems and user corrections','core','S','Each kind recordable and searchable'],
  ['Automatic capture from Claude Code (claude-sessions events and hooks) and Codex sessions, with verified vs hypothesis status','core','M','A Claude Code discovery becomes a finding without being asked'],
  ['Revalidation when code changes: findings whose files or symbols changed are marked stale and rechecked before reuse','core','M','Changed code flags its findings'],
  ['Acceptance: a collision edge case found in Voidcraft Prime is injected into the next collision task, which adds or runs its regression test','scripts','M','Next agent checks the edge case without being told'],
 ]);
 add('E40',[
  ['Dreaming extracts lessons from successful and failed work and organizes related discoveries','core','M','Lessons appear with evidence links'],
  ['Repeated-workflow detection proposes new skills (user approves)','core','M','A repeated procedure becomes a skill proposal'],
  ['Connect knowledge across authorized agents and projects only','core','S','No cross-domain link without permission'],
  ['Dreaming settings: schedule, event triggers, model and token budget per bot (desktop, web, Android)','desktop','M','Budget respected; can be paused'],
  ['Guard: dreaming never overwrites user-stated preferences, verified facts or permanent security rules','core','S','Test with conflicting model suggestion keeps the user fact'],
 ]);
 add('E37',[['Graph-aware retrieval in the context compiler (relevant neighbours of the task’s entities, permission-filtered)','core','M','Deadline impact reaches the right bot without leaking other domains']]);
 add('E45',[
  ['Cindro GitHub App (its own identity): manifest setup, install on the user’s personal account and their dad’s org, per-repo permissions, installation tokens kept on the server','core','M','Installed on both; Cindro acts as the app, not as the user'],
  ['GitHub App webhooks reach the private server (relay or funnel per ADR) with signature checks; polling fallback','core','M','Events arrive; webhook down → polling keeps working'],
  ['First wave = GitHub App + personal Google; school Google and Canvas move to a later wave','docs','S','Plan and setup chat reflect the order'],
 ]);
 add('E21',[['Setup chat and “new bot” flow: pick the bot’s laptop folder (per OS on the dual-boot Victus); it syncs both ways with the bot’s server workspace','desktop','M','A new bot’s folder appears on both sides'],]);
 add('E26',[['Bots request more folders through an approval (fingerprint); approved folders join the two-way sync automatically','core','S','Request → approve → syncing']]);
})();


/* E00 removed: decisions live in DECISIONS.md. Technical checks folded into the epics that need them; each epic lists the decisions it builds on. */
(function(){ const D=BUILD_DETAIL; const add=(id,iss)=>{ (D[id]=D[id]||{}).extraIssues=((D[id]||{}).extraIssues||[]).concat(iss); }; const dec=(id,list)=>{ (D[id]=D[id]||{}).decisions=list; };
 add('E27',[['Verify the Victus Claude Code CLI before building: version, PTY and stream output, resume by session ID, blocking permission hooks, interrupt, skills folders, `claude setup-token` sign-in','outpost','S','Checklist of supported operations recorded in DECISIONS.md']]);
 add('E16',[['Research Claude Code memory, auto memory, compaction and context engineering, then benchmark FTS5 + local CPU embeddings and token estimators','core','M','Findings and numbers recorded; compiler budgets set from them']]);
 add('E13',[['Design doc: private vs shared memory, inbox delivery, which permissions bots inherit, how schedules, notifications and budgets interact','docs','S','Doc merged before E13 build issues start']]);
 add('E14',[['Find what each provider reports (usage, limits, resets) vs what must be estimated','core','S','Table per provider in the usage code docs']]);
 add('E45',[['Register the Cindro GitHub App and personal Google OAuth client with minimum scopes','core','S','App and client exist; scopes documented']]);
 dec('E03',['Server OS: Fedora with KDE','VM budget: 4 vCPU (6 max), RAM as needed','Codex sign-in on the server: under discussion (E00.04)']);
 dec('E04',['Devices: Android Galaxy S25+ and one Victus laptop dual-booting Fedora and Windows (two OS identities, never online together)']);
 dec('E09',['Judge: user-selectable — Anthropic, OpenAI, Gemini or any OpenAI-compatible API, Codex CLI on the server, Claude Code CLI on the laptop (fails closed when off); starts in shadow mode']);
 dec('E10',['Phone: Galaxy S25+, private install (minSdk 30 is fine)']);
 dec('E19',['Phone: Galaxy S25+, private install; Android only (no iOS)']);
 dec('E34',['Phone: Galaxy S25+ — verify side key → Digital assistant; private build keeps the accessibility helper']);
 dec('E12',['Passwords: existing self-hosted Vaultwarden, only a dedicated “Cindro” collection; per site “log in by itself” or “ask me each time” (fingerprint)']);
 dec('E14',['Each bot picks its brain: ChatGPT subscription (Codex), Claude subscription (Claude Code), Gemini API, OpenAI API or Claude API','GPU only in the Victus; server runs embeddings on CPU']);
 dec('E22',['“Windows PC” = the Victus booted into Windows']);
 dec('E23',['VM budget 4 vCPU (6 max): 2–3 bot desktops awake at once']);
 dec('E26',['Each bot’s laptop folder is chosen when the bot is created or set up; two-way sync; bots ask for more folders (approval); per-OS paths']);
 dec('E21',['Setup chat picks each bot’s laptop folder','Phone setup on the Galaxy S25+ (private install)']);
 dec('E27',['Claude Code runs on the user’s Claude subscription','Full interactive Claude Code CLI inside Cindro (hidden PTY on the laptop)','Whether Claude bots can also run on the server: under discussion (E00.04)']);
 dec('E32',['Embed the web engine in the desktop app (apps open inside Cindro)']);
 dec('E41',['Nightly encrypted backups to the phone through a custom Termux package; recovery passphrase kept by the user']);
 dec('E45',['Cindro’s own GitHub App on the personal account and the dad’s org','Personal Google first; school Google and Canvas later']);
 ['E16','E28','E29','E36','E37','E40'].forEach(id=>dec(id,['Memory vision is binding: MEMORY_VISION.md']));
})();


/* E00.04 decided: everything runs on the server */
(function(){ const D=BUILD_DETAIL; const add=(id,iss)=>{ (D[id]=D[id]||{}).extraIssues=((D[id]||{}).extraIssues||[]).concat(iss); };
 add('E14',[
  ['ServerClaudeBrain: Claude-subscription bots run on cindro-core through pinned Claude Code 2.1.112 (last Node release; R710 has no AVX), signed in with `claude setup-token`, auto-update off, sandboxed','core','L','A Claude bot keeps working with the laptop off'],
  ['Model picker per Claude bot shows only the models the pinned 2.1.112 supports on the server; newer Claude models are offered only when the laptop runs the newest Claude Code','core','S','No silent model failures'],
  ['VM CPU type “host” so SSE4.2/POPCNT reach the guest (needed by Node and Claude Code 2.1.112)','pkg','S','claude --version runs in the VM'],
  ['ChatGPT-subscription bots via the official Codex app-server / Sign in with ChatGPT inside Cindro (no full Codex CLI turn per message); verify current OpenAI terms for personal use','core','M','A Codex-subscription bot answers through app-server'],
  ['Watch for an official non-AVX Claude Code build and move off 2.1.112 when one exists','docs','S','Tracked in DECISIONS.md'],
 ]);
 (D.E03=D.E03||{}).decisions=['Server OS: Fedora with KDE','VM budget: 4 vCPU (6 max), RAM as needed','Everything runs on the server, including Claude-subscription bots on pinned Claude Code 2.1.112 (older models)'];
 (D.E14=D.E14||{}).decisions=['Each bot picks its brain: ChatGPT subscription (Codex), Claude subscription (Claude Code), Gemini API, OpenAI API or Claude API','Claude-subscription bots run on the server with pinned Claude Code 2.1.112 (older models); newest Claude models only via the laptop','ChatGPT subscription through the official Codex app-server / Sign in with ChatGPT','GPU only in the Victus; server runs embeddings on CPU'];
 (D.E27=D.E27||{}).decisions=['Claude Code runs on the user’s Claude subscription','Full interactive Claude Code CLI inside Cindro (hidden PTY on the laptop)','Server bots use the pinned older Claude Code; the laptop runs the newest for coding sessions'];
})();

if(typeof module!=='undefined'){ module.exports={BUILD_DETAIL, bdApply}; }
else bdApply(BUILD, BUILD_DETAIL);
