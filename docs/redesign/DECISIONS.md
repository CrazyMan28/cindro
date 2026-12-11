# Cindro decisions (E00)

Answers to the open design questions in [CINDRO_PLAN.md](CINDRO_PLAN.md), taken with the user one round at a time. **Decisions are not GitHub issues:** they live only in this file, and each build epic in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) lists the decisions it builds on. (The E00 labels below are just names for the questions.) “Pending” means the spike still has to measure or test something before the choice is final.

## Round 1 — 2026-11-29

| Item | Decision | What it changes |
|---|---|---|
| **E00.02** Server OS | **Fedora with KDE** for the `cindro-core` VM. Every bot gets its own desktop during setup so bots never step on each other (036). | Installer, VM image and graphical stack target Fedora KDE; the AppImage glibc issue goes away for the server because builds already run on Fedora. Ubuntu is not planned. |
| **E00.18** Computers | **Android phone + one Victus laptop that dual-boots Fedora and Windows.** There is no separate Windows PC: “Windows PC” in the plan means the Victus booted into Windows. No iOS. | The device registry models one physical laptop with two OS identities that are never online at the same time. Each OS has its own lend settings and its own Claude Code install. Laptop work queued while it was off runs on whichever OS boots next if that OS can do it (e.g. Windows-only apps wait for a Windows boot). Sync folder mappings are per OS. E22 (Windows client) targets the Victus Windows boot. |
| **E00.09** Security judge | **User-selectable, any provider:** API keys for Anthropic (Claude), OpenAI (Codex/GPT), Gemini, or any OpenAI-compatible endpoint; or a CLI model — Codex CLI on the server, or Claude Code CLI on the laptop. | The judge adapter is pluggable (API providers + CLI providers). A Claude Code CLI judge runs only on the laptop and fails closed when the laptop is off (unclear actions wait and ask; never allow). Recommendation: pick a different model from the acting bot so the check is independent. The judge still starts in shadow mode; benchmarks (false allow / false block) are shown before you promote it. |
| **E00.12** Password vault | **Use the user’s existing self-hosted Vaultwarden, but never the whole vault.** Only logins the user puts in a dedicated **“Cindro” collection** are visible to Cindro, through a service login limited to that collection. Per site the user chooses **“bot can log in by itself”** or **“ask me each time”** (fingerprint). | E12 integrates Vaultwarden (Bitwarden-compatible API) instead of building a new vault. The login broker fills only on the bound website; the model never sees passwords; logs, screenshots and clipboard are redacted. A vault panel shows which sites are shared and their auto/ask setting; un-sharing in Vaultwarden removes access. |

## Round 2 — 2026-11-29

| Item | Decision | What it changes |
|---|---|---|
| **E00.03** Claude Code | **Runs on the user’s Claude subscription** on the Victus (no API key). In Cindro the bot panel shows the live session; pressing it opens the **full interactive Claude Code CLI inside Cindro** — the user can type, answer prompts and press keys there. | claude-sessions runs Claude Code in a hidden **pseudo-terminal (PTY) on the laptop** (no window) and streams the real terminal into Cindro; keystrokes go back. Structured events are still parsed for the panel summary, approvals and verification. Every surface gets a terminal view (desktop, web, Android). Current Claude Code terms for this use are checked before building. |
| **E00.10** Phone | **Samsung Galaxy S25+, private install** (sideloaded APK; no Play Store build for now). | Full feature set including the optional accessibility helper; minSdk raised to 30 is fine. Verify One UI side-key long-press → “Digital assistant” opens Cindro; fingerprint keys and notification behaviour tested on the S25+. |
| **E00.11** R710 budget | **4 vCPU (6 max) for cindro-core; RAM as needed.** | CPU is the constraint: about 2–3 bot desktops awake at once, the rest suspended; low-fps thumbnails and capped live streams; per-desktop CPU quotas; background jobs defer under load; footprint measured before defaults are fixed. |
| **E00.17** Backups | **Encrypted nightly backups to the phone through a custom Termux package.** It runs at a set time every night and also catches up when Termux opens if a night was missed; pulls the full encrypted backup (chat history, memories, skills, apps, settings, bots, policies) from cindro-core over Tailscale; stores only encrypted data; keeps several versions and verifies each; restore from the phone to a new server. | New Termux package (`cindro-backup`): termux-job-scheduler / Termux:Boot, Tailscale access, manifest + hash verification, retention, storage check, restore command. The decryption key is a recovery passphrase the user keeps (not stored with the backup). Vault data stays out (Vaultwarden has its own backups). |

