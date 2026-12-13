# Cindro simulated prototypes: screen, flow and feature inventory

Generated from `inventory.json` (the machine-readable source every prototype reads). Scope is `app/docs/FEATURES.md`: all 178 items plus X1-X10. Every feature maps to exactly one place where you can see and try it; screens also list every feature they touch.

Counts: **56 screens**, **28 overlays**, **20 flows**, **188 features** (178 + 10 cross-cutting).

Platforms: Windows is a simulated 1440x900 app window (with a simulated Windows desktop around it); Android is a simulated 390x844 phone. Both are scaled to fit the page.

## Navigation

- Windows nav: Home · Bots · Inbox · Search · Settings, plus pinned bot faces. Title bar: connection pill, device dots, mode chip, STOP.
- Android nav: Home · Bots · Inbox · More (STOP tile lives in More).
- Inbox segments: Needs you · Updates · Messages & calls. Stage tabs: Computer · App · Code · Browser · Canvas · Replay.
- Settings sections: You (set-you, set-modes, set-voice); Bots (set-bots, set-bot-brains, set-memory, set-skills, set-routines, set-chief); Connections (set-accounts, set-tools, set-devices, set-this-device, set-folders, set-phone-calls, set-remote-machines); Permissions (set-permissions, set-safety, set-security); Vault (set-vault); Usage & updates (set-usage, set-updates).

## Screens and overlays by group

### System

- **Wake** `wake` (screen, Windows + Android): A 2 to 4 second boot where the executive face wakes up while Cindro really connects to cindro-core.
  - Features: P.boot-sequence, N.daemon-connect-local, P.bot-faces
  - States: playing, skipped, no-token, server-unreachable, reduced-motion
- **Connect this PC** `connect` (screen, Windows): First-run choice on Windows: run Cindro Core on this PC, or connect to a Cindro Core that runs on another machine.
  - Features: N.install-mode-switch, N.tailnet-discovery, N.remote-core-pairing, C.remote-desktop-client-role, P.devices-lending, N.lend-settings, N.remote-presence-heartbeat
  - States: choose-mode, searching, tailscale-missing, enter-code, wrong-code, paired, identity-changed, switching-mode (restarting)
- **Cindro Core is not reachable** `core-unreachable` (screen, Windows + Android): The honest page every view falls back to when cindro-core cannot be reached: no fake data, always an action.
  - Features: X9, P.no-dead-ends, P.offline-state
  - States: reconnecting, unreachable-after-3-tries, no-token, core-shutting-down
- **Connection pill and banners** `connection-banner` (overlay, Windows + Android): The title-bar connection pill and the banners for reconnecting, catching up, waiting to send and identity changes.
  - Features: A.connection-status, C.reconnect-auth, N.offline-outbox, X6, N.daemon-connect-local
  - States: online, connecting, reconnecting, unreachable, caught-up, outbox, identity-changed
- **Plain-words error** `error-card` (overlay, Windows + Android): Any error turned into what happened, why, and one fix.
  - Features: X3, X1, X4
  - States: each-error-kind
- **STOP everything** `stop-everything` (overlay, Windows + Android): Hold to stop every bot at once; resume needs your phone.
  - Features: P.emergency-stop, C.emergency-stop, A.security-center
  - States: idle, holding, stopped, resuming
- **Locked** `lock-gate` (overlay, Windows): Cindro on this PC is locked until you unlock it with your phone or a PIN.
  - Features: A.desktop-lock, N.lock-gate-security
  - States: locked, waiting-for-phone, denied, wrong-pin, unlocked
- **Confirm with This will** `confirm-sheet` (overlay, Windows + Android): Every committing action explains exactly what will happen first.
  - Features: C.config-tools-devices, A.security-center
  - States: open, working, done, failed
- **About this device** `about-device` (overlay, Windows + Android): Explains why some things are hidden on a phone or remote PC.
  - Features: X8
  - States: phone, remote-pc
- **File sent to you** `file-offer` (overlay, Windows + Android): A bot sends a file to your phone or PC.
  - Features: C.file-offers
  - States: offered, saved, too-big

### Setup

- **Setup chat** `setup-chat` (screen, Windows + Android): The whole first run happens as one chat with Cindro: every setup step is a card, the nav stays hidden until "You're set".
  - Features: A.onboarding, P.first-chat-setup, P.secure-key-cards, P.pick-brain-signin, P.connector-cards, P.setup-card-kinds, P.bot-faces, A.models-signin, A.vault-browser-profiles, P.phone-calls, A.voice
  - States: found-tools, fresh-pc, waiting-for-you, signing-in, sign-in-error, card-later, skipped-all, done
- **Pair your phone** `phone-pair-scanner` (screen, Android): The Android first-run pairing step: scan the QR shown on the PC, or type the code.
  - Features: C.qr-pairing, A.devices-pairing-lending
  - States: camera-permission, scanning, typing, pairing, paired, expired-code, wrong-network
- **Set up this phone** `phone-setup` (screen, Android): A resumable stepper after pairing so the phone can alert you, stay connected and approve with your fingerprint.
  - Features: P.phone-pair-setup, C.approval-key-enrolment, P.phone-tools
  - States: step-1..5, permission-denied, fingerprint-not-enrolled, done
- **Sign in in your browser** `browser-signin` (overlay, Windows + Android): The simulated browser step for Google, GitHub, Claude and ChatGPT sign-in, with Cindro waiting.
  - Features: N.google-oauth-loopback, A.connectors
  - States: waiting, connected, cancelled, timed-out
- **Show me around** `coach-tour` (overlay, Windows + Android): A skippable 4-stop tour after setup: Home, Now, Bot panel, STOP.
  - Features: P.first-chat-setup
  - States: stop-1..4, done

### Home

- **Home** `home` (screen, Windows + Android): A calm room where your bots live as faces, with what needs you first.
  - Features: P.home-dashboard, P.bots-nav-pinning, N.system-stats, N.widgets-canvas, P.offline-state, P.bot-apps, A.settings-prefs, N.remote-presence-heartbeat, A.proactive
  - States: simple, detailed, empty (no bots yet), offline-cached, stopped
- **Now** `now` (screen, Windows + Android): What is happening right now across all bots, what comes next, and the Queue (a rail on desktop, a sheet on Android).
  - Features: A.jobs-workers, P.activity-status-line, C.tasks-queue-schedules, A.schedules-checkins
  - States: busy, quiet (nothing running), offline
- **More** `an-more` (screen, Android): The Android fourth tab: everything that is not Home, Bots or Inbox.
  - Features: C.emergency-stop, P.bots-nav-pinning, X8
  - States: normal, stopped (Resume with fingerprint)
- **Mode chip** `mode-chip` (overlay, Windows + Android): The title-bar chip showing the current mode, why, and what comes next.
  - Features: P.modes, A.modes
  - States: active, override, leaving-backlog

### Bots

- **Bots** `bots` (screen, Windows + Android): Every bot once, as a face with its live status line; tap opens its one chat.
  - Features: A.bots-team, P.one-chat-per-bot, P.activity-status-line, P.bot-faces, P.bots-nav-pinning
  - States: normal, one bot (new user), offline
- **Bot panel** `bot-panel` (screen, Windows + Android): Everything about one bot: what it is doing, its tasks, and its library.
  - Features: P.bot-panel, A.notes, A.memory, A.files-workspaces, C.action-history, C.mobile-workspace, N.bot-desktop-streams, M.subagent-tree
  - States: activity, tasks, library, no-app-yet, offline
- **Bot studio** `bot-studio` (screen, Windows + Android): Make a bot look and sound like you want, with a live preview of every face state.
  - Features: P.bot-studio, P.bot-faces, A.bots-team
  - States: editing, saving, saved
- **Hire a bot** `hire-sheet` (overlay, Windows + Android): Cindro proposes a bot; you tweak and hire it.
  - Features: C.team-proactive-modes-connectors, A.bots-team
  - States: proposal, waiting-for-fingerprint, born

### Chat

- **Chat** `chat` (screen, Windows + Android): The one standing chat with a bot (here: Cindro), with every kind of inline card.
  - Features: A.chat-sessions, C.chat-sessions, N.chat-sessions, P.reply-chips, P.copy-button, P.thinking-indicator, P.question-cards, P.chat-history-windowed, P.simple-detailed, P.setup-card-kinds, N.voice-dictation, N.speak-replies, N.clipboard-image-paste, C.offline-outbox, X4, X6, A.widgets-canvas
  - States: idle, streaming, thinking, working (Queue), offline-outbox, stopping, stopped, empty (new bot), error
- **Chat in plan mode** `chat-plan` (screen, Windows + Android): A chat where the bot may only plan: it presents a plan you approve before it builds.
  - Features: A.plan-mode, M.live-todo-plan-card
  - States: planning, plan-ready, building, changes-requested
