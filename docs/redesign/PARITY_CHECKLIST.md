# Prototype parity checklist (E02.10)

The M4 exit criterion "Prototype parity checklist green per surface" is checked against this file.
The UI reference is the interactive prototype in [`prototype/`](prototype/) (open `prototype/index.html`;
every bot, task, device and number in it is simulated). Each row names the prototype screen it comes
from, so a reviewer can open both side by side.

**Surfaces in scope:** Linux desktop (`desktop/`, QML, E18), Windows desktop (the same app on the
Victus Windows boot plus `windows/` packaging and tray, E22) and Android (`android/`, Compose, E19),
all streaming from the server (cindro-core / jarvisd). `web/`, `tui/` and `cli/` are frozen and are
not part of the redesign, so they have no column here.

**How to tick a box.** Replace `[ ]` with `[x]` only with evidence linked in the PR that ticks it:
an offscreen QML smoke load or screenshot from the real app (desktop), an Android UI test or a
device screenshot (Android), and, where the row shows daemon data, the live check or smoke script
that proves the data is real. A row that matches the prototype only with fake or hard-coded data is
not done. Simulated prototype passes are not evidence. `n/a` means the prototype has no such element
on that surface; a feature that lands in a later milestone must show an honest "not available yet"
state (E18) and is ticked for that state only.

Legend: L = Linux desktop · W = Windows desktop · A = Android.

## Whole app

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| G1 | True-black ground, near-black raised surfaces, hairlines, off-white text; colour only from bots and semantic amber/red/green; Geist type — all from `design/tokens.json` generated files | `styles.css`, `design/` | [ ] | [ ] | [ ] |
| G2 | No arc-reactor HUD left: no `ArcReactor`/`HudFrame`/Orbitron/cyan glow anywhere | 034 | [ ] | [ ] | [ ] |
| G3 | One bot face component from `design/face-spec.json`: every body × state renders; idle blinks/glances and personality tricks; press → random reaction | `ui-core.js` `Face` | [ ] | [ ] | [ ] |
| G4 | Faces show only real agent state (`truthfulStates`); no UI-only states | `ui-core.js` `STATE_WORD` | [ ] | [ ] | [ ] |
| G5 | Reduced motion honoured (system setting + Settings → Appearance); boot collapses to a fade | `ui-settings.js` `SAppearance` | [ ] | [ ] | [ ] |
| G6 | Detail level Simple/Detailed, global with per-screen override, persisted and synced; approvals, failures and blockers visible at every level | `ui-core.js` `DetailToggle` | [ ] | [ ] | [ ] |
| G7 | Client label "Streaming from cindro-core · N ms"; no per-message run-target picker | `ui-laptop.js` `DeskApp` title bar | [ ] | [ ] | [ ] |
| G8 | cindro-core unreachable: banner + cached state, nothing pretends to run | `DeskApp` offline banner | [ ] | [ ] | [ ] |
| G9 | Navigation: Home, Bots, Inbox, Search, Settings — no Team page, no Desktops page | `LNAV` (laptop rail), `PTABS` (phone tabs) | [ ] | [ ] | [ ] |
| G10 | Device dots for laptop and phone; current mode chip | `DeskApp` title bar | [ ] | [ ] | n/a |
| G11 | Voice entry (push to talk) | `DeskVoice` / `AssistSheet` | [ ] | [ ] | [ ] |
| G12 | Windows only: tray icon, installer chooses what bots may borrow, same app otherwise | `setupview` Windows tab | n/a | [ ] | n/a |

## Boot

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| B1 | Black → point of light → two eyes → head outline → blink/look → status lines → team faces → fade up, about 4 s | `ui-sim.js` `Boot` | [ ] | [ ] | [ ] |
| B2 | Status lines come from real daemon state at boot (server reachable, devices online, bots awake, memory loaded, what needs you) | `Boot` lines; `look` scenario c01 | [ ] | [ ] | [ ] |
| B3 | Skip with any key or tap; can be turned off in Settings | `Boot` skip | [ ] | [ ] | [ ] |

## Setup chat (first run)