## Round 3 — 2026-11-29

| Item | Decision | What it changes |
|---|---|---|
| **E00.06** Memory | **The user’s full memory vision is binding:** [`MEMORY_VISION.md`](MEMORY_VISION.md). All four basic options (remember me across chats, project notes like CLAUDE.md, auto-summarize long chats, dreaming) plus model-independent memory, four layers, a token-aware context compiler, engineering memory with automatic context packs, dreaming with budgets, shared memory with Claude Code and Codex through the gateway, synced skills, a knowledge graph, hybrid retrieval, a full memory UI, and strict security. | E16, E28, E29, E36, E37 and E40 gain issues for every point (see IMPLEMENTATION_PLAN.md); E00.06 becomes a research spike on Claude Code’s memory, compaction and context engineering, then a benchmark. |
| **E00.13** Accounts | **Cindro gets its own GitHub App** that the user installs on their personal account and their dad’s org (not a borrowed personal token), plus **personal Google**. School Google and Canvas are not in the first wave. | E45: GitHub App (own identity, per-repo permissions, installation tokens, webhooks with a polling fallback because cindro-core is private on the tailnet), personal Google OAuth. |
| **E00.05** Folders | **Chosen per bot:** when a bot is created or set up, the user picks its laptop folder; it syncs both ways with the bot’s server workspace automatically; bots can ask for more folders (user approves). Per-OS paths on the dual-boot Victus. | E26/E21: folder picker in bot creation and in the setup chat, per-OS path mapping, request-more-folders approval. |
| **E00.08** App size | **Embed the web engine** in the desktop app; bot apps open inside Cindro. | E32 AppHost with QtWebEngine on Linux and Windows. |

## Round 4 — 2026-11-29

| Item | Decision | What it changes |
|---|---|---|
| **E00.19** GPU | **GPU only in the Victus laptop; none in the server.** | Server embeddings and small models run on CPU; the laptop GPU may be lent for local models only while it is on, never required. |
| **E00.04** Brains | **Everything runs on the server.** Each bot picks its brain: ChatGPT subscription, Claude subscription, Gemini API, OpenAI API or Claude API. **Claude-subscription bots run on cindro-core through the pinned Claude Code 2.1.112** (last Node release; the R710 has no AVX), signed in with `claude setup-token`, with auto-update off and sandboxed. The user accepts that this limits server Claude bots to the models 2.1.112 supports; the newest Claude models are available through the laptop’s current Claude Code (claude-sessions). **ChatGPT subscription** is used through OpenAI’s official Codex app-server / Sign in with ChatGPT, so Cindro does not run a full Codex CLI turn per message. | Plan rule 014 / global rule 2 are amended: the laptop still runs the newest Claude Code for coding sessions, and the server may run only the pinned older release. E14 adds ServerClaudeBrain and the ChatGPT app-server route; the VM CPU type must be `host`. Watch for an official non-AVX build and move off 2.1.112 when one exists. Using the Claude subscription token inside Cindro’s own code (without Claude Code) is not done: Anthropic’s terms reserve subscription logins for Claude Code and claude.ai. |

## Round 5 — 2026-11-29

| Item | Decision | What it changes |
|---|---|---|
| **Surfaces** | **Only the Linux desktop app, the Windows desktop app, Android and the server get the redesign.** No web dashboard, no TUI and no `cindro` CLI work. `web/`, `tui/` and `cli/` are **not deleted**: they stay as they are, with no new features and no new docs. (`iphone_app/` was already frozen.) | E01 generates tokens only for QML and Compose, and faces exist only in QML and Compose. E20 drops web/TUI parity and keeps only the Chrome extension as a tool the laptop lends. E43 connects only the desktop apps to cindro-core. Every “desktop, web and Android” UI issue becomes desktop + Android. Parity checklists and acceptance tests cover Linux desktop, Windows desktop and Android only. AGENTS.md states the rule. |

### Research note: Claude Code on the R710 (no AVX)