- **Coding task in chat** `chat-coding` (screen, Windows + Android): Forge's chat with a live coding task on the laptop, prompts, diffs and the no-dead-ends checklist.
  - Features: P.coding-workers, P.job-cards-stop, P.talk-while-working, P.no-dead-ends, C.jobs-questions-coding, M.subagent-tree, A.coding-agents, A.files-workspaces
  - States: running, needs-ok, laptop-offline, missing-setup, stopping, stopped, done
- **Co-worker chat** `chat-coworker` (screen, Windows + Android): Pilot works on its own desktop while you chat; a live peek shows its screen inside the chat.
  - Features: N.coworker-session, N.agent-desktop-mirror, P.watch-takeover
  - States: starting, live, no-frames (re-watching), stopped
- **Slash menu** `slash-menu` (overlay, Windows + Android): Type / in any composer for commands, skills, bots and brains.
  - Features: M.slash-palette-quick-switcher, A.skills-commands-review
  - States: open, filtered, no-match

### Stage

- **Stage · Computer** `stage-computer` (screen, Windows + Android): Full-screen live view of a bot's computer, with take-over controls.
  - Features: A.agent-desktops-takeover, X7, C.live-mirror-remote-drive, N.agent-pointer-stream, N.personal-desktop-control, P.big-views
  - States: live, you-are-driving, paused, no-frames, needs-fingerprint (Android)
- **Stage · Code** `stage-code` (screen, Windows + Android): The live terminal of a coding task, grown from its card.
  - Features: P.big-views, N.clipboard-copy, P.coding-workers
  - States: live, waiting-for-ok, finished, laptop-offline
- **Stage · Browser** `stage-browser` (screen, Windows + Android): Watch and drive the bot's browser.
  - Features: N.in-app-browser
  - States: live, loading, not-running
- **Stage · App** `stage-app` (screen, Windows + Android): A bot's own small app running in a sandbox.
  - Features: P.bot-apps
  - States: running, no-app-yet, error
- **Stage · Canvas** `stage-canvas` (screen, Windows + Android): All Live cards for a chat laid out big.
  - Features: A.widgets-canvas, N.widgets-canvas, N.widget-popout
  - States: cards, empty
- **Stage · Replay** `stage-replay` (screen, Windows + Android): Replay a finished chat or task step by step.
  - Features: M.session-replay
  - States: paused, playing, at-end

### Inbox

- **Inbox · Needs you** `inbox-needs-you` (screen, Windows + Android): Everything waiting for your decision: OKs, questions, server questions and file conflicts.
  - Features: A.approvals-actions, N.approvals-and-questions, P.approval-fingerprint, P.question-cards, N.bot-folder-sync, P.proxmox-fleet
  - States: items, all-clear (empty), waiting-for-phone, answered-elsewhere
- **Inbox · Updates** `inbox-updates` (screen, Windows + Android): Briefs, alerts, things bots noticed, and reviews of what bots want to remember or learn.
  - Features: A.proactive, P.proactive-chief, A.skills-commands-review, A.memory
  - States: items, empty, quiet-hours
- **Inbox · Messages & calls** `inbox-messages` (screen, Windows + Android): Messages from your bots and the outside world, calls, and things you captured.
  - Features: M.phone-inbox-messages, A.phone-calls, P.inbox-capture, A.bots-team, P.phone-calls
  - States: items, empty, offline (deletes queued)
- **Approval sheet** `approval-sheet` (overlay, Windows + Android): The focused approval: desktop waits for your phone; phone asks for your fingerprint.
  - Features: P.approval-fingerprint, C.signed-approvals, A.approvals-actions
  - States: open, waiting-for-phone, pin-entry, locked-out, resolved, apply-error

### Search

- **Search** `lens` (screen, Windows + Android): Find anything (Ctrl K): chats, memories, skills, tasks, notes, settings, commands.
  - Features: P.global-search, M.slash-palette-quick-switcher
  - States: empty-query (recent), results, no-results (with Ask Cindro)

### Phone

- **Call** `call` (screen, Windows + Android): A call with a bot or that a bot is making for you, live.
  - Features: P.phone-calls, M.agent-phone-inapp-calls, A.phone-calls
  - States: dialing, ringing, live, you-took-over, ended, failed, no-line-set-up (checklist)
- **Red alert and conference** `war-room` (screen, Windows + Android): Get every bot on one call or group chat when something is urgent.
  - Features: M.war-room-conference
  - States: idle, confirm, live, ended
- **Texts** `an-sms` (screen, Android): Android: the phone's texts that bots read and send through the SIM.
  - Features: M.sms-agent-device-sms, C.phone-calls
  - States: threads, permission-needed, empty
- **Screening a call** `call-screening` (overlay, Windows + Android): A bot answers an unknown caller for you and shows it live.
  - Features: M.call-screening-live
  - States: screening, you-took-over, ended

### Voice

- **Voice** `voice` (screen, Windows + Android): Hands-free talking with Cindro: a big orb that listens, thinks and speaks.
  - Features: A.voice, C.voice-ptt, C.wake-word, N.voice-mode-handsfree, P.voice, N.speak-replies
  - States: listening, thinking, speaking, no-mic, muted

### Windows

- **Windows desktop** `win-desktop` (screen, Windows): The simulated Windows desktop around the app, so tray, toasts, overlays and launching can be felt.
  - Features: N.single-instance-windows, N.single-instance-linux, N.tray-icon, N.autostart-and-launcher
  - States: window-shown, window-hidden, docked, driving
- **Dock mode** `dock` (screen, Windows): The compact Cindro docked to the right edge, the same layout as the phone.
  - Features: N.window-modes-windows, N.window-modes-linux
  - States: docked, floating
- **Cindro is using your computer** `driving-overlay` (overlay, Windows): Shown over the real Windows screen when a bot uses it.
  - Features: N.takeover-driving-overlay, N.driving-demo, N.agent-pointer-stream, P.watch-takeover
  - States: driving, stopped
- **Allow use of your screen** `consent-prompt` (overlay, Windows): Asked on this PC before a bot uses your real desktop or Chrome.
  - Features: N.windows-local-consent
  - States: asking, allowed, denied, expired
- **Tray menu** `win-tray-menu` (overlay, Windows): The Cindro tray icon and its menu.
  - Features: N.tray-icon
  - States: normal, needs-you (amber dot)
- **Windows notifications** `win-toast` (overlay, Windows): Toasts for approvals, finished turns and reminders.
  - Features: N.desktop-notifications, N.scheduled-reminders, P.notifications, N.windows-local-consent
  - States: approval, done, reminder, consent
- **Summon bar** `summon-bar` (overlay, Windows): Win+Space (or Ctrl+Alt+J) opens a floating bar to ask Cindro anything from anywhere.
  - Features: N.global-hotkey, P.voice
  - States: open, listening, sent
- **Popped-out Live card** `popout-card` (overlay, Windows): A Live card in its own small always-on-top window.
  - Features: N.widget-popout
  - States: live, stale

### Android

- **Phone home screen** `an-home-screen` (screen, Android): Android launcher with Cindro widgets.
  - Features: C.live-widgets-home, C.launcher-preview-widget, C.bot-face-widget, C.deep-links
  - States: online, offline, locked (no refresh), revoked (previews wiped)
- **Notification shade** `an-shade` (overlay, Android): Android notifications from Cindro, in their channels.
  - Features: C.bg-connection-service, C.routed-notifications, C.fcm-push, C.deep-links, P.notifications
  - States: connected, disconnected, many
- **Lock-screen approval** `an-lock-approval` (overlay, Android): Approve or deny from the lock screen.
  - Features: C.lockscreen-approval, C.signed-approvals
  - States: locked, sheet, approved, denied
- **Fingerprint prompt** `an-fingerprint` (overlay, Android): The system fingerprint prompt before anything sensitive (never before STOP).
  - Features: C.capability-tiers, C.signed-approvals
  - States: prompt, recognised, failed, key-changed (re-enrol)
- **Unlock your PC** `an-unlock-desktop` (overlay, Android): The phone approves unlocking Cindro on the PC.
  - Features: C.desktop-unlock-2fa
  - States: asking, approved, expired
- **Quick settings tile** `an-qs-tile` (overlay, Android): Pull down quick settings and tap Cindro to talk.
  - Features: P.voice, C.voice-ptt
  - States: idle, listening
- **Share to Cindro** `an-share-target` (overlay, Android): Share anything from another app to a bot.
  - Features: P.inbox-capture
  - States: sheet, sent, queued-offline
- **Incoming call** `an-incoming-call` (overlay, Android): A bot calls you (or a call comes in) full screen, even on the lock screen.
  - Features: M.agent-phone-inapp-calls, C.phone-calls
  - States: ringing, missed, answered

### Settings

- **Settings · You** `set-you` (screen, Windows + Android): Your look and preferences: theme, Simple or Detailed, motion, startup, notifications.
  - Features: A.settings-prefs, X10, N.reduced-motion, N.autostart-and-launcher, P.settings-grok, P.design-tokens, P.simple-detailed, N.desktop-notifications
  - States: normal, saving, error-rollback
- **Settings · Modes** `set-modes` (screen, Windows + Android): Modes like Focus, Work, Driving and Sleep that change how bots behave.
  - Features: A.modes, P.modes
  - States: normal, override-active