The [executive setup smoke](../../scripts/onboarding_smoke.py) exercises session history,
restart, cross-device continuation, edited proposals and signed approvals against
a real daemon with a Codex protocol fixture. The [pairing smoke](../../scripts/onboarding_pair_smoke.py)
checks QR output and the Linux Qt overlay. The first-run parity boxes below still
need a signed-in model and native device evidence.

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| S1 | Setup is a chat with the bot, not settings screens | `ui-sim.js` `Onboarding` | [ ] | [ ] | [ ] |
| S2 | Pick its look (body + colour) first, then name it and tell it your name; pick personality — no animation picker | `Onboarding`; `firstrun` c01–c02 | [ ] | [ ] | [ ] |
| S3 | Life chips (classes, math, mock trial, …) | `Onboarding` | [ ] | [ ] | [ ] |
| S4 | Connect Google/GitHub with your own sign-in; scopes shown and untickable | `Onboarding` consent | [ ] | [ ] | [ ] |
| S5 | Pair the phone by QR / code over Tailscale | `Onboarding`, `setupview` | [ ] | [ ] | [ ] |
| S6 | Proposed team from your answers; hire them | `Onboarding` | [ ] | [ ] | [ ] |
| S7 | Build cards: every bot codes its workspace live in the chat (M7; honest placeholder before) | `Onboarding` `.bcard` | [ ] | [ ] | [ ] |
| S8 | Morning briefing time from the chat; ends on Home greeting you by name | `Onboarding`; `firstrun` c13–c14 | [ ] | [ ] | [ ] |
| S9 | Android only: notifications, fingerprint approvals and default assistant set up in the flow | `setupview` Phone tab | n/a | n/a | [ ] |

## Home

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| H1 | Executive face, greeting with your name, date/time/mode, "N things need you. The rest is handled on cindro-core." | `ui-laptop.js` `LHome`, `ui-phone.js` `PhHomeTab` | [ ] | [ ] | [ ] |
| H2 | Needs you: approval cards and decision cards | `LHome` `ApprovalCard`/`DecisionCard` | [ ] | [ ] | [ ] |
| H3 | Handled just now | `LHome` | [ ] | [ ] | [ ] |
| H4 | Workspaces your team built (gallery; opens the app big) | `LHome` `.ws-gallery` | [ ] | [ ] | [ ] |
| H5 | Morning briefing card with Reply / Open today's plan | `LHome` | [ ] | [ ] | [ ] |
| H6 | Bots list with face, state word and one-line activity | `LHome` | [ ] | [ ] | [ ] |
| H7 | Devices card: server, laptop, phone — online/down, tools lent (on/asks/off/paused), work waiting | `ui-core.js` `DevicesCard` | [ ] | [ ] | [ ] |
| H8 | Detailed only: technical activity grouped by bot (policy decisions, routing, workers) | `LHome` `GroupedActivity` | [ ] | [ ] | [ ] |

## Bots and the bot panel

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| P1 | Bots: pinned bots as faces on top, the rest as chats below; a bot is never listed twice; pins sync | `LChat` `.bot-grid`/`.chat-row`; `lend` c06 | [ ] | [ ] | [ ] |
| P2 | Chat with short human activity lines; tool calls only in Detailed | `LChat` `Thread`, `Activity` | [ ] | [ ] | [ ] |
| P3 | Panel beside the chat (hideable) on desktop; sheet from the chat header on Android | `ui-panel.js` `BotPanel` | [ ] | [ ] | [ ] |
| P4 | Head: live face (press → reaction), name, role, state, Pin/Unpin; tabs Activity / Tasks / Library | `BotPanel` `.bp-head` | [ ] | [ ] | [ ] |
| P5 | Activity → Suggested (each becomes a message to that bot; hideable) | `BotPanel`, `BOT_SUGG` | [ ] | [ ] | [ ] |
| P6 | Activity → Computer: live thumbnail of its own cindro-core desktop with Asleep/Awake/Working/You have control | `BotPanel` `.bp-comp`, `deskWord` | [ ] | [ ] | [ ] |
| P7 | Activity → Its app: preview + Open big (or "hasn't built its app yet") | `BotPanel`, `AppThumb` | [ ] | [ ] | [ ] |
| P8 | Activity → Now and Voice & brain ("Thinks with … on cindro-core") | `BotPanel` | [ ] | [ ] | [ ] |
| P9 | Activity → Claude Code on your laptop: session cards with live last lines, assigned issues with Start | `ui-panel.js` `CCSection` | [ ] | [ ] | [ ] |
| P10 | Tasks tab: tasks with state chips; objectives with progress | `BotPanel` tasks | [ ] | [ ] | [ ] |
| P11 | Library tab: its files (synced folders), what it remembers, skills it uses | `BotPanel` library | [ ] | [ ] | [ ] |
| P12 | Bot page for depth: profile, inbox, workspace, files | `LBot`, `PhBot` | [ ] | [ ] | [ ] |