- Since Claude Code 2.1.113 the CLI (native installer and npm) ships a Bun-built binary that crashes with “Illegal instruction” on CPUs without AVX/AVX2, which includes the R710’s Xeons. 2.1.112 is the last pure-JavaScript (Node) release and still runs there if the VM’s CPU type passes SSE4.2/POPCNT (Proxmox CPU type `host`, not `kvm64`).
- Anthropic’s model docs say newer models can require newer Claude Code builds, so a pinned 2.1.112 will not reliably use the newest models.
- Community workarounds run the newer JavaScript bundle under Node with a Bun shim (claude-on-node) or rebuild it (no-AVX community editions). They are unofficial and can break on each update.
- Signing the official CLI in with your own Pro/Max subscription (including headless via `claude setup-token`) appears allowed; extracting that login into other tools is not.
- Plan rule 014 currently says Claude Code runs only on the laptop. Running it on the server would change that rule; that is the user’s call.

### Tracking: leaving the pinned Claude Code 2.1.112 (E14.15)

The server stays on the pinned **2.1.112** (the last pure-JavaScript release) until Anthropic ships an **official build that runs without AVX**. It is checked at every release review:

| Check | How |
|---|---|
| A new Claude Code release notes "no AVX required" / a baseline-x64 build | the release notes and the npm package's platform binaries |
| It starts on the R710 | `claude --version` inside cindro-core (VM CPU type `host`) |
| It keeps the guard's rules | `claude-guard --self-test` with `PINNED` raised in packaging/cindro-core/claude-guard.sh and the installer |

When all three pass, raise `PINNED` in both files, re-run the installer's `claude-pinned` step, and re-test every Claude-subscription bot profile (`profile.test`). Until then, the newest Claude models stay on the laptop's current Claude Code (E14.12).

### Research note: ChatGPT subscription through `codex app-server` (E14.14, 2026-11-30)

- Cindro runs OpenAI's official `codex app-server` (JSON-RPC over stdio; checked against codex-cli 0.172.0's generated schema). Each ChatGPT bot keeps one long-lived app-server and its thread, so every message is a `turn/start`, not a new `codex exec`.
- Sign-in uses the app-server's own "Sign in with ChatGPT" flow (`account/login/start`). Cindro never asks for passwords or cookies, and it never extracts tokens.
- **Terms:** OpenAI's developer docs describe this setup: an app-server using a ChatGPT-plan OAuth token, with one user's laptop and self-hosted VM sharing one client. The Sign in with ChatGPT terms require the app to use its own name and the supported sign-in flow. I did not find an explicit statement about personal automation under the individual ChatGPT Terms of Use.
- **Still open, the user's call:** read the current Terms of Use before relying on this for unattended bots. Until then, ChatGPT bots are opt-in per bot (provider `chatgpt` in its model profile).

## Still open

None needing the user. Technical spikes (E00.01, .07, .14, .15, .16) need no user input.

## 2026-11-30 — M3: proactive executive, personal modes, connector broker

- **One push path.** Every notification goes through `ProactiveStore::route`, which applies urgency × mode × quiet hours, then a digest for low urgency and replay on reconnect (`notify.event`). The old per-final "Task done" and "Scheduled task started" pushes are gone.
- **Scheduler fires once.** A slot is claimed in `schedule_fires` before it runs. After downtime the catch-up policy is `skip | once | within:N` (default `once`). Times are in IANA zones, so DST gaps run at the first valid minute.
- **Unattended executive work proposes, never writes.** Memory and skill writes from schedule/briefing sessions become Review proposals. Calendar writes and PR merges always ask, and each approval runs exactly once.
- **Modes feed delivery and admission only.** The policy hash is unchanged by any mode (tested). Precedence is manual > rule priority > default, with a 5-minute hysteresis on automatic switches. Leaving a mode folds what it held into one backlog notification.
- **Connector waves.** Wave 1 is the GitHub App/token plus personal Google. School Google and Canvas wait for a later wave. Each install registers its own GitHub App and OAuth client; nothing is shared. The GitHub App asks for `checks: read`, not write: reruns go through `actions: write`. Scopes are in `docs/CONNECTORS.md`.

## 2026-11-30 — M3: layered memory v1 (E16)

