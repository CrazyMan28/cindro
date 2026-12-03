<div align="center">

<img src="docs/media/logo.png" alt="Cindro" width="420">

### Your self-hosted, proactive AI manager — a persistent team of AI companions that actually does the work.

One always-on Core · permanent bot conversations · isolated computers · authorized device sharing · voice and generative chat · durable actions, memory and workspace sync.

[![Stars](https://img.shields.io/github/stars/CrazyMan28/cindro?style=for-the-badge&logo=github&color=3DD6FF&labelColor=0A0E16)](https://github.com/CrazyMan28/cindro/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-39E6A0?style=for-the-badge&labelColor=0A0E16)](LICENSE)
[![Platforms](https://img.shields.io/badge/Linux_·_Windows_·_Android-5B8CFF?style=for-the-badge&labelColor=0A0E16)](#)
[![Last commit](https://img.shields.io/github/last-commit/CrazyMan28/cindro?style=for-the-badge&color=B28BFF&labelColor=0A0E16)](https://github.com/CrazyMan28/cindro/commits)

[Demo](#-demo) · [Quick Start](#-quick-start) · [Why it exists](#-why-cindro-exists) · [Features](#-what-it-does) · [Architecture](#-architecture) · [Build & run](#-build--run) · [Docs](#-docs) · [Roadmap](#-known-limitations--roadmap)

</div>

---

## 🎬 Demo

<div align="center">

[![▶ Watch Cindro drive a computer, talk, and draw live widgets](https://img.shields.io/badge/▶%20Watch%20the%20demo-3DD6FF?style=for-the-badge&labelColor=0A0E16)](docs/media/jarvis-demo.mp4)

*Earlier desktop-assistant demo (predates the current redesign): ask Cindro to open Chrome on its own desktop → watch it live in chat → pin a live widget to your home screen → unlock the desktop from your phone's fingerprint.*

</div>

---

## 🚀 Quick Start

```bash
# One-shot install (builds + installs into ~/.local)
./packaging/install.sh

# Start the daemon and open the sidebar
systemctl --user start jarvisd
cindro-sidebar              # or toggle with $mod+j under Sway
```

For an always-on Core deployment, consult [the redesign implementation plan](docs/redesign/IMPLEMENTATION_PLAN.md) and use matching Core/client builds. Download packaged builds from [Releases](https://github.com/CrazyMan28/cindro/releases).

For a desktop connecting to an existing Core, generate a desktop/client pairing code on Core using `cindro-pair --desktop`. Default phone codes do not grant desktop streaming or workspace permissions. Follow [#773](https://github.com/CrazyMan28/cindro/pull/773) for recovery of older desktop installations paired as phones.

For **Android**: build with `cd android && ./gradlew :app:assembleDebug`, or load the **Chrome extension** unpacked at `chrome://extensions` (Developer mode).

Full build instructions → [Build & run](#-build--run)

---

## 💡 Why Cindro exists

Cindro is a local-first personal AI manager, not just a chatbot or a coding CLI. Run **Cindro Core** on an always-on Linux machine or server and connect your desktop and Android clients to the same persistent assistant team.

- **A standing executive** learns your needs through conversation, proposes specialists and coordinates their work. Each bot has a permanent conversation, its own model configuration and authorized tools.
- **Personal computers for bots** let them work independently in isolated Linux desktops, with managed Chromium and resource budgets. You can watch their work without giving them your real screen.
- **Your own devices, on your terms.** Paired Windows computers can lend approved desktop, Chrome, file and Office capabilities to selected bots. Access is scoped, revocable and consent-gated.
- **Real, durable work**: Core owns scheduling, memory, task state, approvals, native actions and workspace synchronization. Work does not depend on keeping the client UI open.

Use your own model credentials, connected accounts and hardware. Local inference is an option, not a requirement; cloud providers require their own credentials and network access.

---

## ✨ What it does

Security setup and operation: [Security & Permissions](docs/security-overhaul/POLICY.md),
[reviewer and natural-language rules](docs/SECURITY_REVIEWER.md),
[installation and upgrade](docs/SECURITY_AUTONOMY_PACKAGING.md).
The overhaul's [verification record](docs/security-overhaul/VERIFICATION.md)
distinguishes completed checks from pending platform acceptance.

The following capabilities describe the current implementation on `main` as of December 2, 2026 (through [#773](https://github.com/CrazyMan28/cindro/pull/773)). Merged implementation is not the same as complete cross-platform acceptance.

| Area | Current capabilities |
|---|---|
| **Executive & specialists** | Permanent executive and specialist conversations across desktop and Android; conversational onboarding, editable specialist proposals, signed hiring and connector approvals, individual bot appearance, voices and model settings. [#732](https://github.com/CrazyMan28/cindro/pull/732) · [#747](https://github.com/CrazyMan28/cindro/pull/747) · [#753](https://github.com/CrazyMan28/cindro/pull/753) |
| **Models & providers** | Codex and Claude integrations plus direct API providers (OpenAI, Anthropic, Mistral, Ollama-compatible local inference). Per-bot effective profiles, live catalogs, credential/availability status, approved fallbacks and model changes without losing the standing conversation. [#736](https://github.com/CrazyMan28/cindro/pull/736) |
| **Personal bot computers** | Persistent isolated Linux desktops, managed Chromium, awake-desktop limits, suspension/resumption, CPU and RAM budgets, live viewing and policy-controlled computer use. [#742](https://github.com/CrazyMan28/cindro/pull/742) · [#751](https://github.com/CrazyMan28/cindro/pull/751) · [#763](https://github.com/CrazyMan28/cindro/pull/763) · [#770](https://github.com/CrazyMan28/cindro/pull/770) |
| **Windows & Chrome lending** | Pair the Windows app with Core and select capabilities, permitted folders/sites and authorized bots in **Settings → This computer → Save sharing**. Core exposes authorized tools through its MCP gateway; the native provider supports input, capture, UI Automation, OCR, files, Office and Chrome operations. Local consent, exact signed actions and revocation still apply. [Tool matrix](docs/WINDOWS_PROVIDER_TOOL_MATRIX.tsv) · [#771](https://github.com/CrazyMan28/cindro/pull/771) · [#772](https://github.com/CrazyMan28/cindro/pull/772) |
| **Live desktop streaming** | Per-bot previews and separately negotiated expanded streams, up to 1920 pixels wide subject to native dimensions and frame limits; reconnect and reopen handling. Requires a properly paired desktop identity for expanded viewing. [#754](https://github.com/CrazyMan28/cindro/pull/754) · [#773](https://github.com/CrazyMan28/cindro/pull/773) |
| **Workspace synchronization** | Private Syncthing peers for approved bot workspaces, scoped file browsing/transfers on Android, credential/runtime exclusions, revision retention, conflict review and approval for bulk removals. [#741](https://github.com/CrazyMan28/cindro/pull/741) · [#749](https://github.com/CrazyMan28/cindro/pull/749) · [#752](https://github.com/CrazyMan28/cindro/pull/752) · [#755](https://github.com/CrazyMan28/cindro/pull/755) · [#759](https://github.com/CrazyMan28/cindro/pull/759) |
| **Scoped Auto mode** | Core persists typed native actions and signed decisions across restart. Auto evaluates task intent, resource scope, deterministic policy and an independent judge's allow/deny/escalate decisions. Time-limited grants and task-scoped workers can reduce repeated approvals without granting blanket access. [#758](https://github.com/CrazyMan28/cindro/pull/758) |
| **Engineering workflows** | Managed Linux workers, revision-checked workspace edits, offline Make/CMake builds with cancellation, and connected GitHub publication as a draft PR after Core verifies write receipts against a pinned base. [#758](https://github.com/CrazyMan28/cindro/pull/758) |
| **Generative chat & UI** | Inline widgets, formatted messages, private screenshot attachments, conversation replay, live Core metrics and editable setup cards. Desktop and Android share Core state; the redesign uses shared design tokens and expressive bot faces. [#753](https://github.com/CrazyMan28/cindro/pull/753) |
| **Voice & phone** | Mistral speech configuration and per-bot voices, existing STT/TTS integrations, permanent bot phone extensions and native call/SMS subsystem. Telephony capabilities depend on configured providers and phone permissions. [Voice](docs/VOICE.md) · [Phone](docs/PHONE.md) · [#731](https://github.com/CrazyMan28/cindro/pull/731) · [#735](https://github.com/CrazyMan28/cindro/pull/735) |
| **Proactive work** | Scheduling, background jobs, reminders, notification delivery, goals, memory and skills. [Schedules](docs/SCHEDULES.md) · [Background jobs](docs/BACKGROUND_JOBS.md) · [Memory and skills](docs/HERMES_FEATURES.md) |
| **Security & oversight** | Device pairing, fingerprint/2FA approval flows, per-bot and per-resource grants, provider catalog review, signed native actions, separate provider credentials, durable revocation and tool isolation. Tool Studio exposes tool availability and access requirements; offline providers withdraw live tools. [#758](https://github.com/CrazyMan28/cindro/pull/758) · [#771](https://github.com/CrazyMan28/cindro/pull/771) · [#772](https://github.com/CrazyMan28/cindro/pull/772) |

### Supported surfaces

| Surface | Status |
|---|---|
| Linux Core/server | Central orchestration, persistent state, managed workers and isolated bot computers. |
| Linux / Windows desktop | Active redesign clients. Windows also provides opt-in device lending to Core. |
| Android | Active redesign client: pairing, permanent bot chats, approvals, notifications, tool inventory and authorized workspace files. |
| Chrome extension | Browser integration and authorized Chrome control. |
| Web / TUI / CLI | Existing surfaces retained; frozen for the redesign, so new native-client features should not be assumed available here. |
| iOS / ACP | Existing SwiftUI client and editor bridge; outside current redesign scope. See their own documentation for limitations. |

See the [implementation plan](docs/redesign/IMPLEMENTATION_PLAN.md), [parity checklist](docs/redesign/PARITY_CHECKLIST.md) and [live acceptance suite](scripts/acceptance/) for remaining work and verification.

---

## 🏗 Architecture

```mermaid
flowchart TD
    L["Linux desktop"] <--> C["Cindro Core / jarvisd"]
    W["Windows desktop"] <--> C
    A["Android"] <--> C
    C --> P["Executive & specialist conversations"]
    P --> M["Codex / Claude / API model providers"]
    P --> G["Core MCP gateway & Action Manager"]
    C --> S["Persistent sessions, memory, schedules, approvals & workspace state"]
    G --> B["Isolated bot computers / managed Chromium"]
    G <-->|"Authenticated provider channel"| D["Authorized Windows desktop, Chrome, Office & files"]
    G --> T["Scoped native tools & managed workers"]
    S <-->|"Approved workspace sync"| F["Private workspace peers"]
    W -.-> D
```

Core owns conversation state, orchestration and authorization; clients display and interact with that state. Model adapters normalize provider output into shared events. The MCP gateway exposes tools according to the bot, task, device and environment grants rather than giving every model unrestricted access to every machine.

**Contract A** is the shared JSON request/reply and event envelope. Existing control and device channels use separate authentication boundaries; the paired provider channel adds authenticated, encrypted outbound transport for device lending. See [architecture](docs/ARCHITECTURE.md), [device provider acceptance](docs/DEVICE_PROVIDER_ACCEPTANCE.md) and the [Windows provider tool matrix](docs/WINDOWS_PROVIDER_TOOL_MATRIX.tsv).

| Port | Existing channel | Authentication |
|---|---|---|
| `8795` | Control WebSocket (local control) | Admin or restricted engine token |
| `8796` | Device WebSocket | Ed25519 pairing |
| `8794` | Computer-use engine (MCP) | Bearer token; separate per-session engines |

Use the documented pairing and deployment workflows rather than exposing local control or engine sockets directly to the internet.

---

## 📦 Repository layout

**Core & daemon:**
- `core/` — C++/Qt6 shared lib: Brain abstraction, session model, MCP registry, scheduler, memories, skills, SSH allow-list, settings, FCM sender, voice
- `daemon/` — `jarvisd` headless service: ControlServer (:8795 loopback) + DeviceServer (:8796 tailnet), pairing, orchestration

**Client UIs and integrations:**
- `desktop/` — `cindro-sidebar` (QML + LayerShellQt): native executive and specialist UI, chat, voice, device and settings controls
- `android/` — Kotlin/Compose app: chat, live video, sessions, home-screen widgets
- `iphone_app/` — Native SwiftUI iOS app (1:1 port of Android over Contract C)
- `web/` — Existing browser dashboard (Bun+Vite+SolidJS; frozen redesign surface)
- `extension/` — Chrome MV3: side-panel + in-page agent
- `acp-bridge/` — ACP stdio bridge for Zed/JetBrains

**Engine & tools:**
- `computer-use/` — Python FastMCP engine: mouse/kbd/screen, Chrome bridge, nested agent desktop
- `plugins/` — Plugin SDK + signed-package registry
- `outpost-mcp/` — Remote machine pairing + relay server (Python + Go agent)
- `proxmox-mcp/` — Proxmox workload-manager agent (auto-tune VMs, scout configs)

**Terminal & ops:**
- `cli/` — Legacy TUI (Python/Textual); ops commands (`doctor`, `status`, `start`, `web`)
- `tui/` — Existing TUI v2 (TypeScript/Bun + OpenTUI; frozen redesign surface)
- `kde-applet/` — Plasma 6 applet to toggle sidebar
- `packaging/` — systemd units, Sway keybind, install scripts
- `website/` — Laravel billing site + license verification

**Docs & reference:**
- `windows/` — Windows packaging, native desktop integration and paired device provider
- `docs/` — Architecture specs, build guide, feature specs
- `scripts/` — Live verification smoke tests (WS round-trips, voice, auth, etc.)

---

## 🚀 Build & run

### Desktop (Linux, C++/Qt6 + Python engine)

**Fast track:**
```bash
./packaging/install.sh                # one-shot: build + install to ~/.local
```

**Manual build:**
```bash
cmake -S . -B build -G Ninja          # configure once
cmake --build build                   # jarvisd + cindro-sidebar + tests
ctest --test-dir build                # run tests
```

**Then start:**
```bash
systemctl --user start jarvisd
cindro-sidebar                        # launch the sidebar (--voice for voice mode)
```

**Engine tests:**
```bash
cd computer-use
env -u PYTHONPATH .venv/bin/python -m pytest tests -q
```

> ⚠️ Always run Python with `env -u PYTHONPATH` (host PYTHONPATH leak breaks the engine venv).

### Android

```bash
cd android && ./gradlew :app:assembleDebug
```

### Chrome extension

Load `extension/` unpacked at `chrome://extensions` (Developer mode).

### Bare-machine install (all dependencies + everything)

```bash
./packaging/bootstrap-install.sh     # auto-detects dnf/apt/pacman/zypper, installs all, builds
```

### Windows

A native edition in `windows/` reuses the daemon + QML + Python engine via Win32. Ships as a self-contained `Cindro-Setup.exe` (bundles Qt, MSVC runtime, Python, Node). **Windows is an active redesign client, with native device lending through Core.** Some hardware-specific acceptance remains outstanding. See [`docs/WINDOWS.md`](docs/WINDOWS.md).

### No Codex/Claude CLI?

Cindro falls back to **Mistral** (full chat + voice + computer-use function loop). See [`docs/MISTRAL_SETUP.md`](docs/MISTRAL_SETUP.md).

---

## 🧭 Known limitations & roadmap

Cindro's personal AI manager redesign is still in progress. Do not equate a merged PR or a passing simulated prototype with full production readiness.

- **Current focus:** the executive and specialist experience, native actions, isolated desktops, secure device lending and workspace synchronization have landed in stages. Engineering memory, living apps and the remaining roadmap work are tracked in the [implementation plan](docs/redesign/IMPLEMENTATION_PLAN.md); no milestone is declared complete here without its acceptance evidence.
- **Device compatibility:** use matching updated Core and Windows clients. A desktop paired as a phone can receive thumbnails but may fail expanded streaming and workspace calls. Use desktop-role pairing as documented in [#773](https://github.com/CrazyMan28/cindro/pull/773).
- **Device lending:** Windows real desktop and Chrome are supported targets for the paired provider; Windows Sandbox integration is not part of that provider implementation. Hardware, Office and Chrome availability depend on the actual device and its configuration.
- **Verification:** native platform tests and live Core smokes are documented in the merged PRs. Some physical-device and full end-to-end scenarios remain outstanding. The [parity checklist](docs/redesign/PARITY_CHECKLIST.md) and [acceptance suite](scripts/acceptance/) track that evidence.
- **Legacy clients:** web, TUI and CLI are retained but frozen for this redesign. The older demo and historical [status notes](docs/STATUS.md) describe earlier generations of Cindro.

---

## 📚 Docs

**Start here:**
- [`AGENTS.md`](AGENTS.md) — read first if you're contributing to this repo
- [`docs/STATUS.md`](docs/STATUS.md) — historical implementation notes (last dated July 14, 2026); use redesign acceptance and merged PRs for current progress
- **Redesign (in progress):** [`docs/redesign/CINDRO_PLAN.md`](docs/redesign/CINDRO_PLAN.md) (what) · [`docs/redesign/IMPLEMENTATION_PLAN.md`](docs/redesign/IMPLEMENTATION_PLAN.md) (build order) · [`docs/redesign/DECISIONS.md`](docs/redesign/DECISIONS.md). The **UI reference** is the interactive prototype in [`docs/redesign/prototype/`](docs/redesign/prototype/) (open `index.html`; all its data is simulated), with per-surface parity in [`docs/redesign/PARITY_CHECKLIST.md`](docs/redesign/PARITY_CHECKLIST.md). The **acceptance suite** in [`scripts/acceptance/`](scripts/acceptance/) checks every prototype scenario against a real jarvisd (`python3 scripts/acceptance/run.py --static` without a daemon; `trace.py` maps every plan acceptance item to a test). Simulated prototype passes are not evidence; real verification uses live smoke scripts, tests and hardware.
- **Redesign scope:** the redesign covers the Linux desktop app, the Windows desktop app, Android and the server (cindro-core / jarvisd); `web/`, `tui/` and `cli/` stay as they are (no deletions, no new features or docs).
- [`docs/PHONE.md`](docs/PHONE.md) — native phone subsystem and integration details. Feature inventory: [`docs/AGENT_PHONE_FEATURE_MAP.md`](docs/AGENT_PHONE_FEATURE_MAP.md)
- [`docs/BACKGROUND_JOBS.md`](docs/BACKGROUND_JOBS.md) — background jobs, `monitor`, sleep/wake (auto session-wake)
- [`docs/HOOKS.md`](docs/HOOKS.md) — Claude-Code-style lifecycle hooks · [`docs/MODES.md`](docs/MODES.md) — plan/build/co-worker modes
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design + Contract A/B/C protocols

**Features & subsystems:**
- [`docs/COMPUTER_USE.md`](docs/COMPUTER_USE.md) — computer-use engine + nested agent desktop
- [`docs/AGENTS_AND_COMMANDS.md`](docs/AGENTS_AND_COMMANDS.md) — "/" command palette + custom agents
- [`docs/PHONE.md`](docs/PHONE.md) — native phone subsystem (calls, SMS, Android/desktop/Chrome parity)
- [`docs/WIDGETS_CANVAS.md`](docs/WIDGETS_CANVAS.md) — generative widgets + Home pins
- [`docs/VOICE.md`](docs/VOICE.md) — voice input/output + STT/TTS setup
- [`docs/SCHEDULES.md`](docs/SCHEDULES.md) · [`docs/HERMES_FEATURES.md`](docs/HERMES_FEATURES.md) — scheduler + memories + goals

**Specialized topics:**
- [`docs/OUTPOST.md`](docs/OUTPOST.md) — remote machine pairing · [`docs/PROXMOX_WORKLOAD_MANAGER.md`](docs/PROXMOX_WORKLOAD_MANAGER.md) — VM auto-tuning agent
- [`docs/WINDOWS.md`](docs/WINDOWS.md) — Windows edition (parity matrix, install) · [`docs/MISTRAL_SETUP.md`](docs/MISTRAL_SETUP.md) — fallback to Mistral
- [`docs/HOOKS.md`](docs/HOOKS.md) — lifecycle hooks · [`docs/MODES.md`](docs/MODES.md) — plan/build/co-worker modes
- [`acp-bridge/README.md`](acp-bridge/README.md) — Zed/JetBrains integration · [`web/README.md`](web/README.md) — browser dashboard

---

## 📄 License

[MIT](LICENSE) © 2026 kihi2024.

<div align="center">
<sub>Built for an AI team that works on your own infrastructure. ⭐ it if you agree.</sub>
</div>