- **Settings · Voice** `set-voice` (screen, Windows + Android): Voices for Cindro and each bot, your cloned voices, and call voices.
  - Features: C.voice-library, N.voice-clone-library, M.call-voice-profiles, A.voice, C.wake-word
  - States: list, recording, processing, no-mic
- **Settings · Bots** `set-bots` (screen, Windows + Android): Manage the team: each bot's stage, style, archive, and (Detailed) how bots work together.
  - Features: N.rpc-team-jobs-ops, A.bots-team, P.security-permissions
  - States: normal, waiting-for-fingerprint
- **Settings · Brains** `set-bot-brains` (screen, Windows + Android): Which brain each bot uses for chatting, working and phone calls.
  - Features: P.per-bot-models, A.models-signin, C.models-auth-usage
  - States: normal, testing, test-failed (plain words + fix)
- **Settings · Memory** `set-memory` (screen, Windows + Android): What your bots remember about you and your work.
  - Features: P.memory-ui, C.memory-skills-agents-notes, A.memory
  - States: list, empty, exporting
- **Settings · Skills** `set-skills` (screen, Windows + Android): Skills your bots know and custom / commands.
  - Features: P.skill-studio, A.skills-commands-review, M.slash-palette-quick-switcher
  - States: list, editing, empty
- **Settings · Routines** `set-routines` (screen, Windows + Android): Things bots do on a schedule, check-ins, and workflows.
  - Features: A.schedules-checkins, C.tasks-queue-schedules, M.workflows
  - States: list, empty, needs-fingerprint (phone)
- **Settings · Chief of staff** `set-chief` (screen, Windows + Android): How Cindro watches email and life for you and when it tells you.
  - Features: P.proactive-chief, A.proactive, C.team-proactive-modes-connectors
  - States: normal, paused, waiting-for-fingerprint
- **Settings · Accounts** `set-accounts` (screen, Windows + Android): Google, GitHub and Canvas accounts and which bot may use them.
  - Features: A.connectors, N.github-app-connect, P.connector-cards
  - States: connected, not-connected, expired (Reconnect), waiting-for-browser
- **Settings · Tools & add-ons** `set-tools` (screen, Windows + Android): Tool connections and Add-ons that give bots more abilities.
  - Features: A.mcp-plugins, N.rpc-settings-and-catalog
  - States: list, testing, test-failed, waiting-for-fingerprint
- **Settings · Devices** `set-devices` (screen, Windows + Android): Your computers and phones, and coding agents on each laptop.
  - Features: A.devices-pairing-lending, A.coding-agents, C.heartbeat-liveness, N.coding-provider-local, N.devices-and-pairing, C.config-tools-devices
  - States: list, laptop-detail, installing, device-offline
- **Settings · This device** `set-this-device` (screen, Windows + Android): What bots may use on this computer or phone.
  - Features: N.lend-settings, N.windows-sharing-provider-setup, N.windows-chrome-connect, C.device-provider, P.phone-tools
  - States: normal, setup-pending, waiting-for-fingerprint
- **Settings · Folders** `set-folders` (screen, Windows + Android): Each bot's folder kept in sync between machines.
  - Features: N.bot-folder-sync, P.files-sync
  - States: synced, syncing, conflict, offline
- **Settings · Phone calls** `set-phone-calls` (screen, Windows + Android): Your bots' phone number and what they may do over the phone.
  - Features: A.phone-calls, C.phone-calls, M.relay-puck-mode, M.sms-agent-device-sms, M.call-screening-live
  - States: not-set-up, set-up, verifying, error
- **Settings · Remote machines** `set-remote-machines` (screen, Windows + Android): Remote machines and the Proxmox server your bots can work on.
  - Features: A.remote-machines, P.proxmox-fleet, X2
  - States: list, long-action-running, hidden-on-phone
- **Settings · Permissions** `set-permissions` (screen, Windows + Android): How much bots may do on their own, with problems and fixes first.
  - Features: A.policy-autonomy, P.security-permissions, X5, C.security-policy
  - States: normal, waiting-for-fingerprint, needs-recovery-pin, applied
- **Settings · Safety reviewer** `set-safety` (screen, Windows + Android): The second brain that checks risky actions, and the House rules it follows.
  - Features: A.security-reviewer, N.local-judge-runner
  - States: normal, testing, proposed-change
- **Settings · Safety & record** `set-security` (screen, Windows + Android): Off switches, Restore points, allowed sites, incidents and the Activity record.
  - Features: A.security-center, C.emergency-stop, P.emergency-stop
  - States: normal, stopped, verifying, exported
- **Settings · Vault** `set-vault` (screen, Windows + Android): Keys, passwords, sign-ins and bot browser profiles, kept in Cindro's vault.
  - Features: A.vault-browser-profiles, A.models-signin, P.secure-key-cards, C.approval-key-enrolment
  - States: list, adding, signing-in
- **Settings · Usage** `set-usage` (screen, Windows + Android): How much the brains are used, limits and resets, budgets, and backups.
  - Features: P.usage-backups, C.models-auth-usage
  - States: normal, near-limit, limited
- **Settings · Updates & about** `set-updates` (screen, Windows + Android): App and Core updates, version, status and diagnostics.
  - Features: A.updates, N.auto-update, N.launch-flags-and-diagnostics, A.connection-status
  - States: up-to-date, update-ready, updating, restart-needed
- **Custom page** `custom-page` (screen, Windows + Android): A page Cindro Core adds at runtime (for example "Homelab"), with its own commands and status segments.
  - Features: M.manifest-custom-pages
  - States: loaded, changed (refreshed), empty

### Devices

- **Add a device** `pair-sheet` (overlay, Windows): Pair a phone, a computer or a browser from this PC.
  - Features: N.devices-and-pairing, N.chrome-extension-guide, A.devices-pairing-lending
  - States: waiting, expiring, expired, paired, phone-setup-progress

## Flows

### First run: the setup chat `first-run-setup` (Windows + Android)

1. wake: the face fades in, blinks, says hello (Skip available)
2. setup-chat: "Hey, I'm Cindro. What should I call you?" → type Sam
3. setup-chat: "Checking what's already here" rows tick in (Codex, Claude Code, Tailscale, GitHub)
4. Branch A (found): one "Use them" card → proof "I asked Codex: Say hi in five words…"
5. Branch B (fresh PC): Sign in to a brain tiles → ChatGPT device code (code, Copy and open, 15:00 ring) → optional "Show me an error" → fix → "Signed in · ChatGPT" + proof; or Claude Code / Local model / API key vault card
6. setup-chat: "What do you want me for?" chips → "That's 5 quick cards, about two minutes"
7. Cards in order (each with a proof and Later): GitHub, voice & chattiness, laptop for coding, Google (browser-signin), phone line key + test call, "What I can do on this PC" preview
8. At any time: ask "What's the difference between Codex and Claude?" (answered, card stays); paste a key (paste guard makes a vault card); say "skip all that"
9. Your phone: QR → "I scanned it" → the same chat appears on the phone → fingerprint approval test
10. Optional "Moving from another PC?" card restores everything from your Core
11. Bots born: Forge, Atlas, Echo faces form → first task chip "Check my repos for open pull requests" → task card → proof
12. "You're set, Sam" summary (later items have Do it now) → Show me around (coach-tour) or Start a task → nav fades in → home

Features: A.onboarding, P.first-chat-setup, P.pick-brain-signin, P.secure-key-cards, P.connector-cards, P.setup-card-kinds, P.boot-sequence

### First run on the phone `first-run-android` (Android)

1. wake on the phone
2. phone-pair-scanner: scan the QR on the PC (or Type it instead)
3. phone-setup: notifications → keep awake → fingerprint approvals → recovery PIN → what bots may use here (Later on each)
4. Cindro's chat opens on the phone; the PC's pair card ticks ✓ live
5. home (Android bottom nav)

Features: C.qr-pairing, P.phone-pair-setup, C.approval-key-enrolment, P.phone-tools

### Connect another PC to your Cindro Core `connect-client-pc` (Windows)

1. connect: choose "Connect to my Cindro Core"
2. Find my server → homebox · 23 ms (or Tailscale missing → Open Tailscale)
3. Enter the 6-digit code made on the host (pair-sheet > Computer)
4. Choose what bots may use on this computer
5. Title shows "Streaming from cindro-core · 23 ms" and a laptop dot; host-only settings are hidden (about-device)

Features: N.install-mode-switch, N.tailnet-discovery, N.remote-core-pairing, C.remote-desktop-client-role, P.devices-lending, X8

### Approve something a bot wants to do `approve-command` (Windows + Android)

1. A dashed "Checking if this needs your OK…" ghost appears in Atlas's chat
2. It fills: "Atlas wants to send an email to Dana Ruiz"; face turns amber; Inbox count goes up; a toast / heads-up fires
3. Read why, rule, risk, "If you approve: Atlas sends 1 email to Dana. Only this once."; pick Once / For this task / Always
4. PC: Approve → "Waiting for your phone" (approval-sheet) → phone fingerprint; or Use recovery PIN
5. Phone: Approve → fingerprint (an-fingerprint) → double tick; or from the lock screen (an-lock-approval)
6. Card collapses to "Approved once · by your phone · 10:42"; on the other device "Answered on your phone"
7. Alternative: Deny… → "Tell Atlas what to change" → Request changes