- **One store, four layers.** The working, episodic, semantic and procedural layers sit behind one `MemoryLayer` interface in SQLite. A separate vector database didn't pay off: FTS5 plus optional local hashed-trigram embeddings beat FTS-only recall in the benchmark (8/8 vs 7/8) and need no download. A neural embedder can slot in behind `Embedder` later.
- **Access comes from the session row.** That means the session's bot and its trust domain, never request params. An agent call with no real session reads general and personal memories only.
- **Corrections supersede; they don't overwrite.** The old fact stays in revisions. Deleting a memory removes every trace, including earlier versions and derived memories.
- **No re-injection.** `memory_usage` per (session, brain epoch). A brain switch or an API-brain process restart starts a new epoch, so the new brain gets the memories again.
- **Budgets.** The memory block is 2.5% of the window, clamped to 300–6000 tokens (numbers in `MEMORY_RESEARCH.md`).
- **The compaction contract.** Decisions, constraints, unfinished work and evidence references are kept verbatim. `history_expand` always returns the originals.
- **Project files get scoped project memory only.** Never private or personal facts.

## 2026-11-30 — ChatGPT-plan bots (E14.14) and the memory hook (E16.18)

### ChatGPT-plan bots

- **The route.** Cindro uses OpenAI's own `codex app-server`, which is the documented route for apps that build on the user's ChatGPT plan:
  - One process per session; a turn per message, not a full `codex exec` process per message.
  - `clientInfo.name = "cindro"` and `serviceName = "cindro"` for attribution.
  - Sign-in happens inside Cindro (`auth.chatgpt.login`, device code by default, because cindro-core is headless). The token stays in the user's own `~/.codex`, on their own machine.
- **Terms, as read on 2026-11-30.**
  - OpenAI's app-server docs say app-server authentication "has never been permitted for commercial or hosted services". For open-source local apps they recommend moving to Sign in with ChatGPT for user visibility.
  - Cindro is personal and self-hosted: one user, their own plan, their own server. It is not a hosted service and is not sold access, so this use is in scope.
  - The quoted policy sentence came from a summarised read of a long page, not a verbatim one. Re-check the live page before any change of use.
- **What would trigger a revisit.** If Cindro ever serves other people (website billing, shared servers), ChatGPT-plan bots must move to OpenAI's Sign in with ChatGPT client registration, or to API keys.
- **Sources:**
  - <https://developers.openai.com/codex/app-server>
  - <https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server>
  - <https://developers.openai.com/codex/auth>

### The Claude Code memory hook

- **The script.** Laptop Claude Code / Codex sessions get project memory from a stdlib-only hook, `packaging/claude-code/cindro_memory_hook.py`. It connects over the control WebSocket using the *restricted engine token*: it can read project context and capture, and nothing that changes authority.
- **What it writes to project files.** Only the `cindro:memory` block in CLAUDE.md / AGENTS.md, which is regenerated from scoped project memory. Personal and private memories never appear there.

### M4 desktop: BigView (E18.08)

- **What it shows today.** BigView opens from the bot panel's Computer row and has two tabs:
  - **Computer:** the live agent-desktop stream, through the same `mirrorStart` / `image://jarvisframe/agent` path as the chat peek. Per-bot slots arrive with E18.04.
  - **App:** says that bot apps aren't available yet.
- **Claude Code tab.** It appears once claude-sessions (E27) exists. No `claude_sessions.*` RPC exists yet, so the tab isn't faked.
- **Closing.** Esc closes it, as does the Close button.

### M4 desktop: honest states (E18.16)

- **What a missing feature shows.** A surface whose feature hasn't landed shows the shared `NotYet` card. It says what's missing and what works instead.
- **Where those cards are today:** Settings › Usage, Modes, Security center and Backups; Plans › Objectives and Capacity; BigView › App; the Files page's laptop card.
- **Not connected.** With no server, pages say "cindro-core isn't reachable". They never show sample data, which is only shown with `--demo`.
- **No dead controls.** Every visible control does something real. Inbox decisions call `review.approve` and `review.reject`.
- **CI.** `demo_pages_smoke` loads every page and fails on any QML error.

## E21.05 Phone setup after pairing (Android)