## Big views

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| V1 | Computer big: the bot's desktop streamed from cindro-core; pause bot / take over / hand back | `ui-panel.js` `BigView`, `DeskDetail` | [ ] | [ ] | [ ] |
| V2 | App big: the bot's workspace full screen with drill-down and back stack | `BigView` → `ui-workspace.js` `Workspace` | [ ] | [ ] | [ ] |
| V3 | Claude Code big: full CLI with session tabs, input box, Stop; streams from the laptop | `ui-panel.js` `CCBig`, `CCPhone` | [x] | [ ] | [ ] |
| V4 | Switch between Computer / App / Claude Code; Close and Esc (desktop), back (Android) | `BigView` `.bv-head` | [ ] | [ ] | [ ] |

## Inbox and Search

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| I1 | Inbox: captures with provenance and status, routed bot, review flags | `LInbox`, `ui-phone.js` `PhInbox` | [ ] | [ ] | [ ] |
| I2 | Desktop file drop / Android share sheet land in the Inbox | `LInbox` drop; `capture` scenario | [ ] | [ ] | [ ] |
| I3 | Search: Ctrl K palette (desktop) / search tab (Android); grouped results with deep links, coverage and index time | `Palette`, `PhSearch` | [ ] | [ ] | [ ] |

## Approvals

| # | Item | Prototype reference | L | W | A |
|---|---|---|---|---|---|
| X1 | Approval card: bot, action, why, risk; Approve / Deny | `ui-core.js` `ApprovalCard` | [ ] | [ ] | [ ] |
| X2 | Desktop Approve forwards to the phone and shows "waiting for your fingerprint"; nothing runs from the desktop click | `finger` scenario c02, c11 | [ ] | [ ] | n/a |
| X3 | Phone notification from cindro-core: Approve → fingerprint sheet; Deny needs no biometric | `finger` c01, c15 | n/a | n/a | [ ] |
| X4 | Lock-screen approval with fingerprint | `ui-phone.js` `LockScreen`; `finger` c16 | n/a | n/a | [ ] |
| X5 | Device-PIN fallback after a sensor failure; recovery PIN only when the phone is lost and revoked | `PinBox`; `finger` c07, c14 | [ ] | [ ] | [ ] |
| X6 | Scope choice: once / this task / standing narrow rule | `ApprovalCard` | [ ] | [ ] | [ ] |
| X7 | Stale prompts on other devices clear when one approval wins | `devapp` c07 | [ ] | [ ] | [ ] |
| X8 | Emergency stop reachable without a fingerprint | Settings → Security center; `finger` c08 | [ ] | [ ] | [ ] |
| X9 | Action history distinguishes signed approval from execution and shows the actual outcome | Live signed workspace/reminder through `scripts/action_ui_smoke.py` and Qt desktop | [x] | [ ] | [ ] |

The Linux check used the real Qt app and disposable Core. It observed the
transition to completed after signing on a paired protocol client. Windows and
Android app checks run in their native CI workflows. Hardware fingerprint
signing remains a separate device check.

## Settings (Grok-style rows)

One black list of plain-language rows; each opens a focused panel; advanced options live inside the
panels (`ui-settings.js` `SETS`, `LSettings`, `SetPane`). On Android the rows live under More.