Features: A.approvals-actions, P.approval-fingerprint, C.signed-approvals, C.lockscreen-approval, N.desktop-notifications

### Start a task and stop it `start-stop-task` (Windows + Android)

1. Type "Find out why the build is failing" in Forge's chat → bubble ◌ → ✓
2. Face thinks; ghost task card "Investigating the build failure · Starting · 0:01"
3. Live step "Reading CI logs · 0:12" with hairline; Detailed shows the steps
4. Keep talking: Send becomes Queue ("Will send after this step")
5. Stop on the card → "Stopping…" → "Stopped" (grey, no sound); or Stop in the status line stops all the chat's tasks

Features: P.job-cards-stop, P.talk-while-working, P.activity-status-line, A.jobs-workers

### A coding task on the laptop `coding-task` (Windows + Android)

1. Forge starts "Fix the failing test" with Claude Code on thinkpad
2. Coding card shows last 3 lines; tap → stage-code
3. "Claude Code wants to: edit 3 files" → Allow
4. Laptop goes offline → "Laptop offline: waiting for it to come back" → back
5. Diff card → Commit → Open pull request
6. If setup is missing: checklist card with in-place fixes

Features: P.coding-workers, A.coding-agents, P.no-dead-ends, A.files-workspaces

### Connect a laptop and coding agents `connect-laptop-coding` (Windows + Android)

1. On the host: set-devices > Add a computer (pair-sheet QR + code + 5:00)
2. On the laptop: connect flow with the code
3. set-devices > thinkpad > Coding agents: Install Cursor (4-line progress) → Sign in Codex
4. Turn Sharing on, add a shared folder

Features: A.coding-agents, N.coding-provider-local, A.devices-pairing-lending

### Pair the phone from the PC `pair-phone-from-desktop` (Windows + Android)

1. pair-sheet > Phone: 240 px QR, code 482 913, 5:00 ring (Get a new code at 0)
2. Phone scans → "Paired" → QR tile flips into the phone tile ✓
3. Mirror checklist ticks as phone-setup runs
4. A phone dot appears in the title bar; approvals now go to the phone

Features: N.devices-and-pairing, C.qr-pairing, P.phone-pair-setup

### STOP everything `stop-everything-flow` (Windows + Android)

1. Hold STOP (title bar, tray menu, or More > STOP tile) for 600 ms; "This will:" line shows what stops
2. Every face goes to Paused; red banner "Everything is stopped · Resume on your phone"; sends fail with "STOP is on"
3. On the phone: Resume → fingerprint → everything resumes

Features: P.emergency-stop, C.emergency-stop, A.security-center

### Unlock the PC with your phone `unlock-desktop-from-phone` (Windows + Android)

1. lock-gate on the PC: "Unlock with your phone"
2. Phone: an-unlock-desktop notification → Approve with fingerprint
3. PC unlocks; or PIN fallback; or Deny

Features: A.desktop-lock, C.desktop-unlock-2fa, N.lock-gate-security

### Watch a bot, take over, and real-screen use `watch-and-take-over` (Windows + Android)

1. chat-coworker: start Pilot as a co-worker; live peek
2. Open big → stage-computer; Take the controls; give back
3. Pilot asks to use your real screen → consent-prompt (Allow once)
4. driving-overlay: pill + glowing cursor over the win-desktop; Esc stops it

Features: N.coworker-session, A.agent-desktops-takeover, N.windows-local-consent, N.takeover-driving-overlay, P.watch-takeover

### Calls: a bot calls for you, screens and calls you `phone-call` (Windows + Android)

1. Echo asks to call Dr. Lee's office → approve (call)
2. call: "On a call · 1:42" with live transcript → Take over or let it finish → call card summary
3. Unknown caller → call-screening → Take over / End
4. Echo calls you back → an-incoming-call → Accept

Features: P.phone-calls, M.call-screening-live, M.agent-phone-inapp-calls

### Capture something and send it to a bot `capture-and-route` (Windows + Android)

1. Phone: share a screenshot from another app → an-share-target → pick Scout → Send (queued if offline)
2. PC: drop a PDF receipt on the window
3. inbox-messages > Captures: "Sent to Scout", what was pulled out, Re-route

Features: P.inbox-capture

### Lose the connection and come back `offline-and-reconnect` (Windows + Android)

1. connection-banner: "Reconnecting in 4 s · Retry now"
2. Send two messages: "2 waiting to send"
3. After 3 failures: core-unreachable page with Find my server
4. Back online: messages send in order, "Caught up · 3 new"

Features: P.offline-state, C.offline-outbox, N.offline-outbox, X6, X9

### Hire a bot `hire-a-bot` (Windows + Android)

1. bots: Cindro suggests "A bot for your bills?" → hire-sheet
2. Edit name, body, colour, brain → Hire (fingerprint on phone)
3. Face is born; bot-studio to fine-tune

Features: A.bots-team, P.bot-studio, C.team-proactive-modes-connectors

### Morning brief and standing orders `chief-of-staff` (Windows + Android)

1. inbox-updates: morning brief after quiet hours → Play
2. Mark items Later / Not important / Always tell me
3. set-chief: add standing order "File receipts from Chase into Drive" → approve with fingerprint

Features: A.proactive, P.proactive-chief

### Summon from anywhere and talk `summon-and-voice` (Windows + Android)

1. win-desktop: press Win+Space → summon-bar
2. Hold the mic → voice: listening → thinking → speaking
3. Phone: quick settings tile (an-qs-tile) or "Hey Cindro"

Features: N.global-hotkey, P.voice, C.voice-ptt, C.wake-word

### Moving from another PC `move-from-another-pc` (Windows)

1. setup-chat: "Moving from another PC?" card → pick your Core / recovery kit
2. Fingerprint on the phone
3. Bots, memories and vault restored; proof "Found 5 bots, 312 memories"

Features: A.vault-browser-profiles, A.onboarding

### Plan first, then build `plan-then-build` (Windows + Android)

1. chat-plan: switch the composer to Plan
2. Forge fills the to-do card and presents a plan
3. Request changes with a note → new plan → Approve & build

Features: A.plan-mode, M.live-todo-plan-card

### Answer a question from the home server `homelab-question` (Windows)

1. inbox-needs-you: "vm-104 disk is 92% full: grow or clean up?"
2. Pick "Clean up old downloads"
3. set-remote-machines shows "Still working · 1:20 (can take up to 5 min)" then done

Features: P.proxmox-fleet, X2

## Feature id → where