- **Order.** This follows the prototype's SetupPhone: paired, notifications (plus full-screen alerts on API 34+), keep awake (battery exemption), fingerprint approvals, recovery PIN, "What may bots use here?", then the executive's chat on the server.
- **Optional steps.** Every step can be skipped with "Later" and redone from Settings.
- **Resuming.** The step reached is stored, so a restart picks up there. Phones paired before this version never see the flow.
- **Recovery PIN from the phone.** The phone can call `recovery_pin.status` (read tier) and `recovery_pin.set` (biometric tier).
  - Changing an existing PIN still needs the current one.
  - `auth.pin` stays off the device channel, because the phone is the second factor.
- **Phone lend categories.** These are notifications, location, calendar, messages, calls, camera and files. Each is off, ask or on, and each starts at "ask".
- **Pair stage.** When the server's first-run chat is waiting at "pair", finishing phone setup answers that stage, so the desktop chat moves on.
- **Default assistant.** This step waits for E34.

## E21.03 Connector cards in the first-run chat

- **A new stage.** The first-run chat has a seventh server stage, `connect`, between `life` and `pair`. That is the prototype's order: life, connect, pair, team, briefing.
- **Signing in.** It uses the E45 broker, so it is always your own account:
  - **Google:** the provider's consent screen in your browser, with the loopback on this computer and the refresh token kept only on the server.
  - **GitHub and Canvas:** a token you paste.
- **Scope review.** You tick the scopes before allowing. Read scopes start on; write scopes ("asks first") start off.
- **What `connect` grants.** Answering it grants the reviewed scopes to the main bot (`exec`), and only for providers that are really connected. Anything else is refused with `not_connected`.
- **Specialists.** Hired specialists get their scopes one at a time later, in Settings › Connections.
- **Optional.** "Skip for now" answers with no grants.

## E21.08 First ingestion, fact review, voice, then the briefing

- **Stages.** The first-run chat now has nine: look, names, personality, life, connect, **facts**, pair, **voice**, brief. The briefing is still last, and answering it creates the schedule.
- **Facts.** When `connect` is answered, the server builds candidate facts. Sources:
  - your name and life areas
  - each connected account and its watched repos
  - the calendar: repeating events as routines, then the next three
- **Nothing is stored until you review it.** The card lets you untick, edit inline and add your own.
- **Storing.** Kept facts go into memory tagged `onboarding` and `reviewed`. Re-answering never stores the same fact twice.
- **Voice.** Optional. Picking one previews it and sets `tts_voice`; Skip leaves the default.
- **Clipping.** The chat thread renders as a layer, because the rotating faces escaped the scissor clip and drew over the header and composer.

## E21.09 Each bot's laptop folder, synced both ways

- **Where the sync runs.** On the laptop (desktop `FolderSync`). The server only answers `workspace.*`:
  - `manifest`, `read`, `write` and `remove`, plus `folder.get` and `folder.set`
  - only for people (the desktop app or a client desktop), never the engine
  - paths are relative and can't escape the workspace; links aren't followed; files are capped at 16 MB
  - a stale base hash is a `conflict`, never a silent overwrite
- **Which folder.** It is kept per bot in this OS's settings, so the dual-boot Victus has one folder per OS. It is also recorded on the server as `host:os → path`.
  - A bot without an explicit `workspace_root` gets one under the data dir.
- **Merging.** Three-way, against the last synced hashes, so edits and deletes go the way they happened.
  - **Edited on both sides:** both are kept. The server's copy keeps the name; this laptop's becomes "name (laptop).ext" on both sides.
  - **The first sync of a folder** only merges and never deletes.
  - **What's skipped:** hidden files, links and files over 16 MB.
- **When it syncs.** On connect, every 30 s, and soon after a `workspace.changed` event.
- **Where you pick the folder:**
  - the end of the first-run chat, for the main bot and any bot hired there (`~/Cindro/<name>` by default, or Change)
  - the Hire dialog, for a new bot
  - Bot Studio
  - Settings › Files & sync, which is no longer a "not yet" panel

## E21.06 Laptop and PC setup: "What may bots use here?"