| # | Row — subtitle | Prototype panel | L | W | A |
|---|---|---|---|---|---|
| R1 | Appearance — Simple or detailed, motion, start-up | `SAppearance` | [ ] | [ ] | [ ] |
| R2 | Bot Studio — Looks and personalities (live preview of every state; no animation picker) | `SBots` | [ ] | [ ] | [ ] |
| R3 | Models — Who thinks with what, where | `SModels` | [ ] | [ ] | [ ] |
| R4 | Permissions — Auto mode, your rules, the security judge | `SPerms` | [x] | [ ] | [ ] |
| R5 | Devices — Server, laptop, phone over Tailscale | `SDevices` | [ ] | [ ] | [ ] |
| R6 | Bot desktops — Own desktop per bot, caps, profiles | `SDesks` | [ ] | [ ] | [ ] |
| R7 | Files & sync — Folders each bot can use | `SFiles` | [ ] | [ ] | [ ] |
| R8 | Memory — What your bots remember | `SMemory` | [ ] | [ ] | [ ] |
| R9 | Skill Studio — Shared with Claude Code | `SSkills` | [ ] | [ ] | [ ] |
| R10 | Tools & MCP — One gateway for every bot | `SMcp` | [ ] | [ ] | [ ] |
| R11 | Usage — Limits, budgets, reserves | `SUsage` | [ ] | [ ] | [ ] |
| R12 | Modes — School, Competition, Family… | `SModes` | [ ] | [ ] | [ ] |
| R13 | Automations — Triggers, rules, workflows | `SAuto` | [ ] | [ ] | [ ] |
| R14 | Phone tools — What the phone lets bots do | `SPhone` | [ ] | [ ] | [ ] |
| R15 | Security center — Audit, revoke, emergency stop | `SSecurity` | [ ] | [ ] | [ ] |
| R16 | Backups & recovery — Snapshots, restore tests, upgrades | `SBackups` | [ ] | [ ] | [ ] |
| R17 | Server setup — The cindro-core VM | `SServer` | [ ] | [ ] | [ ] |

## Android only

R4 Linux evidence: [security UI verification](../security-overhaul/UI_VERIFICATION.md)
records the compiled desktop connected to an actual disposable Core, normal PIN
unlock, configure/test/evaluate/signed activation, global inheritance, Ask and
restart persistence. The independent UI review also reran 50 rendered QML tests.
Windows native and Android app acceptance remain unchecked pending their platform
jobs; shared QML checks and Android unit tests alone do not establish those passes.

| # | Item | Prototype reference | A |
|---|---|---|---|
| N1 | Assistant sheet from the side key / default-assistant gesture; voice and typed input; Stop | `ui-phone.js` `AssistSheet`; `assistant` scenario | [ ] |
| N2 | Notifications: approvals on their own channel, briefing, alerts; faces as notification icons | `finger`, `april` scenarios | [ ] |
| N3 | Home-screen widget shows live bot state | E01/E19 | [ ] |
| N4 | Phone tools page: capability toggles, OS permission status, active-use indicator, emergency stop | `SPhone`; `phone2` scenario | [ ] |

## E23 verification evidence

[Personal computer acceptance](../E23_ACCEPTANCE.md) records actual isolated
Sway/Chromium/extension/MCP workflows, selected-bot streaming, native input,
worker leases, hand-back, restart persistence and authorization revocation.
Qt page builds/offscreen checks and Android APK/unit tests pass. Physical
Windows/Linux/Android viewing, touch and MFA interaction still require device
acceptance, so P6/V1 and related physical-surface cells remain unticked.

## Windows sharing verification evidence (G12, R5, R10)

`desktop/tests/test_windows_sharing.py` runs the production onboarding and sharing
QML on Windows with a fixture daemon bridge. Six runtime checks cover 320/460/1000
pixel layouts, wrapped capability labels, scrolling to Save, 32 allowed Chrome
origins, required folders/origins for transfers, and preserving choices after a
validation error. These are real Qt checks, independent of the simulated prototype.
The provider and model-facing catalog checks are described in
[Device providers](../DEVICE_PROVIDERS.md). Packaged Windows enrollment, browser
permission confirmation and physical desktop consent/control still require device
acceptance, so the broader G12/R5/R10 surface cells remain unticked.