| Feature | Title | Platforms | Where | How to experience it |
|---|---|---|---|---|
| X1 | Frames | W L A | Plain-words error (`error-card`) | Pick "Garbled reply" in the error gallery: instead of raw text you see "Core sent a reply I couldn't read · Try again". |
| X2 | Correlate by id, never by order | W L A | Settings · Remote machines (`set-remote-machines`) | Press Restart on vm-104: the row shows "Still working · 1:20 (can take up to 5 min)" while every other screen keeps answering; it never says "timed out". |
| X3 | Error codes mapped to plain words and a fix: | W L A | Plain-words error (`error-card`) | Step through the error gallery: each code (not allowed, out of date, locked out, STOP is on…) becomes one plain sentence plus one fix button. |
| X4 | Idempotency | W L A | Chat (`chat`) | Go offline (toolbar), send "Book the table", come back online: the bubble goes Waiting to send → Sent exactly once. Double-click Approve on a card: the second click shows "Already done". |
| X5 | Host security proof | W L A | Settings · Permissions (`set-permissions`) | Switch the mode to Run everything: the toggle sits in a third state "Waiting for your fingerprint…" and lands On when the phone approves; with no phone it shows "Set a recovery PIN" in place. |
| X6 | Session events | W L A | Connection pill and banners (`connection-banner`) | Toggle the sim offline and back while a chat is open: a "Caught up · 3 new" marker appears where the missed messages start. |
| X7 | Binary frames: | W L A | Stage · Computer (`stage-computer`) | Open Pilot's computer: live frames update a few times a second; Detailed shows "4 fps · 960 px". |
| X8 | Host-only methods are hidden | W L A | About this device (`about-device`) | On the Android sim open More > About this device: it explains that hooks, updates, unlock approvals and Remote machines are only on the PC; those rows are hidden, not greyed. |
| X9 | No sample data, ever | W L A | Cindro Core is not reachable (`core-unreachable`) | Toolbar "Core unreachable": every page swaps to "cindro-core isn't reachable" with Retry now / Find my server; no sample numbers stay on screen. |
| X10 | Plain-words glossary | W L A | Settings · You (`set-you`) | Switch Simple ↔ Detailed: Simple only ever says chat, task, Needs your OK, Tool connection, Off switch, Restore point; technical names appear only in Detailed panels. |
| A.connection-status | Connect, health, status | W L A | Connection pill and banners (`connection-banner`) | Click the title-bar pill: "Online · cindro-core 0.32 · Brain: ChatGPT · 6 Tool connections"; go offline and back and nothing is lost. |
| A.chat-sessions | Chat with a bot | W L A | Chat (`chat`) | Open Cindro's chat: send text and an image, watch the reply stream, see thinking, tool rows (Detailed), Stop, Load earlier, switch brain from the model chip. |
| A.plan-mode | Plan mode | W L A | Chat in plan mode (`chat-plan`) | Pick Plan in the composer mode pill: "Plan only" lock shows; Forge presents a plan card; press Approve & build or Request changes. |
| A.approvals-actions | Approvals, questions, action history | W L A | Inbox · Needs you (`inbox-needs-you`) | Open Atlas's "Send an email to Dana" card: pick Once / For this task / Always, Approve, or Deny… with a note; questions are answered here too. |
| A.policy-autonomy | Approval mode, rules, Standing OKs, profiles | W L A | Settings · Permissions (`set-permissions`) | Change global and per-bot mode (Auto-review / Run everything / Ask / Read-only), add an "ask before deleting files" rule, revoke a Standing OK, try a rule with Explain. |
| A.security-reviewer | Safety reviewer and House rules | W L A | Settings · Safety reviewer (`set-safety`) | Pick the reviewer brain, press Test, run an evaluation, edit House rules with preview and roll back. |
| A.security-center | Security overview, Off switches, Restore points, Activity record, STOP | W L A | Settings · Safety & record (`set-security`) | Turn Pilot's Off switch on, take a Restore point, block a site, open Incidents, verify and export the Activity record. |
| A.bots-team | Bots, hire, identity, inbox, holds | W L A | Bots (`bots`) | See every bot once with its activity line; Hire a bot from Cindro's suggestion, archive Ledger and restore it. |
| A.jobs-workers | Tasks (jobs) and the Queue | W L A | Now (`now`) | Open Now: live tasks with timers and tails; switch to the Queue board to hold, resume, retry, reassign, re-prioritise or cancel tasks. |
| A.coding-agents | Claude Code / Codex / Cursor on laptops | W L A | Settings · Devices (`set-devices`) | Open thinkpad: Claude Code "Installed & signed in", Codex "Installed · Sign in", Cursor "Not installed · Install" (install streams 4 lines of progress). |
| A.notes | Shared notes | W L A | Bot panel (`bot-panel`) | Bot panel > Library > Notes: add, edit and remove a shared note ("Offsite ideas"). |
| A.memory | Memory | W L A | Bot panel (`bot-panel`) | Bot panel > Library > Memory: Atlas's memories with search, edit, pin and delete. |
| A.skills-commands-review | Skills, custom commands, proposed-write review | W L A | Settings · Skills (`set-skills`) | Skills tab and Commands tab (create /standup); proposed skill writes arrive in Inbox > Updates > Reviews to approve or reject. |
| A.mcp-plugins | Tool connections, Add-ons, gateway | W L A | Settings · Tools & add-ons (`set-tools`) | Add a Tool connection, test it, toggle Claude Code's own tools, install the Notion Add-on, approve a changed tool definition. |
| A.connectors | Accounts (Google, GitHub, Canvas) and per-bot access | W L A | Settings · Accounts (`set-accounts`) | Google and GitHub cards are connected; connect Canvas; change which bots may use Gmail (read on, write asks first). |
| A.schedules-checkins | Routines | W L A | Settings · Routines (`set-routines`) | Add a routine, turn one off, Run now on "Morning brief", edit the Sunday check-in. |
| A.proactive | Briefings, notifications, chief of staff | W L A | Inbox · Updates (`inbox-updates`) | Open the morning brief, then tap Later / Done / Not important / Always tell me / Mute sender on items Cindro noticed. |
| A.modes | Modes | W L A | Settings · Modes (`set-modes`) | Edit when Focus starts, add a Driving mode from phone signals, override with "Focus for 1 h" and clear it. |
| A.settings-prefs | Settings, look, home summary, hooks | W L A | Settings · You (`set-you`) | Change theme, level, motion and notifications; the Home summary updates; every panel ends with Ask Cindro instead. |
| A.models-signin | Brains, sign-in, usage, capacity | W L A | Settings · Vault (`set-vault`) | Vault > Sign-ins: ChatGPT and Claude signed in with health; Sign in again shows the device-code card; Sign out. |
| A.onboarding | First-run onboarding | W L A | Setup chat (`setup-chat`) | Restart setup from the toolbar: the whole first run is one chat with cards, resumable and skippable. |
| A.devices-pairing-lending | Devices, pairing, What bots may use here, Sharing | W L A | Settings · Devices (`set-devices`) | See WORK-PC, thinkpad, Pixel 8 and build-box with status; Add a phone; change what bots may use on a device; remove one. |
| A.agent-desktops-takeover | Bot computers: watch, drive, take over | W L A | Stage · Computer (`stage-computer`) | Watch Pilot's desktop, press Take the controls, click and type, give control back; change the screen-time budget. |
| A.desktop-lock | Desktop lock and unlock with phone | W L A | Locked (`lock-gate`) | Toolbar "Lock": Cindro shows Locked; Unlock with your phone (countdown) or enter a PIN. |
| A.files-workspaces | Files, workspaces, diffs | W L A | Bot panel (`bot-panel`) | Library > Files: browse Forge's folder, rename, delete, upload; open the diff card and Stage / Commit / Open pull request. |
| A.voice | Voice | W L A | Voice (`voice`) | Open Voice from the nav or Win+Space: talk, see captions, hear the reply, interrupt it. |
| A.phone-calls | Phone number, calls, SMS bridge | W L A | Inbox · Messages & calls (`inbox-messages`) | Calls filter: recent calls with transcripts and summaries, missed calls, texts bridged from the phone. |
| A.widgets-canvas | Live cards and canvas | W L A | Stage · Canvas (`stage-canvas`) | Open Canvas from a chat: all Live cards big; save one to Home, pop one out, clear. |
| A.vault-browser-profiles | Vault and bot browser profiles | W L A | Settings · Vault (`set-vault`) | Add a secret (masked, shows only …a3f), see bot browser profiles, export a recovery kit, sync with Vaultwarden. |
| A.updates | Updates | W L | Settings · Updates & about (`set-updates`) | Press Check for updates: "Core 0.33 ready · Update now". |
| A.remote-machines | Remote machines (Outpost) and Proxmox | W L A | Settings · Remote machines (`set-remote-machines`) | Pair build-box with a code, take a screenshot of it, install tools, remove it. |
| C.qr-pairing | Pair a phone by QR or code | A W L | Pair your phone (`phone-pair-scanner`) | On the Android sim: allow camera, scan the QR (or Type it instead with address + code) → "Paired with cindro-core". |
| C.reconnect-auth | Signed reconnect, mutual auth, fp-pin warning | A W L | Connection pill and banners (`connection-banner`) | Toolbar "Server key changed": Android shows a soft warning "Your server's key changed · Check"; Windows blocks with "Pair again". |
| C.capability-tiers | Read / action / biometric gating | A | Fingerprint prompt (`an-fingerprint`) | On the phone edit a routine: the fingerprint prompt comes first. Hold STOP: no fingerprint asked. |
| C.heartbeat-liveness | Heartbeat, caps, lend | A W L | Settings · Devices (`set-devices`) | Pixel 8 shows battery and network; toggle it offline: after 3 missed check-ins it turns "Offline · last seen 2 min ago"; device dots in the title bar update. |
| C.chat-sessions | Chats on the device channel | A W L | Chat (`chat`) | On the Android sim: attach from camera or photos, feel the send tick, a notification for a reply opens that chat. |
| C.offline-outbox | Outbox and resume from the last seq | A W L | Chat (`chat`) | Go offline on the phone and send two messages: both show "Waiting to send" and the title shows "2 waiting"; they send in order when back online. |
| C.signed-approvals | Fingerprint-signed approvals | A | Approval sheet (`approval-sheet`) | On the Android sim open Atlas's approval: title, why, what, risk, safer options; Approve asks for your fingerprint; Deny does not. |
| C.approval-key-enrolment | Set up fingerprint approvals, rotation, recovery PIN | A | Set up this phone (`phone-setup`) | Step 3 Fingerprint approvals then step 4 Recovery PIN; rotation shows in Vault > Recovery PIN. |
| C.lockscreen-approval | Approve or deny from the lock screen and shade | A | Lock-screen approval (`an-lock-approval`) | Toolbar "Lock phone" then "New approval": a redacted heads-up; Deny from the shade, or Approve opens the sheet over the lock screen. |
| C.action-history | Action history and cancel | A W L | Bot panel (`bot-panel`) | Activity tab: actions with states (checking permissions, waiting for your OK, running, done, denied, expired…); Cancel a queued one. |
| C.desktop-unlock-2fa | Unlock the desktop from the phone | A | Unlock your PC (`an-unlock-desktop`) | Lock the PC sim, then on the phone tap "Unlock Cindro on WORK-PC?" → Approve with fingerprint. |
| C.fcm-push | FCM push | A | Notification shade (`an-shade`) | Close the app (toolbar): notifications still arrive in the shade. |
| C.bg-connection-service | Always-connected service | A | Notification shade (`an-shade`) | The ongoing "Cindro connected · Forge running tests" notification with Stop all. |
| C.routed-notifications | Notification channels, Later / Not important | A | Notification shade (`an-shade`) | Notifications in channels (Needs you, Updates, Urgent, Briefs), bot face as icon, Later / Not important actions; duplicates never show twice. |
| C.emergency-stop | STOP, Off switches, incidents, Restore points | A W L | More (`an-more`) | More tab: hold the STOP tile (no fingerprint); Resume needs your fingerprint; Off switches and Restore points are a tap away. |
| C.file-offers | Files sent to the phone | A W L | File sent to you (`file-offer`) | Forge sends build-report.pdf: Open, Share or Save. |
| C.mobile-workspace | Browse, download, upload workspace files | A W L | Bot panel (`bot-panel`) | On the phone: Library > Files lets you browse Forge's folder, download a file and upload a photo. |
| C.voice-ptt | Push to talk and spoken replies | A W L | Voice (`voice`) | On the phone: hold to talk with a level meter; replies play one after another; talk to interrupt. |
| C.voice-library | Cloned voices | A W L | Settings · Voice (`set-voice`) | Voice library: preview, rename, delete a clone, set default. |
| C.wake-word | "Hey Cindro" | A | Voice (`voice`) | Turn on "Hey Cindro", then press the sim's "Say Hey Cindro": push to talk opens; the shade shows "Listening for Hey Cindro" with Stop. |
| C.live-mirror-remote-drive | Watch and drive the agent desktop | A W L | Stage · Computer (`stage-computer`) | On the phone: fingerprint, then watch Pilot's desktop, pinch to zoom, tap to click, Take the controls. |
| C.live-widgets-home | Live cards on the home screen | A | Phone home screen (`an-home-screen`) | Live card widgets in four sizes refreshing about once a minute while unlocked. |
| C.launcher-preview-widget | Saved card previews on the launcher | A | Phone home screen (`an-home-screen`) | Saved card previews; toolbar "Unpair" wipes them. |
| C.bot-face-widget | Bot face home widget | A | Phone home screen (`an-home-screen`) | Cindro's face widget shows its real state; offline when Core is unreachable. |
| C.phone-calls | Agent phone, screening, SMS, phone permissions | A | Settings · Phone calls (`set-phone-calls`) | On the phone: the Android section asks for call and text permissions and a battery exemption so bots can answer, screen and text. |
| C.jobs-questions-coding | Jobs, questions, coding workers | A W L | Coding task in chat (`chat-coding`) | On the phone: the coding card, Allow / Deny chips, answer Forge's question, cancel the task. |
| C.tasks-queue-schedules | Tasks, Queue, Routines, Activity record | A W L | Settings · Routines (`set-routines`) | On the phone: create a routine (fingerprint first); open the Queue and the Activity record. |
| C.memory-skills-agents-notes | Memory, skills, helpers and notes on every device | A W L | Settings · Memory (`set-memory`) | On the phone: Export memory asks for your fingerprint; skills and notes are browsable. |
| C.team-proactive-modes-connectors | Team, chief of staff, modes and accounts on every device | A W L | Hire a bot (`hire-sheet`) | On the phone: Hire asks for your fingerprint; connecting Google and standing orders do too. |
| C.security-policy | Permissions and safety on the phone | A | Settings · Permissions (`set-permissions`) | On the phone: changing mode, Standing OKs or the reviewer asks for your fingerprint. |
| C.models-auth-usage | Brains, sign-in and usage on every device | A W L | Settings · Usage (`set-usage`) | On the phone: limits, resets and usage by bot, same as the PC. |
| C.config-tools-devices | Settings, tools and devices on every device | A W L | Confirm with This will (`confirm-sheet`) | On the phone: Settings > Devices > Unpair this phone → "This will: remove only this phone" → confirm. |
| C.remote-desktop-client-role | Remote Windows/Linux desktop as a client | W L | Connect this PC (`connect`) | Choose Connect to my Cindro Core on a second PC: enter a code made on the host; host-only rows are then hidden on that PC. |
| C.device-provider | Lend a device's tools (Sharing enrolment) | W L | Settings · This device (`set-this-device`) | Sharing row shows "Connected · verified" with the last key rotation. |
| C.deep-links | Notification and widget deep links | A | Phone home screen (`an-home-screen`) | Tap a widget or notification: it opens straight to that chat, bot, unlock sheet, voice or card preview. |
| N.daemon-connect-local | Connect to the local daemon | W L | Wake (`wake`) | The wake shows the real steps finding Core on this PC; toolbar "No token" shows the fix in place. |
| N.remote-core-pairing | Pair with a remote Core as a client | W L | Connect this PC (`connect`) | Enter address + 6-digit code; paired server is remembered; Forget server goes back to local; identity change blocks with Pair again. |
| N.tailnet-discovery | Find Core on the tailnet | W L | Connect this PC (`connect`) | Press Find my server: tailnet machines listed reachable first; "Tailscale isn't running · Open Tailscale" variant. |
| N.remote-presence-heartbeat | Latency label and laptop caps | W L | Home (`home`) | In client mode the title shows "Streaming from cindro-core · 23 ms" updating every few seconds. |
| N.local-judge-runner | Run the Safety reviewer with this laptop's Claude Code | W L | Settings · Safety reviewer (`set-safety`) | "Runs on: thinkpad's Claude Code (no tools, no keys)" with recent checks it answered. |
| N.lend-settings | What bots may use on this computer | W L | Settings · This device (`set-this-device`) | On Windows: What bots may use here (files, desktop, Claude Code on, real screen: ask). |
| N.install-mode-switch | Standalone or client mode | W | Connect this PC (`connect`) | Pick "Run Cindro on this PC" or "Connect to my Cindro Core"; switching shows "Restarting Cindro in client mode…". |
| N.windows-sharing-provider-setup | Sharing setup with the Windows engine | W | Settings · This device (`set-this-device`) | Sharing setup runs with steps Setting up → Waiting for you → Ready; press Run again. |
| N.windows-local-consent | Local consent before using the real Windows desktop or Chrome | W | Allow use of your screen (`consent-prompt`) | Pilot asks to type in Notepad: Allow once / Always for Notepad / Deny on this PC, plus a toast. |
| N.windows-chrome-connect | Chrome provider status | W | Settings · This device (`set-this-device`) | Chrome row "Connected 12 s ago"; when stale, Open Chrome. |
| N.chrome-extension-guide | Add the Chrome/Edge extension | W L | Add a device (`pair-sheet`) | Browser tab: Open extensions page (address copied), Open the extension folder, paste the one-time code. |
| N.window-modes-linux | Float and Dock (layer-shell) | L | Dock mode (`dock`) | Same Float / Dock layout as on Windows (Linux docks as a side panel). |
| N.window-modes-windows | Placement, dock to edge, hide | W | Dock mode (`dock`) | Window menu: Dock right / Float / Hide; size and position are remembered. |
| N.single-instance-linux | Single instance (Linux) | L | Windows desktop (`win-desktop`) | Click the launcher again: the running window toggles instead of a second copy opening. |
| N.single-instance-windows | Single instance (Windows) | W | Windows desktop (`win-desktop`) | Click the Start shortcut while Cindro runs: the existing window comes forward. |
| N.global-hotkey | Global hotkey | W L | Summon bar (`summon-bar`) | Press Win+Space (sim button): the summon bar appears over any app; Change shortcut offers Ctrl+Alt+J. |
| N.tray-icon | Tray icon | W | Tray menu (`win-tray-menu`) | Hover the tray icon for the top activity line; right-click for the menu. |
| N.desktop-notifications | Desktop notifications | W L | Windows notifications (`win-toast`) | Unfocus Cindro and let Forge finish: "Forge finished: build fixed" toast; approvals and consent asks also toast. |
| N.scheduled-reminders | Scheduled reminders | W L | Windows notifications (`win-toast`) | Sunday reminder "Water the plants" shows once and never repeats. |
| N.takeover-driving-overlay | "Cindro is using your computer" overlay | W L | Cindro is using your computer (`driving-overlay`) | Approve Pilot's real-screen ask: the pill "Pilot is using your computer · Esc to stop" and glowing cursor appear; press Esc. |
| N.agent-pointer-stream | Agent cursor | W L | Stage · Computer (`stage-computer`) | The bot's glowing cursor moves and ripples on each click. |
| N.driving-demo | Driving demo cursor (developer only) | W L | Cindro is using your computer (`driving-overlay`) | Toolbar "Demo cursor" plays the cursor path on its own (a developer preview, not product UI). |
| N.agent-desktop-mirror | In-chat peek and Computer view | W L | Co-worker chat (`chat-coworker`) | The small live peek inside Pilot's chat; Open big grows it into Stage. |
| N.bot-desktop-streams | Per-bot thumbnails and big view | W L | Bot panel (`bot-panel`) | Computer thumbnail in the panel head (slow refresh) that grows into the live big view. |
| N.coworker-session | Start a co-worker on its own desktop | W L | Co-worker chat (`chat-coworker`) | Start a co-worker: pick brain and model; it works on its own desktop; Stop. |
| N.in-app-browser | Watch and drive the agent's browser | W L | Stage · Browser (`stage-browser`) | Watch Scout's browser; go back, reload, open a new tab, click a link. |
| N.personal-desktop-control | Take the controls of a bot desktop | W L | Stage · Computer (`stage-computer`) | Take the controls: your clicks and keys go to Pilot's desktop; open an app from Apps. |
| N.voice-dictation | Mic dictation into the composer | W L | Chat (`chat`) | Press the mic in the composer, speak, text appears; the mic is hidden when "No mic" is toggled. |
| N.voice-mode-handsfree | Voice orb | W L | Voice (`voice`) | Hands-free on desktop: it stops listening while thinking or speaking; pick the output device. |
| N.speak-replies | Speak replies | W L | Chat (`chat`) | Press Read aloud on two replies quickly: they play one after the other, never overlapping. |
| N.voice-clone-library | Voice clone library | W L | Settings · Voice (`set-voice`) | Record about 20 s or pick a file to make "Sam's voice", preview it, set default. |
| N.clipboard-image-paste | Clipboard image paste | W L | Chat (`chat`) | Paste an image (sim button): it becomes a chip; with a text-only brain you see "Can't see images · Switch". |
| N.clipboard-copy | Clipboard copy | W L | Stage · Code (`stage-code`) | Copy output in the terminal; Copy on any message shows "Copied". |
| N.system-stats | CPU/RAM/net/GPU | W L | Home (`home`) | Switch to Detailed: CPU, RAM, network and GPU meters refresh live. |
| N.reduced-motion | Follow the OS | W L | Settings · You (`set-you`) | Turn Reduce motion on (or follow the system): faces stop looping, cards fade instead of moving. |
| N.offline-outbox | Offline outbox | W L | Connection pill and banners (`connection-banner`) | Offline sends show "2 waiting to send" in the title; they go out in order on reconnect. |
| N.chat-sessions | Chat sessions | W L | Chat (`chat`) | Composer mode pill: Chat · Plan · Build · Co-worker; "Start as" a custom agent; choose a folder for this chat. |
| N.approvals-and-questions | Approvals and questions | W L | Inbox · Needs you (`inbox-needs-you`) | A card Forge withdrew turns grey "Forge withdrew this"; questions answered on the phone vanish here. |
| N.lock-gate-security | App unlock, STOP, Off switches, passwords | W L | Locked (`lock-gate`) | Type a password into the secure field: dots only, and the chat says "Password used (not shown)". |
| N.widgets-canvas | Live cards canvas, saved cards, home order | W L | Home (`home`) | Saved Live cards on Home; drag to reorder; the order is kept. |
| N.widget-popout | Pop a card out into its own window | W L | Popped-out Live card (`popout-card`) | Pop out the package-tracking card: a small always-on-top window. |
| N.bot-folder-sync | Two-way folder sync per bot | W L | Settings · Folders (`set-folders`) | Forge's ~/Cindro/Forge syncs every 30 s; a conflict keeps both "budget (laptop).xlsx". |
| N.coding-provider-local | Coding agents on this laptop | L (W through Sharing) | Settings · Devices (`set-devices`) | On this laptop: Install Claude Code streams progress lines, then Sign in. |
| N.google-oauth-loopback | Google sign-in through the browser | W L | Sign in in your browser (`browser-signin`) | Connect Google: the browser step shows the consent, Cindro waits (5 min), then "Connected". |
| N.github-app-connect | Connect a GitHub app | W L | Settings · Accounts (`set-accounts`) | GitHub > Use a GitHub app: pick the .pem key file (sim file picker), "Connected as cindro-bot". |
| N.auto-update | Auto update | W L | Settings · Updates & about (`set-updates`) | Update ready → Restart now → "Updated to 1.4.3". |
| N.autostart-and-launcher | Autostart and launcher | W L | Settings · You (`set-you`) | Start with Windows on/off. |
| N.launch-flags-and-diagnostics | Launch flags and diagnostics | W L | Settings · Updates & about (`set-updates`) | Detailed > Diagnostics: run a self-test, take a screenshot, copy the UI log. |
| N.devices-and-pairing | Devices and pairing | W L | Add a device (`pair-sheet`) | Add a phone: QR + code + 5:00 ring; Get a new code at 0; ticks when the phone joins. |
| N.rpc-settings-and-catalog | Settings and catalog panels | W L | Settings · Tools & add-ons (`set-tools`) | Each brain's own Tool connections list (Claude Code's, Codex's) and the Add-on catalog in one place. |
| N.rpc-team-jobs-ops | Team, tasks and operations panels | W L | Settings · Bots (`set-bots`) | Detailed: bot-to-bot threads and resource holds ("Forge holds thinkpad desktop · Release"). |
| P.one-chat-per-bot | One chat per bot | W L A | Bots (`bots`) | Tap Forge: its one chat opens; its tasks are cards inside it, never separate chats. |
| P.bots-nav-pinning | Nav and pinned bots | W L A | Home (`home`) | Nav Home · Bots · Inbox · Search · Settings (phone: Home · Bots · Inbox · More); pin Scout and its face joins the nav. |
| P.simple-detailed | Simple and Detailed | W L A | Chat (`chat`) | Switch Simple ↔ Detailed in the chat header: asides, tool rows and step details appear; the scroll stays where it was. |
| P.activity-status-line | Live activity line | W L A | Bots (`bots`) | Every row's line follows one ladder: Needs your OK > On a call > coding step > step > Starting > Thinking > Done; "Still working · 0:45". |
| P.reply-chips | Reply chips | W L A | Chat (`chat`) | Tap "Thursday works" under Cindro's last message: the chip becomes your bubble. |
| P.copy-button | Copy button | W L A | Chat (`chat`) | Copy on a long reply: the screen shows a "showing the first part" notice, Copy takes it all. |
| P.question-cards | Question cards | W L A | Chat (`chat`) | Answer "Which day works for the offsite?" with an option or your own words; answering late says "Already answered". |
| P.approval-fingerprint | Approval fingerprint | W L A | Approval sheet (`approval-sheet`) | Approve on the PC: the button turns into "Waiting for your phone"; Use recovery PIN (3 tries, then a 30-minute lock). |
| P.job-cards-stop | Task cards and Stop | W L A | Coding task in chat (`chat-coding`) | Stop on the task card → "Stopping…" → grey "Stopped"; Stop in the status line stops every task in the chat. |
| P.talk-while-working | Talk while working | W L A | Coding task in chat (`chat-coding`) | While Forge works, Send reads Queue and shows "Will send after this step"; "On it" appears within 3 s. |
| P.thinking-indicator | Thinking indicator | W L A | Chat (`chat`) | A turn shows "Thinking… 4s" collapsed, then "Thought for 6s". |
| P.chat-history-windowed | Chat history windowed | W L A | Chat (`chat`) | Scroll up: Load earlier; the model chip says "GPT-5 · fell back from Claude: weekly limit". |
| P.secure-key-cards | Secure key cards | W L A | Setup chat (`setup-chat`) | Pick API key: a lock card with one masked field and "Goes straight to Cindro's vault. I never see it."; paste a key into the composer and it is caught. |
| P.first-chat-setup | First chat setup | W L A | Setup chat (`setup-chat`) | Run setup end to end: progress dots fill, Later cards collect in Finish setup, it ends with "You're set". |
| P.setup-card-kinds | Setup card kinds | W L A | Chat (`chat`) | Type "set up my phone" in any chat: the ghost chip "↵ Open phone setup card" brings the pair card back; a worker card says "From Forge's task: Fix the build". |
| P.pick-brain-signin | Pick a brain and sign in | W L A | Setup chat (`setup-chat`) | Choose ChatGPT / Codex: the code in big mono, Copy and open, 15:00 ring, Show me an error → exact error + one fix, then "Signed in · ChatGPT". |
| P.connector-cards | Connector cards | W L A | Setup chat (`setup-chat`) | The Google card: read on, write "asks first", mail watch and save-drafts toggles; Later grants nothing. |
| P.no-dead-ends | No dead ends | W L A | Coding task in chat (`chat-coding`) | Toolbar "Laptop not ready": a checklist card names each missing step with an in-place fix (Install, Turn on sharing, Give Forge access). |
| P.boot-sequence | Boot sequence | W L A | Wake (`wake`) | Restart the app: the wake plays; Skip; under reduced motion it is a short fade. |
| P.bot-faces | Bot faces | W L A | Bots (`bots`) | Faces show only real states (working, thinking, talking, waiting for approval, paused, offline, done) with a text label; tap one for a trick. |
| P.bot-studio | Bot studio | W L A | Bot studio (`bot-studio`) | Change Forge's body to star, colour to orange, personality to Dry & funny; the preview cycles idle → thinking → happy. |
| P.bot-panel | Bot panel | W L A | Bot panel (`bot-panel`) | Open Atlas's panel: head with Pin, tabs Activity / Tasks / Library. |
| P.big-views | Big views | W L A | Stage · Code (`stage-code`) | Stage tabs Computer · App · Code · Browser · Canvas · Replay; Esc (or back) closes. |
| P.coding-workers | Coding workers | W L A | Coding task in chat (`chat-coding`) | The coding card "Claude Code · cindro · thinkpad · no window", live chip, last 3 lines, "1/2 running", modes plan / ask / edit / full. |
| P.per-bot-models | Per bot models | W L A | Settings · Brains (`set-bot-brains`) | Forge: Chat = GPT-5 mini, Work = Claude Code, Phone = Mistral; set a fallback; Use default; Test. |
| P.home-dashboard | Home dashboard | W L A | Home (`home`) | Home: executive face, greeting, "3 things need you", Needs you, Handled, apps, brief, bots, devices. |
| P.devices-lending | Devices and what bots may use | W L | Connect this PC (`connect`) | On a client PC: Find my server, enter the code, choose what bots may use; the title shows latency and device dots. |
| P.phone-pair-setup | Phone pair setup | A | Set up this phone (`phone-setup`) | Walk the 5 steps with Later; finishing ticks the PC's pair card. |
| P.phone-calls | Phone calls | W L A | Call (`call`) | Call a bot (ext 100), "Call me", approve Echo's call request, "On a call · 1:42", live transcript, call card after hang-up. |
| P.proactive-chief | Proactive chief | W L A | Settings · Chief of staff (`set-chief`) | Add VIP Dana Ruiz, set alert levels, add a standing order (fingerprint), pause the chief of staff. |
| P.inbox-capture | Inbox capture | W L A | Inbox · Messages & calls (`inbox-messages`) | Captures filter: a screenshot shared from the phone "Sent to Scout" with what was pulled out; drop a PDF on the window to capture it. |
| P.global-search | Global search | W L A | Search (`lens`) | Ctrl K: search "monitor" → chats, memories, a skill, a task; footer says which sources were searched. |
| P.settings-grok | Six-section Settings with Ask Cindro instead | W L A | Settings · You (`set-you`) | Six sections; every panel ends with Ask Cindro instead, which opens Cindro's chat with the question typed in. |
| P.security-permissions | Security permissions | W L A | Settings · Permissions (`set-permissions`) | Overview first ("No recovery PIN · Set one"), mode picker, plain rules, per-bot mode, stages (raising asks for a fingerprint). |
| P.emergency-stop | Emergency stop | W L A | STOP everything (`stop-everything`) | Hold STOP 600 ms: ring fills, "This will:" line, everything pauses; red banner "Resume on your phone". |
| P.memory-ui | Memory screens | W L A | Settings · Memory (`set-memory`) | Search memories, edit and pin one, see its source, context usage and compactions, dreaming settings, sharing. |
| P.skill-studio | Skill studio | W L A | Settings · Skills (`set-skills`) | Open pr-triage: Markdown preview, edit, history and roll back, assign to Forge, activate. |
| P.bot-apps | Bot apps | W L A | Stage · App (`stage-app`) | Open Scout's Monitor tracker in a sandbox; Atlas shows "hasn't built its app yet". |
| P.watch-takeover | Watch takeover | W L A | Co-worker chat (`chat-coworker`) | The execution label "On Pilot's own desktop" changes to "On your real screen" after you approve; banner and glowing cursor follow. |
| P.files-sync | Files sync | W L A | Settings · Folders (`set-folders`) | See each bot's synced folder and conflicts; on the phone browse authorised files. |
| P.modes | Modes | W L A | Mode chip (`mode-chip`) | Click "Focus until 3:10 pm → Free": reason, switch now; end it and see "3 things waited for you". |
| P.voice | Voice | W L A | Voice (`voice`) | Push to talk, per-bot voices, Win+Space to voice; approvals always need a tap (voice never approves). |
| P.notifications | Notifications | W L A | Windows notifications (`win-toast`) | Stop a running task: no "Task done" toast arrives; a finished one does. |
| P.offline-state | Offline state | W L A | Home (`home`) | Toolbar Offline: a banner, blocks marked "From 3 min ago", and the outbox count. |
| P.phone-tools | Phone tools | A | Settings · This device (`set-this-device`) | On the phone: torch, battery, volume, timers, apps, location, share, dial, notifications, files, screen capture each off / ask / on, with OS permission state. |
| P.usage-backups | Usage, limits and backups | W L A | Settings · Usage (`set-usage`) | Limits and resets (reported vs estimated), budgets and fallbacks, last backup and restore test. |
| P.design-tokens | Design tokens and fonts | W L A | Settings · You (`set-you`) | Dark / Light / Follow system: the whole app re-colours from one token set (the five looks share the same screens). |
| P.proxmox-fleet | Proxmox fleet | W L | Settings · Remote machines (`set-remote-machines`) | Proxmox tab: report, VM questions with option pills and free text (also in Inbox), pinged rules, scout progress, VM profiles. |
| M.agent-phone-inapp-calls | In-app calls with bots (ext 100) | A W L | Incoming call (`an-incoming-call`) | Echo calls you in the app: full-screen incoming call (also on the lock screen); Accept and talk, or Decline. |
| M.call-screening-live | Live screening with Take over / End | A W L | Screening a call (`call-screening`) | An unknown number calls: Echo screens it with a live transcript; Take over or End. |
| M.phone-inbox-messages | Bot-to-user phone messages | A W L | Inbox · Messages & calls (`inbox-messages`) | Echo's message "Dentist moved you to Thu 4 pm" with a priority badge and OK / Call them buttons. |
| M.war-room-conference | Red alert, group chat, conference | A W L | Red alert and conference (`war-room`) | Red alert (confirm sheet first), group chat with all bots, conference roster. |
| M.sms-agent-device-sms | Sms agent device sms | A | Texts (`an-sms`) | Let Echo send texts: a bot-sent text appears "Sent by Echo"; a failed one shows the reason. |
| M.relay-puck-mode | Bluetooth relay puck | A | Settings · Phone calls (`set-phone-calls`) | Bluetooth relay puck: on, "Connected · echo cancelling". |
| M.call-voice-profiles | Call voice profiles | A W L | Settings · Voice (`set-voice`) | Call voices tab: pick a voice and speed for each phone line, play a sample. |
| M.session-replay | Replay | W L A | Stage · Replay (`stage-replay`) | Replay Forge's fix: play at 2×, step, scrub. |
| M.subagent-tree | Subagent tree | W L A | Coding task in chat (`chat-coding`) | Tap "✦ 2" on Forge's chat: two helpers; open one with a breadcrumb back. |
| M.slash-palette-quick-switcher | Slash palette quick switcher | W L A | Slash menu (`slash-menu`) | Type / in a composer: commands, skills, bots, brains; Ctrl K opens Search. |
| M.live-todo-plan-card | Live todo plan card | W L A | Chat in plan mode (`chat-plan`) | The to-do card ticks steps as Forge works; the plan card to approve. |
| M.workflows | Workflows | W L A | Settings · Routines (`set-routines`) | Scout's "Watch monitor prices" with a webhook trigger: URL and token shown once with Copy. |
| M.manifest-custom-pages | Manifest custom pages | W L A | Custom page (`custom-page`) | A "Homelab" page added by Core appears in the nav; its commands are the only buttons. |