- **One connect flow for laptop and PC.** Linux and Windows share `ConnectSetup.qml`, which follows the prototype's Setup tab:
  1. Find your server on Tailscale (`tailscale status --json`, every online peer probed on :8796).
  2. Pick cindro-core, or type its address.
  3. Enter the 6-digit code (`devices.pair_start{role:"client"}`).
  4. "What can bots use on this computer?" Files, apps in an isolated desktop, Claude Code, and the real screen (ask or never). These are saved as this device's own lend settings (`devices.lend.set`).
  5. Connected, then the first-run chat.
- **When it opens.** Automatically when the app has never reached a server and none is paired, so a fresh laptop or PC install. Also from Settings › Appearance › Connect this computer to a server, and with `--page connect`.
- **Installers ask first.**
  - **Linux:** `install.sh --ask-lend` runs `packaging/lend-defaults.sh` (or `--defaults`).
  - **Windows:** the Inno installer has a "What may bots use on this PC?" task group.
  - Both write `Cindro/lend-defaults.ini`, which pre-fills the app's lend step.
- **Not built here.** The Flatpak/rpm and winget packaging, and the Windows code signing (E22.05), aren't built in this environment.

## E22.06 Windows hotkey

- **The default is Win+Space.** It can be changed in QSettings `hotkey` or with `cindro-sidebar.exe --hotkey "Ctrl+Alt+Space"`, which is saved.
- **Bare keys are refused.** A combination needs a modifier.
- **Fallback.** If Windows won't register the combination (taken, or reserved like the input-language switch on some setups), the app falls back to Ctrl+Alt+J. `WindowController.hotkey` says which one is active.
- **What it does.** Pressing it opens Cindro straight on Voice Mode, the same jump `--voice` makes; pressing it again hides.
- **Windows only.** The change lives in `windows/shell` only; the shared QML is untouched.

## E22.01 Windows thin client

- **When the PC is a thin client.** Either:
  - it is paired with cindro-core (`%USERPROFILE%\.config\jarvis\remote_server.json`, written by the app's connect setup), or
  - the installer's "Connect this PC to my Cindro server" task wrote `%APPDATA%\Cindro\client-mode.ini` with `mode=client`.
- **What the launcher does then.** `jarvis-launch.vbs` (and `jarvis-start.cmd`) start **only** `cindro-sidebar.exe`, with no local engine, outpost, phone server or daemon. The app's shared Bridge connects to the remote core as a `pc` client (platform `windows`).
- **Unpaired client.** It opens the connect setup (E21.06).
- **Standalone.** Unticked, the PC still runs the full standalone stack as before.
- **Windows only.** All of this lives under `windows/`.

## E22.02 What the PC lends, and routing to it

- **Who it is.** The Windows PC (the Victus booted into Windows) is a `pc` client with platform `windows`, set in `RemoteServer::hello`. The router treats it as the laptop in its Windows identity.
  - Claude Code, Windows-only apps (in the isolated desktop) and laptop files go there.
  - A task that needs Linux waits for the Linux boot.
  - A lend that's off is never used.
  - When the PC is offline, work queues.
- **Where you set what it lends:**
  - the installer page (E21.06)
  - the connect setup's lend step
  - **Settings › This computer**, a persistent page shared by the laptop and the PC that reads and writes the device's own `devices.lend.*`
- **The lend agent.** On Windows it is the existing Outpost agent, which runs at the Limited run level (E04.04).

## E46 Proactive chief of staff

- **One path to the user.** Proactive alerts use the talker's `chat_events` queue and `send_message`. There is no second message channel; Core only speaks directly when the talker stays silent.
- **Triage model.** One tool-less call on the reviewer profile, after fixed rules, under a daily token budget. The laptop profile is never used for it.
- **Google connects through the broker (OAuth), not an MCP server.** Tokens stay in Core; Gmail is read as metadata only.
- **Instant mail is Pub/Sub pull, not a webhook.** A home server has no public HTTPS endpoint. For the same reason Calendar is a 60-second diff poll instead of push channels.
- **Standing orders need a signed approval of their exact text.** Any edit resets the order to pending. Only issues labelled by a trusted login are taken.
- **Mail and page text is data.** It cannot start a job, create a rule or propose an order; those need the user's own words in the turn.
- **Coding agents on standing orders come later.** Orders already carry `agent`; until they are wired to the coding workers (`docs/CODING_WORKERS.md`), a non-Cindro agent runs as a Cindro worker.
- **Details:** `docs/PROACTIVE.md`.