## Sample world

One shared sample world for all five prototypes. Monday 14 December, 10:42 am; Sam is in Focus mode until 3:10 pm. Core runs on this Windows PC (WORK-PC); the Linux laptop thinkpad runs coding agents; the Pixel 8 is paired with fingerprint approvals; build-box is a remote machine and pve-1 a Proxmox server. Six active bots (Cindro, Forge, Atlas, Echo, Pilot, Scout) plus archived Ledger, each in a different real face state. Three things need Sam (Atlas email OK, Scout size question, Pilot real-screen ask). Echo is on a live call. Forge is running a coding task. The prototype toolbar (marked once as a simulation) switches platform (Windows / Android), Simple / Detailed, online / reconnecting / unreachable, STOP, lock, and fires events (new approval, incoming call, reminder, file offer, laptop offline, server key changed). All user-typed text is escaped.

Bots: Cindro (Your executive: runs the team; blob, #f4f4f5, calm; idle); Forge (Code and pull requests; star, #ff9f1c, zippy; working); Atlas (Inbox and calendar; drop, #3b82f6, steady; approval); Echo (Phone calls and texts; flower, #f472b6, bouncy; talking); Pilot (This PC and its apps; cloud, #2dd4bf, curious; sleeping); Scout (Research; clover, #22c55e, shy; blocked); Ledger (Bills and receipts; circle, #a855f7, dramatic; offline).
