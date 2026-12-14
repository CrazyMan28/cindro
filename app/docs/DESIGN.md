# Cindro app: design

*React + Tauri 2 app in `app/` · Windows, Linux, Android · dark-first*

This document sets the design system, information architecture, screens, motion, anticipation patterns and key flows for the new app. It is based on the winning "spatial workspace" direction, with the ideas the review panel chose grafted in from the two runner-up directions. It was written from features only: the daemon protocol, docs, non-UI native code and the product plan. No QML or Compose screen code was used.

> **Rule 0: a whole new app.** Style, layout, animation, GUI and interactions are all new. Nothing visual comes from the QML or Compose apps. **The app's look (tokens, fonts and their generator) never comes from the repo-root `design/` folder**: it lives in `app/design/` (`tokens.json`, `gen_tokens.ts`) and `app/src/assets/fonts/`, and a unit test fails if any app file reads the root `design/tokens.json`, `design/fonts/` or `design/gen_tokens.py`, or copies their values.
>
> **The one exception: the shared face spec.** `design/face-spec.json` and `design/face-fixtures.json` are a Core behaviour contract shared by Android (`assets/face-spec.json`, regenerated), QML (`desktop/qml/FaceSpec.js`, regenerated) and this app, and F03 reads them on purpose (`app/src/face/spec.ts` imports the spec; `faceMath.test.ts` and `tests/e2e/face.spec.ts` read the fixtures). It is not a look leak, because:
> - **It holds no look.** It has no colour values (a badge names only `amber` or `red`), fonts, type sizes, radii, spacing or UI timings. It holds the bot's identity and behaviour: body geometry, the seven personalities, the 13 states and the `truthfulStates` ladder, expressions, and the face's own motion (loops, tricks, curves, blink and glance timers).
> - **It must match Core and the other surfaces.** Core's `face_state` follows `truthfulStates`, so a bot is in the same state, with the same body and the same moves, on every surface. An app-only copy would drift from Core.
> - **Every colour is the app's.** Ink, light, blush, outline and shadow are the app's tokens (`faceInk`, `faceLight`, `faceBlush`, `faceOutline`, `faceShadow`). The badge's `amber` and `red` map to `semantic.needsYou` and `semantic.failed`. The glyph uses `font.sans` and `font.weightBold`, and the badge pops on `duration.card`. The body colour is the bot's own colour from Core.
> - **The test allows only this.** The Rule 0 test (`app/tests/unit/design/gen_tokens.test.ts`) fails on any read of the root `tokens.json`, `fonts/` or `gen_tokens.py`, and lets only the face spec and fixtures through.
>
> To change the face, edit the shared spec and regenerate every copy. Never fork it into `app/`.
>
> The look is **B+ "Paper plus"** (F00, §0), recorded in `ui/BRIEF.md`; motion is `ui/MOTION.md`. Where this document disagrees with them, they win. §4, the primitives in §5, §7 and §11 follow B+ now, and so do the frame's rows in §1 and all of §3 (F09); the rest of §1–§6 is rewritten per area as it is built. §8–§12 (anticipation, glossary, flows as behaviour, accessibility, decisions) stay. FEATURES.md is the scope and PLAN.md is the build order.

## Contents

0. North star and rules
1. Surface vocabulary
2. Information architecture (feature to surface)
3. Navigation and layout math
4. Visual system (tokens)
5. Components
6. Screens
7. Motion language
8. Anticipation and feedback
9. Plain-words glossary
10. Key flows
11. Accessibility
12. Doc-conflict decisions

---

## 0. North star and rules

**The look (F00 pick).** The owner picked **B+ "Paper plus"** on 2026-12-13 from five clickable prototypes (`looks/sim/`): warm paper surfaces, Instrument Serif display with Inter for UI text, pill buttons, soft shadows; terracotta means "needs you", blue "live", green "done". **Dark is the default**; light is built to the same standard. Values come from the B+ prototype's `looks/sim/looks/b/look.css` into `app/design/tokens.json`. Decisions and the rest of the brief: `ui/BRIEF.md`.

**North star.** Home is a calm room where your bots live as faces. A **Now** surface shows what is happening and what comes next. Every piece of real work opens as a **focused full-screen flow**: a chat, a bot's computer, a coding session, an approval. The thing you touched carries you there as a **shared element**: a face becomes the chat header, a job card becomes the live terminal, a computer thumbnail becomes the live desktop. Nothing pops in from nowhere, and every move can be reversed exactly.

**Seven rules** (each one is enforced by a test or lint rule; see ARCHITECTURE.md §9):

1. **Truthful.** Faces and status lines show only states from real daemon signals (`design/face-spec.json` → `truthfulStates`, first match wins). Sample data is never shown, not even while loading.
2. **Anticipatory.** The app shows what is about to happen before it happens, using only real pre-signals. Examples: countdowns, "If you approve…" previews, a "Coming up" list, ghost cards created from real events, and "This will: …" lines on committing buttons.
3. **Plain words.** One main button per card. Advanced options sit behind one **More**. Simple mode shows no ids, no JSON and no internal names (§9 glossary, enforced by lint).
4. **Zero dead ends.** Every empty, error or missing-step state carries an action in place: a secure card, a paste box, or a "Set it up" button. Nothing says "go to Settings" without taking you there. Nothing tells the user to run a command.
5. **One look everywhere.** The compact layout (under 600 px) is the same on Android and in the desktop Dock.
6. **Every card has a Settings row and every Settings row has a card.** Each Settings panel ends with **Ask Cindro instead**, which pre-fills the executive's composer.
7. **Calm.** At most one animated attention cue on screen at a time (for example the amber ring pulse). Colour comes only from bots and semantic states.

---

## 1. Surface vocabulary

| Code | Surface | Component root |
|---|---|---|
| **SH.Top** | Desktop top bar, 56 px (BRIEF §3, F09): Home · Team · Inbox, the ask bar, the Now pill, the connection pill, STOP, the Cindro face. No Spine, no Settings tab, no menu | `<TopBar>`, `<NavLinks>`, `<AskBar>`, `<NowPill>`, `<ConnectionPill>`, `<HoldButton tone="stop">`, `<CindroFace>` |
| **SH.Bottom** | Compact (Android and the 540 px Dock): a top strip (face, pill, STOP), a floating ask bar with the Now pill, and a 64 dp bottom bar Home · Team · Inbox | `<BottomBar>`, `<NavLinks bar="bottom">`, `<AskBar floating>` |
| **SH.Ask** | The ask bar and the Ask dialog (Ctrl K; `?ask=` in the URL): one place to ask, search and switch. Search and sending are S10's | `<AskBar>` |
| **SH.Sheet** | The Cindro sheet from the face (`?sheet=`): four tiles You · Connected · Safety · About. From the right on desktop, from the bottom on compact | `<CindroFace>` |
| **SH.Rail** | The side slot on Home, Team, a bot and Inbox: a quiet placeholder card until S02's activity rail (Now / Coming up / Devices) fills it | `<ActivityRail>` (S02) |
| **SH.Toast** | Toasts and undo bar | `<Toaster>` |
| **W0 Wake** | Boot animation | `<Wake>` |
| **W1 Connect** | First-run connection: local, find server, pair, install mode, what bots may use | `<ConnectFlow>` |
| **H Home** | The room: greeting, Needs you, faces, Handled, briefing, apps gallery, devices | `<Home>` |
| **B Bots** | Pinned faces row, then the chat list (one row per bot), with subagents nested | `<BotsIndex>` |
| **C Chat** | A bot's space: header face, TodayStrip (executive only), thread, status line, composer, inline cards | `<BotSpace>` |
| **C.Panel** | Bot panel: Activity · Tasks · Library (side slot on desktop, sheet on compact) | `<BotPanel>` |
| **ST Stage** | Full-window big views: Computer · App · Code · Browser · Canvas · Replay | `<Stage>` |
| **I Inbox** | Needs you · Updates · Messages & calls (Captures is a filter) | `<Inbox>` |
| **K Call** | Call screen (full screen on Android, floating call pill window on desktop) and screening card | `<CallScreen>`, `<ScreeningCard>` |
| **V Voice** | Voice orb (push to talk / hands-free) and Summon panel | `<VoiceOrb>`, `<Summon>` |
| **SET** | Settings **sheet inside the main window**: You · Bots · Connections · Permissions · Vault · Usage & updates | `<SettingsSheet>` |
| **OV** | Overlays: Driving overlay, consent prompt, lock gate, device sheet, approval sheet, identity-changed block | `<DrivingOverlay>`, `<ConsentPrompt>`, `<LockGate>`, `<DeviceSheet>`, `<ApprovalSheet>` |
| **AN** | Android native surfaces: notifications, lock-screen approval activity, home widgets, Quick Settings tile, share target, foreground service | Kotlin plugins |
| **BG** | Headless: protocol clients, outbox, heartbeat, judge runner, sync loop | `src/protocol/*`, Rust/Kotlin |

---

## 2. Information architecture (feature to surface)

FEATURES.md lists every item with its surface. The rules behind the mapping:

| Feature family | Lives in |
|---|---|
| Talking to a bot, tasks, approvals, questions, cards, diffs, attachments, plan mode, co-worker mode | **C Chat** (inline cards) |
| What is happening now and next across bots | **Now** (rail or sheet), ActivityLine next to every face |
| Live computers, terminals, apps, browser, canvas, replay | **ST Stage**, entered from cards or the panel |
| A bot's tasks, memory, skills, files, notes, action history, computer thumbnail, app | **C.Panel** |
| Things waiting on you, briefs, alerts, reviews, phone messages, calls, captures | **I Inbox** |
| Configuration | **SET**, plus the matching chat card |
| Security posture and STOP | **The Cindro sheet › Safety**, STOP always in the top bar (the top strip on compact and Android) |
| Calls | **K Call**, Inbox › Messages & calls, SET › Connections › Phone calls |
| Phone-only native (lock-screen approval, widgets, QS tile, share target) | **AN** |

Inbox has **three segments**, not six:

| Segment | Contains | Filters |
|---|---|---|
| **Needs you** | Approvals, questions, Proxmox questions, conflicts that need a choice | By bot |
| **Updates** | Briefs, alerts, proactive items, reviews (proposed memory or skill writes), handled receipts | Briefs · Alerts · Reviews |
| **Messages & calls** | Inbox threads, phone messages, missed calls, call recents, captures | Messages · Calls · **Captures** |

Settings live in the Cindro sheet: four tiles, You · Connected · Safety · About (BRIEF §3, S12; §6.12). Each row uses the §9 glossary.

---

## 3. Navigation and layout math

### 3.1 Breakpoints (window width, in every mode)

The frame is BRIEF §3's: a top bar on desktop, a bottom bar on compact, never a Spine. `app/src/shell/layout.ts` holds the math and `layout.test.ts` checks the sums.

| Class | Width | Layout |
|---|---|---|
| compact | < 600 | Top strip 56 (face, pill, STOP) + one column + floating ask bar + bottom bar 64 (Home · Team · Inbox); the side slot and the Cindro sheet rise from the bottom (identical to Android) |
| medium | 600–1023 | Top bar 56 with a shorter ask ("Ask Cindro", no key hint) and the short pill; one centre column; the side slot is a 360 sheet (S07, see PLAN F09 Outcome) |
| expanded | 1024–1439 | Top bar 56; centre (content max 760) + side slot 320 |
| large | ≥ 1440 | Top bar 56; chat list 280 (on a bot's page only) + centre + side slot 360 |

**The widths add up.** At 1024: 704 + 320 = 1024 (the 760 content column fits the 704 centre at its padding). At 1280: 960 + 320 = 1280, the content centred in 960. At 1440 on a bot's page: 280 + 800 + 360 = 1440. There is never a fourth column. The side slot collapses to a 56 px face column (S07).

### 3.2 Desktop expanded

```
┌ Top bar 56 ────────────────────────────────────────────────────────────────────────────────────────────┐
│ (Home) Team Inbox·2   [⌕ Ask or tell Cindro anything      Ctrl K]   ◉ 2 tasks running  ● Connected  [STOP] (face) │
├────────────────────────────────────────────────────────────────────────────┬───────────────────────────┤
│            Centre (content max 760)                                        │ Side slot 320 / 360       │
│            Today / Team / Inbox / a bot / a task                           │ Home, Team, Inbox: Now    │
│                                                                            │ A bot's page: bot panel   │
└────────────────────────────────────────────────────────────────────────────┴───────────────────────────┘
```

- **Top bar (56 px, transparent on the paper grain).** Home · Team · Inbox on the left: the place you are on sits on a raised paper pill; Inbox shows a count of what needs you. The **ask bar** grows into the free space (up to 520) and opens the Ask dialog (Ctrl K, `?ask=`), which grows from the bar: a paper card with a terra ring while it is open (the blue `focus` ring is for keyboard focus on controls). On the right: the **Now pill** ("N tasks running", only while work runs), the **connection pill** (it is the P.offline-state banner: Connecting, Reconnecting in N s with Retry now, Not connected with Connect, Key not accepted with Repair), **STOP** (a hold control, red only while held) and the **Cindro face**, which opens the Cindro sheet.
- **Cindro sheet** (`?sheet=`): a floating paper card from the right, four tiles You · Connected · Safety · About. Sheets and dialogs render above every bar (on a phone, above the floating ask and the bottom bar). Settings, accounts and safety live here, never in a Settings tab. It grows from the face.
- **Side slot.** One job per place. On Home, Team and Inbox it holds the activity rail (S02); on a bot's page, the bot panel. Until they land it is a dashed placeholder card.
- **Pages never show sample data.** Not connected, the page body says "cindro-core isn't reachable" with Retry (or Connect when there is no link); its sections speak only once the stores are seeded from Core. Every empty state has one next step.
- **Stage** takes the whole window except the top bar; Esc closes it.
- **Settings** are the Cindro sheet's tiles, in-window. Never a second OS window, so there is no second socket.

### 3.3 Desktop compact modes

| Mode | Size | Layout |
|---|---|---|
| **Dock** (Linux layer-shell right edge, exclusive zone 540; Windows "Dock to edge") | 540 × full height | Exactly the compact layout: faces row (44 px faces), chat, status line, composer, bottom tabs, Now pill above the tabs |
| **Summon** (Win+Space, `--voice`, KDE applet) | 640 × 420 glass panel centred on the active monitor | Executive face (96) + voice orb + one input. The answer streams in the panel. **Open in Cindro** morphs the panel into the full window (shared element: panel → chat column). Esc hides. |
| **Pop-out card** | Content-sized, always on top, frameless | One live card with a 28 px drag strip and a close button |
| **Hide** | — | Brought back by the tray (Windows) or `--toggle` (Linux) |

Summon and pop-out windows are separate Tauri windows. They do **not** open sockets of their own: every window shares the one Core connection that the Rust core owns, and they send UI intents (for example "open this chat in the main window") over the window bridge (ARCHITECTURE.md §6.4).

### 3.4 Android (same look as compact)

- **Bottom bar** (64 dp + gesture inset): Home · Team · Inbox. The place you are on has a terra dot that glides between them. Search is the ask bar; settings are the Cindro sheet from the face; STOP sits in the top strip.
- **Floating ask bar** above the bottom bar, with the Now pill beside it whenever work runs. Dragging the Now pill up opens the Now sheet (S07).
- **Chat** is full screen. The header face opens the **Bot panel** as a bottom sheet (radius 28). Stage is full screen, rotates to landscape and goes immersive. Predictive back scrubs the reverse shared-element animation.
- **Entry points**: notifications (deep links), the "Talk to Cindro" Quick Settings tile → V, the assistant gesture → V sheet, the share target → Inbox › Captures with a "Send to…" bot picker, and home widgets. A deep link from another app never acts on its own: unlock and voice links ask first (`confirm`).

### 3.5 Keys (desktop)

| Key | Action |
|---|---|
| Ctrl K | The Ask dialog (Ctrl only; no Apple key) |
| G then H / T / I | Home / Team / Inbox (not while typing) |
| Ctrl N | New message to the executive |
| Ctrl 1–5 | Pinned bots |
| Ctrl . | Stop the current turn (shows "Stopping…"; no confirmation, because stopping is always safe and resumable by typing) |
| Hold Ctrl Shift . for 600 ms | **STOP everything**. A hold ring fills around the STOP button; releasing early cancels. Holding STOP itself (pointer, Space or Enter) does the same. |
| Esc | Closes the top layer only. **Never stops a turn.** The one exception is the real-screen Driving overlay, where Esc cancels the take-over, because that is the safety contract. |
| Hold Ctrl Shift M | In-app push to talk (Win+Space is the global hotkey) |
| `/` in composer | Slash menu |
| Tab on an intent ghost chip | Opens the suggested card |
| `]` | Collapse or expand the side slot |
| `?` in the Ask dialog | Shortcut list (S10) |

No action is bound to paste-like chords (Ctrl V, Ctrl Shift V, Ctrl Insert, Shift Insert).

---

## 4. Visual system

All values live in the app's own **`app/design/tokens.json`** (B+, from `looks/sim/looks/b/look.css`; see its `comment` for where each group comes from). `bun design/gen_tokens.ts` writes `app/src/design/tokens.css` and `tokens.ts`, and CI's `bun run tokens:check` fails on drift. Components style through the typed `vars` contract (`src/design/theme.css.ts`); a raw colour, duration, curve or size in a style file fails lint or a unit test. This section names the roles; the numbers are in `tokens.json`, never copied here.

### 4.1 Colour

Dark is the default (`:root`, `[data-theme="dark"]`); light (`[data-theme="light"]`, or `system` under `prefers-color-scheme: light`) has a twin for every colour.

| Role | Tokens | Use |
|---|---|---|
| Paper | `bg`, `s1` (cards), `s2`, `s3` (sunk), `s4` / `s4Hover` (soft fills: secondary buttons, skeletons) | Surfaces, warm in both themes, with a faint `grain` |
| Ink | `fg` (headings, ink pill), `text` (body), `mut`, `faint` (only on bg/s1/s2), `inkFg` (text on the ink pill), `softFg` | Text |
| Lines | `line`, `line2`, `edge` (dark card border), `controlLine` (an off control's 3:1 edge) | Hairlines, borders |
| Semantic | `needsYou` → terracotta, `live`/`info` → blue, `verified` → green, `failed` → red; each with `*Text` (≥ 4.5:1) and `*Dim` fills; `amber` for waiting pills | State colour, never decoration |
| Controls | `knob` (toggle knob), `needsYouOnInk` (the hold ring on the ink pill), `focus` | Small controls |
| Effects | `glow` (only behind a bot that waits on you), `scrim`, `term*` (terminal tail), `faceInk` | |
| Bot palette | `bot-0` … `bot-9` | **Only** faces, the bot's aura, its state ring and its selection tint. Never text in light mode. |

**Send and primary buttons never take a bot colour**: the primary is the ink pill (`fg` with `inkFg` text), so the main action looks the same everywhere.

### 4.2 Type and fonts

Bundled, Latin subsets, SIL OFL (`app/src/assets/fonts/`): **Instrument Serif** (display, regular and italic), **Inter** (variable, UI text), **JetBrains Mono** (code, terminals). All are `font-display: block` with their subset's `unicode-range`; Inter and Instrument Serif are preloaded (`tools/font-preload.ts`), so headings never swap or shift.

| Token | Face | Use |
|---|---|---|
| `display`, `h1`, `title` | serif | Home greeting and Wake name; screen titles; card titles |
| `h2` | sans 600 | Section heads |
| `label` | sans 600, tracked, caps | The kicker (NOW, COMING UP) |
| `body`, `small`, `tiny` | sans | Messages and card text; secondary rows; meta |
| `chip`, `tag`, `button`, `buttonSm`, `link` | sans | Controls |
| `mono` | mono | Tool output, terminals |
| `status`, `timer` (tabular numerals) | sans | Status line; every timer and countdown |

Android honours the system font scale up to 200%. Desktop zoom is 80–200% (Ctrl +/−). At 150% and above, the rail stacks under the content and chips wrap. Text never clips.

### 4.3 Space, radii, sizes, targets

- **Space** (`space.s1`–`s9`), **radii** (`radius.*`: pill, card, tile, modal, sheet) and **sizes** (`size.*`: control and chip heights, toggle and knob, hold ring, focus ring) are tokens.
- **Targets:** 44 px on desktop (`size.control`), 48 dp on Android, with at least 8 px between targets.

### 4.4 Elevation

Light builds elevation from warm shadows; dark from surface steps, a faint `edge` border and deep shadows. Levels `e0`–`e4` and `glass` each set `--eN-bg`, `--eN-border` and `--eN-shadow` per theme (`tokens.json` → `elevation`, `glass`).

| Level | Used by |
|---|---|
| e0 | Room |
| e1 | Spine, rail, rows, the ink pill's lift |
| e2 | Cards, empty and error states |
| e3 | Raised cards, composer, popovers |
| e4 | Sheets, Settings, Lens, Approval sheet (with the scrim) |
| glass | Summon, Now pill, Driving banner |

**Glass capability probe:** at start-up the app times one `backdrop-filter` frame (on WebKitGTK software paths and low-end Android WebView). If the frame takes longer than 8 ms, or the Rust side reports software rendering, `data-glass="off"` swaps glass for opaque e3. The probe result is cached per device and can be overridden in You › Look › "Reduce transparency".

### 4.5 Icons

- Faces are the main icons: every bot, notification, toast and approval carries its face. No emoji.
- Line icons are **Lucide** (ISC): stroke 1.5, 24 grid, rendered at 16/20/24, round caps, `currentColor`. A filled variant is used only for the active nav item.
- A fixed glossary of about 40 icons lives in `icons.ts`, for example terminal = coding task, monitor = computer, phone = calls, shield = Permissions, key-round = Vault, plug = Connections, sparkles = skills.
- State glyphs are always paired with text: ✓ done, ! needs you, × failed, and an empty ring (drawn in CSS) for waiting or next.

---

## 5. Components (primitives and patterns)

All primitives wrap Radix where a11y behaviour matters (Dialog, Popover, Tabs, Switch, Toggle Group, Tooltip, Scroll Area, Dropdown Menu). Each has a test file written first.

| Component | Contract |
|---|---|
| `<Button variant="primary|secondary|quiet|danger" footnote?>` | One primary per card (lint). An optional `footnote` renders a static "what happens next" line under the button in `small`/`--mut`. |
| `<CommitButton effect="…">` | For any committing control. Shows **This will: …** on hover, focus or long-press, and inline on compact (for example "This will: stop 3 tasks, pause 2 routines, deny 1 pending OK"). The effect text is computed from the store. |
| `<HoldButton holdMs=600>` | STOP everything. On the ink pill a terracotta ring (`needsYouOnInk`) fills clockwise over the faint track (the pill's ink) during the hold; releasing early cancels. Under reduced motion the ring still fills in 600 ms (it is progress, not decoration) and a countdown shows ("Hold · 0.4 s"). Keyboard equivalent: hold Ctrl Shift . |
| `<Toggle3>` | Off (`line2` track with a `controlLine` edge) · On (green) · **Waiting** (a soft terracotta track, a terracotta ring round the knob, and the words in `terraText` with a breathing amber dot, on their own line). The words name who it waits for (BRIEF §4): "Waiting for your phone" on a computer, "Waiting for your fingerprint" on the phone itself, "Waiting for your OK" (§12) when the caller names no one. The third state comes from `needs_approval` responses and lands on `security.configuration_applied`, or on Core reading the wanted value back. The whole row (switch, label, optional hint and icon) is one target at least `size.control` tall. |
| `<EmptyState action>` / `<ErrorState action>` | The `action` prop is **required** (TypeScript type plus lint). The error copy says what happened, why, and one fix. |
| `<Skeleton>` | Shows only after **150 ms** and stays at least **300 ms**. Copies the final shape (the last bar is shorter). Shimmers `s4` → `s4Hover` at the `shimmer` duration (static under reduced motion). After 8 s: "Still loading · cindro-core is slow" with Retry. |
| `<Face size state botId>` | SVG from face-spec. `role="img"` with a label like "Atlas, working: Reading CI logs". |
| `<ActivityLine botId>` | Text from `selectActivity(botId)` plus a timer driven by the shared clock. |
| `<StatusLine sessionId>` | Above the composer: face 20 · line · tabular timer · **Stop**. Tap opens the task (Detailed) or jumps to the card. |
| `<CardRegistry>` | Maps (event kind, card_type, setup kind) to a component. Each card is a **pure function of (event, store slice)**, so Replay and Detailed come for free. Unknown kinds render `<NoticeCard>` ("Atlas sent something this app can't show yet", with Copy details in Detailed). *S11:* setup cards (`setup_review` / `specialist_review` rows) resolve through `SetupCardSlot`, which reads Core's onboarding state, so the same card is live in any chat; their kinds are listed in `cards/SetupCard/kinds.ts` (`CORE_KINDS`, with a spec test), and an unknown setup kind renders `<NoticeCard>`. |
| `<NextLane steps>` | A checklist strip on multi-step cards (pair, sign-in, calls setup, laptop check): ✓ done, ● current, an empty ring (CSS) for next, each with an in-place fix. |
| `<SecureField>` | Masked input. The value is held only in a ref (never React state, never the store), sent straight to Core, then zeroed. `FLAG_SECURE` is set while it is focused on Android. Excluded from `--log-ui`, telemetry and the redaction-checked logger. |
| `<CopyButton>` | On every message, tool output and code block. Copies the full text even when the screen caps at 12k characters. |
| `<IntentChip>` | A ghost chip above the composer (for example "↵ Open phone setup card"). Tab or tap opens it. Matched locally from a fixed intent table, never from the model. |
| `<AskCindro panel>` | Footer link at the bottom of every Settings panel. It closes Settings and pre-fills the executive's composer ("Help me with Permissions: "). |
| `<HostOnlyNote>` | The single "About this device" explanation for hidden host-only rows. |
| `<ReceiptPill>` | A one-line collapsed state for resolved cards: "Approved once · by your phone · 10:42", "Done · 121 GB free · 0:08", "Stopped". |

---

## 6. Screens

Each screen lists its anatomy, data, states and motion. Every empty or error state names its action.

### 6.1 W0 Wake

- **Timeline (2–4 s):**
  - 0 ms: black screen.
  - 0–600 ms: a 4 px point of light breathes.
  - 600–1000 ms: it swells into the executive's face (`spring.glide`).
  - Eyes open from a line (110 ms) and blink once.
  - 24 particles burst in the bot colour (700 ms, a single event); the glow settles (glow 3200, a single cycle).
  - Status lines from `status.get{boot:true}` stream in with a 40 ms stagger, for example "cindro-core reachable ✓", "2 devices online", "Memory loaded", "1 thing needs you".
  - The face glides to Home (or to the executive's chat during onboarding).
- **States:** no Core found → the last line turns amber ("No Cindro Core on this computer yet") and W1 starts. Any key or tap skips. `ui.prefs.boot=false` turns Wake off. Reduced motion → a 300 ms fade with plain text lines.

### 6.2 W1 Connect

- **Linux with a local daemon:** connects silently with the admin token, and the screen is skipped.
- **Windows step 0:** "Where should Cindro run?" with two 160 px tiles, **On this PC** and **Connect to my Cindro Core**. Each carries a footnote ("Runs everything on this computer" / "Uses your server; this PC just connects").
- **Connect path:**
  1. **Find my server.** Tailscale peers, reachable first, each with a probe dot. Empty state: "Tailscale isn't signed in" with **Open Tailscale**; "Tailscale isn't installed" with **Get Tailscale**.
  2. **Type the address**, then a 6-digit code (6 boxes, auto-advance, paste-friendly). The pairing countdown ring is shown when the code came from a QR.
  3. **What may bots use on this computer?** Files / isolated desktop / Claude Code / real screen (ask · never), pre-filled from `lend-defaults.ini`. Each toggle has a "This will:" line.
- **Identity changed (desktop):** a blocking card "Your server's identity changed. For your safety Cindro won't connect until you pair again." with **Pair again** and **Forget this server**.

### 6.3 H Home

- **Order** (sections rise with a 40 ms stagger):
  1. Executive face (96, aura), greeting in `display` ("Good morning, Sam"), date, time and mode, and "2 things need you. The rest is handled on cindro-core."
  2. **Needs you**: approval and question cards in compact form; tapping one scrolls to it in its chat.
  3. **Faces**: every bot as a 64 px face with its ActivityLine and state word.
  4. **Handled just now**: receipts from the last 12 h.
  5. **Briefing** card with Reply and Open today's plan.
  6. **Apps your team built** gallery (tiles 16 radius → ST.App).
  7. **Devices**: server, laptop and phone, each online or down, with lent tools (on / asks / off / paused) and work waiting.
- **Rail:** Now · Coming up · Devices.
- **Detailed** adds activity by bot, the command center and system stats for this computer (sparklines).
- **Setup not finished:** a "Finish setting up · 3 left" card at the top with **Continue**.
- **Data:** `home.summary` (primary), `status.get`, `devices.overview`, `bots.list`, `approval.list`, `question.list`, `briefing.get`, `jobs.list{active_only}`, `proactive.items.list`.
- **Offline:** the cached Home is shown with "From 3 min ago" and a banner "cindro-core isn't reachable · Reconnecting in 4 s · Retry now".

### 6.4 B Bots

- **Pinned faces row** (56 dp / 44 px in Dock), horizontally scrollable, with drag to reorder (pins sync in `ui.prefs.pins`). On touch a swipe scrolls the row and a long-press starts the drag.
- **Chat list**: one row per bot (never twice). Each row shows the face (32), name, ActivityLine or last line, time, and a terracotta dot when it needs you (BRIEF §1: terracotta means needs you); that bot sits right under the executive. Subagents nest under their parent with a `✦ n` badge (Detailed; Simple keeps the badge only), and finished ones drop out. A **Hire a bot** tile sits at the end (starts the `bots.propose` card in the executive's chat). **Pages** lists custom manifest pages below a divider (Detailed only).
- **Prefetch:** 120 ms hover or pointerdown on a row pre-warms `session.history` and `bots.panel`.
- **Empty:** "Only your executive so far" with **Hire a bot**.

### 6.5 C Chat

- **Header (56):** face (32, shared element), name, ActivityLine, model chip (the real running model; tapping it explains fallbacks), the speaker toggle (speak replies) and a `⋯` menu (Replay, folder for this chat, switch Brain, goals, delete chat, Detail level for this screen). *S04: a Simple · Detailed pill and the turn's Stop sit in the header until the `⋯` menu (S08) takes the pill and the composer (S05) takes Stop beside Send.*
- **TodayStrip** (executive chat only, collapsible, remembered): a one-line summary "2 need you · brief at 7:30 · 3 tasks running". It expands to the Home summary (S07; S04's needs-you count links to Home). It is not a substitute for Home.
- **SetupProgress** (during onboarding): dots for You · Brain · Phone · Laptop · Connections. The current one is a 24 px pill; finished ones are green. *S11:* built as the setup chat's "Set up so far" glance over Core v2's objectives (done pills and an "N to go" list; dots and the count on a phone). The proof-backed version (Brain, Accounts, Devices, Phone, Bots) waits on Core `setup.state` (setup phase S5).
- **Thread** (`role="log"`): messages (bubble radius 18, `thread` 18 gap). `<ThinkingBlock>`, inline cards from the registry, `<JobCard>`s, `<ReplyChips>`, attachments, diffs (Stage, Revert, Commit, Open PR on host). The `<TodoCard>` is pinned at the top while active. "Load earlier" pages 60 at a time. Messages show at most 12k characters on screen, with Copy for the full text.
- **Simple vs Detailed:** Simple shows messages, approvals, errors, the status line and chips. Detailed adds tool calls (args and results), steps, `aside` text, policy decisions, routing, timings, model/provider, token usage and evidence links. Switching keeps the scroll anchor on the same message (lossless; nothing is re-fetched).
- **Status line + composer:**
  - The composer is an e3 well with radius 18, auto-growing to 8 lines.
  - Left: attach and mode pill (Chat · Plan · Co-worker; Build is not a per-chat mode, §12).
  - Right: mic, then **Send** and **Stop** side by side. Stop shows only while a turn runs and never replaces Send. While a turn runs, Send becomes **Queue** (icon and label change, colour does not), and a queued chip says "Will send after this step".
  - Attachment chips warn before sending ("Atlas's brain can't see images · Switch").
  - Intent ghost chips and the `/` menu sit above the composer.
- **Offline:** the bubble shows "Waiting to send · will send when cindro-core is back". The pill shows "Offline · 2 waiting".
- **After `session.replayed`:** a "Caught up · 4 new" toast; tapping it scrolls to the first new item.

### 6.6 C.Panel (bot panel)

- **Head:** live face (80; press for a reaction), name, role, state, **Pin/Unpin**.
- **Activity tab:**
  - Suggestions (hideable; tapping one sends it as a message).
  - **Computer** thumbnail (about 1 fps, 320 px) with Asleep / Awake / Working / You have control.
  - **Its app** preview with Open big.
  - **Now**.
  - "Thinks with … on cindro-core" (Brains).
  - **Coding on your laptop** ("1/2 running").
  - **Call me**.
  - **Action history** (with Cancel).
- **Tasks tab:** tasks with state chips, objectives with progress, the Queue (queue a task now or later), Holds.
- **Library tab:** Files (bot workspace and mobile roots; upload with the picker; sync status), Memory, Skills, Notes.
- **Desktop:** the side slot (320/360). **Compact:** a bottom sheet from the header face (detents 50% / 92%).

### 6.7 ST Stage

The Stage is full window. It has a top bar (Close · bot face and title · tabs · More) and the content at 24 px gutters.

- **Computer:** the live canvas (shared element #5; the same `<canvas>` is portalled so frames never stop). The execution location is labelled ("Atlas's server desktop" / "Isolated desktop on your laptop" / "Your real screen"). The glowing agent cursor shows. Controls: **Pause bot**, **Take the controls** / **Hand back**, an apps drawer, and the budget under More. Touch maps to coordinates on Android, and pinch zooms.
- **Code:** an xterm view of the coding session, session tabs, the "Tell Claude Code something…" input, Allow/Deny for permission prompts, and Stop.
- **Browser:** a screenshot view, nav bar (back, forward, reload, address), tabs, and click-by-reference.
- **App:** a sandboxed iframe (isolated origin, no Cindro cookies or tokens), with a back stack for drill-down. Empty: "Atlas hasn't built its app yet" with **Ask Atlas to build it**.
- **Canvas:** saved live cards, drag order, pop out.
- **Replay:** a timeline scrubber, first / step / play / last, 0.5–4×. Cards are rendered by the same registry from the history.

### 6.8 I Inbox

Three segments (§2). The list has rows with face, source line, title, time and an amber dot. Each row opens its detail in place (expanding the card) or jumps to the chat card (shared element #10 pulse).

- **Updates** rows carry chips: Later · Done · Not important · Always tell me · Mute sender.
- **Messages & calls** includes the agent-phone threads (priority badges low/normal/urgent/critical, reply buttons, missed-call fallback cards with approve / deny / call again / mute 30 min, receipt cards), call recents with transcripts, a **Red alert** button (confirm sheet: "This will: wake every bot into a shared war room"), and group chat / conference starters.
- **Captures** filter: items with provenance, status, routed bot and extracted info, plus Retry / Archive / Send to….
- **Empty:** "Nothing needs you" with a receipt count and **See what was handled**.

### 6.9 SH.Ask (was Lens)

- The Ask dialog F09 built (`AskBar.tsx`): a 640 px paper card that grows from the ask bar (from the bottom on compact), Ctrl K or the bar, `?ask=` in the URL so Back closes it. S10 fills it: the input sits in front of grouped results: Chats, Bots, Memories, Skills, Tasks, Notes, Pages, Commands, Settings rows.
- The coverage line is honest, for example "Searching chats, memories, skills, tasks and notes". It lists any source not yet searchable.
- Arrow keys and Enter; `?` shows shortcuts.

### 6.10 K Call

- **Android incoming:** a full-screen activity over the lock screen, with the bot face (160) breathing in the bot colour, "Atlas is calling", the reason, and Accept / Reject (72 dp).
- **In call:** a push-to-talk button (hold), the state label (ringing, listening, transcribing, thinking, speaking, waiting for you), a live transcript and live log drops, and End.
- **Desktop:** a 360×120 floating call pill window with the same states and a mic and speaker picker.
- **Screening card:** caller number, live transcript, **Take over** / **End**. An overlay and notification on Android; a slide-in on desktop.

### 6.11 V Voice and Summon

- **Orb:** 160 px. Its scale follows the mic RMS (0.95–1.15). Captions rise under it.
- **Modes:** hold to talk, or hands-free (VAD with 0.5 s of silence). Listening pauses while the bot thinks or speaks.
- **Controls:** output device picker, typed fallback field, Stop, target bot picker.
- **Summon:** the same orb in the 640×420 glass panel, with **Open in Cindro**.
- Voice never approves anything.

### 6.12 SET Settings (in-window sheet)

**Superseded by BRIEF §3 (S12):** Settings are the Cindro sheet from the face, with four tiles (You · Connected · Safety · About), not six sections. Each tile's panel opens in place under the tiles; on compact the sheet is the whole screen and rises from the bottom. Everything about one bot (its brain, memory, skills, routines, what it may do alone) lives on that bot's page (BRIEF §2 rule 2); until those pages own them, the sheet's rows for them ask Cindro (owners in PLAN S12's Outcome). The table below is kept for the rows' contents, which P01–P09 bring into the tiles.


- **Desktop:** an e4 sheet sliding from the right: width min(880, window − 64), full height under the title bar, scrim α .55, shared element from the gear (#9). Left list 200 px; panels push at 380 ms.
- **Compact:** a full-screen push.
- **Search** at the top filters rows and highlights matches.
- Each row shows an icon, a name and a one-line summary, for example "Permissions · Ask first · Safety reviewer on".
- Each panel ends with **Ask Cindro instead**. Security-gated rows use `<Toggle3>`. Host-only rows are hidden, with one `<HostOnlyNote>` at the bottom of the section ("Some options are only on cindro-core itself").

| Section | Rows (advanced options in More) |
|---|---|
| **You** | Account & names · Look (theme dark/light/system, Detail level Simple/Detailed + per screen, motion Full/Reduced/Follow system, Reduce transparency, Wake animation) · Notifications · Modes · Voice (voice service, voice library, speak replies, "Hey Cindro") · Shortcut · Start at sign-in · Lock app (fingerprint / PIN) |
| **Bots** | Per bot: Bot Studio (face, name, colour, personality, voice, folder on this computer) · Brains (Chat / Work / Phone tabs: service, model, effort, fallback, "Use default"; global defaults on the Overview tab) · Phone line (voice + sample, speed, model) · Memory · Skills · Routines (timed, recurring look-ins, workflows) · Chief of staff · Queue · Teammates · Custom agents · Architecture (More) |
| **Connections** | Accounts (Google, GitHub, Canvas + per-bot access + mail watch) · Devices (this computer: Sharing, Chrome, coding agents, mode, Forget server; laptops; phones; Chrome extension; what bots may use) · Folders & sync · Tool connections & Add-ons · Phone calls (setup checklist, Twilio verify, caller IDs, who answers, screening, Texts, Bluetooth relay under More) · Remote machines & Proxmox |
| **Permissions** | Overview (first: mode, Safety reviewer health, problems each with a fix) · Mode per bot · Rules (Always ask / Allow without asking / Never allow) · Standing OKs · Safety reviewer · House rules · Off switches · Restore points · Activity record · Incidents · Domains |
| **Vault** | Keys · Sign-ins (ChatGPT, Claude) · Passwords (Vaultwarden "Cindro" collection, per-site "log in by itself" / "ask me each time") · Recovery PIN · Browser profiles (More) |
| **Usage & updates** | Usage & limits (reported vs estimated) · Capacity · Backups · Updates · About (app, Core version) · Advanced (Hooks host-only, Diagnostics, server-declared pages) |

### 6.13 Overlays

- **ApprovalSheet:** e4, 480 px on desktop, a bottom sheet on compact. Shows the phone illustration, "Confirm on your phone · fingerprint" and the expiry ring. **Use recovery PIN** (6 boxes; 3 tries, then "Locked until 11:12"). Initial focus is Approve.
- **LockGate:** full window. The executive face (96, sleeping), "Approve on your phone to unlock", a ring with the challenge expiry, and **Use PIN instead**. It updates instantly on `auth.event`.
- **DrivingOverlay:** a per-monitor click-through overlay. An 8 px glow inset in the bot colour (glow 3200), a 44 px glass banner at top centre reading "Cindro is using your computer · Esc to stop", and a glowing cursor (24 px ring, 120 ms trail).
- **ConsentPrompt (Windows):** an always-on-top 420 px card, "Atlas wants to use your computer for 10 min" with Allow / Deny and "Remember for Atlas". Also a toast.
- **DeviceSheet:** device header (shared element from the dot), online state, latency, lent tools, work waiting, Revoke (danger; "This will: …").
- **IdentityChangedBanner (Android):** a soft, dismissible amber banner "Your computer's identity changed" with **Pair again**.

### 6.14 Android-native surfaces

- **Ongoing notification:** "Cindro connected" plus the top ActivityLine and **Stop all**.
- **Needs-your-OK notification:** call category, full-screen intent, public version "Cindro needs your OK". Actions: Deny (no fingerprint) and Approve (opens `ApprovalActivity`).
- **Channels:** Urgent · Important · Briefs · Digest · Needs your OK · Updates · Wake. The bot face is the large icon. Later / Not important actions.
- **Home-screen widgets:** Live card tiles (compact, default, tall, xtall), bot face, launcher previews.
- **Quick Settings tile:** "Talk to Cindro".
- **Share target:** "Send to Cindro".

---

## 7. Motion language

**The source is `ui/MOTION.md`** (owner-approved, binding). Its §2 names every move (`tap`, `card`, `big`, `land`, `stagger`, `breathe`, `fade`) and its values; `src/design/motion.ts` and the `--dur-*`, curve and spring tokens carry them. Where anything below disagrees with MOTION.md, MOTION.md wins.

The animation library is **Motion** (`motion/react`), using `layoutId` shared elements. It works in WebView2, WebKitGTK and Android WebView. The View Transitions API is used only behind a capability probe. Content animates only `transform` and `opacity`; small controls may also cross-fade colour and shadow at `tap` (MOTION §2).

### 7.1 Curves and springs

See MOTION.md §2 and `app/design/tokens.json` (`motion.ease`, `motion.out`, `motion.soft`; `springs.card`, `springs.big`, `springs.land`). `tap` is a 120 ms tween, not a spring.

### 7.2 Durations

See MOTION.md §2 and `tokens.json` → `durations` (the named list the generator, `vars.duration` and `ms()` share): tap, fade, card, big, stagger, breathe, glowSettle, peek, hold, skeletonDelay, skeletonMin, skeletonSlow, doneHold, undoHold, copied, shimmer.

### 7.3 Enter and exit rules

- **Enter:** opacity 0→1, y +12→0, scale .98→1, `ease`, at the element class's duration.
- **Exit:** fade only, 150 ms, `soft`. Exits are about 2/3 of the enter length. Nothing slides out while something else arrives.
- **Streaming text:** no per-token animation. A 1 px caret blinks, and the bubble grows smoothly (180 ms).
- **Lists:** FLIP with `spring.land`. Removed items fade, then their height collapses in 180 ms.
- **Faces:** look transitions take 500 ms. Hover squash 1.04/0.97 over 250 ms, press 1.12/0.86 over 80 ms. Pointer tracking is ±4/±3 px, desktop only.
- **Reply chip → bubble:** the tapped chip morphs (`spring.morph`) into the user's bubble; the other chips fade.
- **Rollback:** a failed optimistic change shakes back (3 × 4 px over 180 ms) to its old value, with a toast giving the plain reason and **Try again**.

### 7.4 Shared-element catalogue

| # | From → To | `layoutId` | Detail |
|---|---|---|---|
| 1 | Wake light → Home executive face → chat header | `face:<botId>` | `spring.glide`; the name fades in 120 ms after landing |
| 2 | Home / Bots / Spine face → chat header (32) | `face:<botId>` | The thread rises behind it with a 40 ms delay; the composer slides up 16 |
| 3 | Chat list row → chat header bar | `row:<sid>` | The row background stretches; the last line crossfades into the ActivityLine |
| 4 | Rail or inline JobCard → ST.Code / task detail | `job:<id>` | The card's 3 tail lines become the terminal's last 3 lines (same text), then xterm mounts behind |
| 5 | Computer thumbnail → ST.Computer | `desk:<botId>` | The same `<canvas>` is portalled, so frames never stop. The watch switches from thumb to live after landing; the first live frame crossfades in 200 ms |
| 6 | Inline ApprovalCard → ApprovalSheet → receipt pill | `approval:<id>` | The card lifts to e4 and the scrim fades in. On resolve it shrinks into the green receipt pill at its thread position |
| 7 | Composer mic → Voice orb | `mic` | The mic circle grows into the 160 px orb; the composer fades and captions rise |
| 8 | Device dot / Devices tile → DeviceSheet | `device:<id>` | The dot becomes the avatar in the sheet header |
| 9 | Setup card "Change later" / gear → Settings row | `setting:<key>` | Card → row inside the in-window sheet (a true shared element, because Settings is in the same window) |
| 10 | Notification / deep link → chat card | — | Scroll to the card, then a 2-beat amber ring pulse (2 × 600 ms) |
| 11 | Live card → pop-out window | `card:<id>` | Scale to .9 and fade (150); the new window fades in at the card's screen rect |
| 12 | Stage tab switch | Stage frame | Horizontal push 34 px plus crossfade, 380 |
| 13 | Summon panel → main window chat column | `summon` | The panel rect morphs into the chat column; the main window opens at the panel's rect |
| 14 | Approve button → "Waiting for your phone" pill | `approve:<id>` | The button shrinks into a pill with a phone glyph and an expiry ring |

Back and Close always run the exact reverse. Android predictive back scrubs the shared-element progress with the gesture and commits at 35%.

### 7.5 Reduced motion

Per MOTION.md §2. Reduced motion is on when the OS says so (`prefers-reduced-motion: reduce`, honoured in CSS and read natively on each platform) or when Cindro's own setting sets `data-motion="reduced"` (and the `--reduced-motion` flag).

- Every move becomes `fade`; shared elements cross-fade.
- Faces show the static pose of their state (no blink, glance, tricks or loops); a state change is an instant swap plus the text label.
- Wake becomes a fade.
- Shimmer becomes a static `s4` block; spinners become "Loading…".
- Progress rings become "2 of 5".
- The hold ring keeps filling over the 600 ms hold (it is progress, tied to the commit), and a numeric countdown shows beside the label ("Hold · 0.4 s").
- Timers keep ticking. Haptics are unaffected (they have their own setting).

---

## 8. Anticipation and feedback

### 8.1 Show what is about to happen (real pre-signals only)

| Pattern | Source | Behaviour |
|---|---|---|
| **If you approve…** | Approval card fields what, target, scope, safer options | "If you approve: Atlas runs a disk check on your laptop. Takes about 2 s. Only this once." |
| **This will: …** | Store state | Shown on every `<CommitButton>`: STOP everything, lend toggles, revoke device, delete chat, Off switch, Restore point restore |
| **Coming up** (rail) | `schedule.list`, `checkin.list`, briefing time, mode transitions | Next 3 items, each with a live countdown ("Morning brief · in 7 h 12 m"). Hovering a face shows that bot's next item |
| **Ghost JobCard** | `ev:tool_call` named `start_job` | A `<JobCard state="starting">` with the call's label appears in the thread and in Now instantly. It becomes the real card when `job.changed` arrives (same `layoutId`). If no job arrives within 20 s, it shows "Didn't start" with Retry |
| **Ghost ApprovalCard** | `action.updated` with state `checking_permissions` | A dashed card "Checking if this needs your OK…". It fills in place when `approval.requested` lands, or collapses into "Allowed by your rules" |
| **Ghost QuestionCard** | `job.changed` with state `needs_input` | A question skeleton that fills on `question.asked` |
| **Countdown rings** | Device code (15:00), pairing code (5:00), approval `expires_at`, unlock challenge | The ring turns amber in the last 20%. At 0 it offers **Get a new code**, never a dead state |
| **Reconnect** | Transport | "Reconnecting in 4 s · Retry now". After 3 failures: "cindro-core isn't reachable · Check Tailscale" with **Find my server** |
| **Composer hints** | Attachment plus model capabilities; running turn | "Can't see images · Switch"; Send becomes Queue |
| **Intent ghost chips** | Local intent table on composer text | "set up my phone" → "↵ Open phone setup card" |
| **Mode chip** | `mode.get_active` | "School until 3:10 pm → Free". On leaving a mode: "3 things waited for you" |
| **"What happens next" footnotes** | Static copy per card type | For example under Pair: "Your phone will ask for your fingerprint next" |
| **Next lane** | Card step state | The multi-step checklist (§5) |
| **Prefetch** | 120 ms hover or pointerdown | Pre-warms history and the panel, so opening a chat is instant |

### 8.2 Optimistic UI (with honest rollback)

- **Send:** the bubble appears instantly as ◌ "Sending", becomes ✓ on `accepted` (150 ms tick), or shows "Waiting to send" while offline. `request_id` makes retries exactly-once.
- **Low-risk changes** (pins, reorder, notes, chip taps, simple toggles): applied instantly; on error they shake back with a reason and Try again.
- **Never optimistic:** approvals, security mutations, `needs_approval` settings. These show "Waiting for your phone" ("Waiting for your fingerprint" on the phone itself, BRIEF §4) (or "Waiting for your OK", §12, where no one is named) until `approval.resolved` or `security.configuration_applied`.
- **Stop:** the turn freezes immediately (caret hidden, "Stopping…") and resolves to "Stopped" on `final{cancelled:true}`, never "Done".

### 8.3 Live status by the face

- `selectActivity(botId)` is the **single** selector behind ActivityLine, StatusLine, the Now pill and rail, the faces row badge, the Windows tray tooltip and the Android ongoing notification. All timers use **one shared clock** (a single rAF loop when visible, a 1 s interval when hidden).
- **Ladder:** needs-OK > call > coding event > worker step > start_job label > thinking > done. After 30 s of silence: "Still working · 0:45".
- **State ring:** a thin arc in the bot colour, indeterminate while thinking (3200 ms rotation; static under reduced motion), determinate when a job reports steps.

### 8.4 Progress you can feel

- **Job card:** steps (✓ done, ● current with an elapsed timer, ◌ next if known) and a 2 px progress hairline in the bot colour.
- **Haptics (Android):** a light tick on send, a double tick on approve success, one heavy tick on STOP (stop everything), and an error buzz when a message didn't send (S05). The chat's own Stop and "Stopped" have no haptic. Desktop is silent by default (optional soft cues).
- **Completion:** the job card holds "Done" for 6 s (`doneHold`), then collapses into a receipt, and the Now item moves to Handled. The face is separate. It shows `happy` for as long as Core reports it: Core's `face_state` is `happy` for 30 s after a verified task (`kHappyWindowMs`), unless a higher state wins. The app never shortens or overrides it (§12).

---

## 9. Plain-words glossary (copy lint, F10)

The table lives in `app/src/copy/glossary.json`, the one source read by `src/copy/glossary.ts` and by the `cindro/glossary-copy` lint; a test keeps this table equal to it, row for row. Words are listed singular. Plurals (sessions, policies, kill switches), any case, and spaces, hyphens or line breaks between the words of a term (kill-switch, audit⏎log) all match. Verbs match too: "Schedule a call", "Choose a provider" and "Grant it" fail.

| Internal | Shown to the user |
|---|---|
| session | chat |
| job / worker | task ("Worker for Atlas" only in Detailed) |
| task queue | Queue |
| daemon / jarvisd | Cindro Core / cindro-core |
| MCP server / MCP | Tool connection |
| plugin | Add-on |
| connector | Account |
| approval | Needs your OK |
| policy | Permissions |
| judge / reviewer | Safety reviewer |
| constitution | House rules |
| grant | Standing OK |
| kill switch | Off switch |
| snapshot | Restore point |
| audit log | Activity record |
| lend / lending | What bots may use here |
| provider | Sharing |
| outpost | Remote machine |
| widget | Live card |
| emergency.stop / emergency stop | STOP (everything) |
| profile (model) | Brain |
| schedule / check-in | Routine |

**Allowed phrases.** A banned word may appear only inside one of these fixed phrases (`allow` in `glossary.json`):

- **Safety reviewer** (and plural): the shown word for judge and reviewer. "reviewer" on its own fails.
- **Privacy policy**: the legal page.
- **browser profile** (and plural): Chrome's own word, in Vault under More.
- **home-screen widget** (and plural, "home screen widget" too): Android's own word for launcher widgets.
- **Grant … access** ("Grant access", "Grant microphone access", up to three words between): Android permission flows.
- **Co-worker** (and plural): the chat mode where a bot works on its own desktop (§6.5 mode pill). "worker" on its own fails.

**What the lint checks.** In `src/copy/`: every string value (not keys, imports, types, `z.literal(…)` arguments, `switch` cases or lookups by key). In `.tsx` under `src/`: JSX text; strings inside JSX expressions (`{"…"}`, `{ok && "…"}`, template literals, both sides of a ternary); the visible props (`title`, `label`, `aria-label`, `aria-description`, `placeholder`, `alt`, `footnote`, `tooltip`, `description`, and the `src/ui` text props `what`, `why`, `body`, `effect`, `panel`, `parts`); and the text keys of object literals (`label`, `title`, `what`, `why`, `body`, `effect`, …), which covers `action={{ label }}` and `steps={[{ label }]}`. It reports every banned word in a string, not only the first.

**Dead ends** (§0 rule 4, P.no-dead-ends). The same lint fails copy that sends the user off to do it by hand: "run this command", "type the command", "open a terminal", "in a terminal", "from the command line", "go to Settings". The fix is an action in place (a button that runs it, or one that opens the right Settings panel), and the copy says so.

**Exemptions** (Detailed-only places, where internal words may show):

- `<Detailed>` and `<DetailedOnly>`: anything inside these two elements. No other element name counts.
- `detailed:` keys in copy (`{ detailed: { worker: "Worker for Atlas" } }`) and `const detailed = …`.
- Files in a `/detailed/` folder under `src/`.
- Files named `*Detailed.tsx` or `*DetailedOnly.tsx` under `src/`. Other names that merely contain "Detailed" (`DetailedToggle.tsx`) are checked.
- Tests (`*.test.ts(x)`) and style files (`*.css.ts`) are not copy.

The lint fails the build when a banned internal term or a dead end appears in user-facing strings outside these places.
---

## 10. Key flows

### 10.1 First run (desktop)

> **S11 note (2026-12-14):** steps 4–6 are built on Core onboarding v2 (PLAN S11 build notes and Outcome). Brain: one tile per brain Core lists, ready first, with every API brain in one "API key" tile; ChatGPT's device code and the vault card sit on the Wake page under the picker. Claude's URL plus code works only on a server Core and is owned by P07; a desktop Core offers "Pick another brain". Cards come from the executive's `team__setup_card` tool; Core enforces the per-turn limit. The coach tour is owned by setup phase S6.

1. **Wake** (§6.1).
2. **Connect** (§6.2): skipped for a local Linux daemon; on Windows, pick a mode, then find the server, enter the code and choose what bots may use.
3. **Stage mode:** the nav (Spine, tabs, side slot) stays hidden. The face glides into the executive's first chat (`onboarding.get` → `onboarding.start`).
4. **Brain** (`<BrainPickerCard>`, three 120 px tiles):
   - **ChatGPT:** the card flips on Y (420 ms) into `<DeviceCodeCard>`. The code is in 40 px mono, with **Copy and open** and a 15:00 ring. On `event:auth.chatgpt.login` success the ring fills green and the card shrinks to "Signed in · ChatGPT". On failure it shows ChatGPT's exact error in plain words plus one fix button.
   - **Claude:** open the URL, then paste the code (`auth.claude.login` → `auth.claude.code`).
   - **API key:** `<SecureFieldCard>`.
5. Cards follow (table §10.2). At most 4 rise per turn (`card` 220).
6. **You're set:** a summary card lists what is on and what was skipped (each skipped item has **Do it now**), with chips **Show me around** / **Start a task**. The nav fades in (rise 550, stagger 40). Show me around runs a 4-stop coach tour (Home, Now, Bot panel, STOP), which can be skipped.

### 10.2 Onboarding stage table

> **Superseded 2026-12-14 by Core onboarding v2 (PLAN S11 build notes):** setup is a conversation in which the executive puts cards up with `team__setup_card`; `onboarding.answer` is retired (`upgrade_required`); brain keys go through a secure `settings.set{api_keys}`. The table stays only as a catalogue of card kinds; the RPC column is out of date.

The card registry uses the verb declared in the card payload when Core provides one; otherwise it uses the RPC below. Unit S11 verifies each row against `daemon/src/ControlServerOnboarding.cpp` and the `executive-onboarding` skill before building.

| Stage | Card kind | Primary RPC on submit | Completes on |
|---|---|---|---|
| Look | identity (body, colour, personality; 96 px live preview cycling idle → thinking → happy) | `bots.identity.set` (executive) + `onboarding.answer` | `bots.changed` |
| Names | identity (its name, your name) | `onboarding.answer` (Core writes settings) | `onboarding.changed` |
| Brain | model | `auth.chatgpt.login` / `auth.claude.login`+`auth.claude.code` / `vault.add`, then `onboarding.select_model`, `profile.test` | `auth.*.login`, `profile.test.result` |
| Personality | identity | `bots.identity.set` | `bots.changed` |
| Life | memory_review (chips like "Classes", "Mock trial") | `onboarding.answer` | `onboarding.changed` |
| Connect | connections / connector_access | `connector.google.oauth.begin` → loopback → `connector.google.oauth.finish`; `connector.github.token.set` / `connector.github.app.set`; `connector.canvas.set`; `connector.grant` | `connector.list` refresh |
| Facts | memory_review (untick / edit / add; nothing stored until **Save these**) | `onboarding.answer` | `memory.changed` |
| Pair | pair (240 px QR + code + 5:00 ring + Next lane) | `devices.pair_start{role:phone}` | `devices.changed` plus the phone setup answering the pair stage |
| Voice | voice | `voice.list_voices`, `voice.preview_clone`, `bots.voice.set` | — |
| Team | bot (hire proposals as mini face cards) | `bots.propose` → `bots.hire` | `bots.changed` |
| Laptop folder | workspace (per bot, folder picker) | `workspace.folder.set{bot,host,os,path}` | `workspace.folders.changed` |
| Permissions | permissions | `policy.mode.set` (may return needs_approval → `<Toggle3>`) | `policy.changed` / `security.configuration_applied` |
| Calls (optional) | calls (checklist + Mistral key paste box + Set up calling) | `vault.add` / `phone.setup` | `phone.calls.settings.changed` |
| Briefing time | briefing (HH:MM wheel, Daily/Weekdays, time zone) | `onboarding.answer` (Core sets the briefing routine) | `proactive.changed` |
| Objective | objective | `onboarding.objective` | `onboarding.changed` |
| Done | progress | `onboarding.finish` | `onboarding.changed{done}` |

Suspend and resume use `onboarding.suspend`, `onboarding.retry` and `onboarding.reset`. Typing "Set up my phone" in any chat shows the intent chip, which presents the same card again.

### 10.3 First run (Android)

1. Wake.
2. **Pair:** a camera viewfinder with a 240 dp corner-bracket frame, or "Type it instead" (host and code).
3. **`<PhoneSetup>`**, a stepper with Later on each step:
   1. Notifications (+ full-screen alerts on API 34+).
   2. Keep awake (battery exemption).
   3. Fingerprint approvals: one fingerprint prompt and one device-PIN prompt, then key enrolment.
   4. Recovery PIN.
   5. What bots may use here: 7 rows, each off / ask / on, all starting at ask.
4. The executive's chat opens. The desktop's pair card animates to ✓ live, and its mirror checklist ticks each phone step.

### 10.4 Approve a command

1. `approval.requested` arrives. If an `action.updated` checking_permissions ghost exists, it fills in place.
   - The face goes to `approval` and its ring turns amber.
   - The Now pill shows "Needs your OK: run a disk check".
   - The Inbox count goes up and an OS notification fires.
2. **The card** (amber border α .35):
   - Face, "Atlas wants to" and the action in plain words.
   - Why, the rule that triggered it, a risk chip, "If you approve…", and Technical details (open in Detailed).
   - Scope segmented control: Once · For this task · Always for this (only the scopes the card offers).
   - **Approve** (primary, footnote "Your phone will ask for your fingerprint") and **Deny…** (reveals "Tell Atlas what to change").
3. **Desktop Approve:** the button morphs into the "Waiting for your phone" pill (#14) and the card lifts into the ApprovalSheet. If no phone is enrolled, the sheet offers **Use recovery PIN**. On `independent_authorization_required` it shows **Set a recovery PIN** in place.
4. **Android Approve:** BiometricPrompt with a CryptoObject signs the challenge, then `approval.respond{proof}`. From the lock screen: heads-up → `ApprovalActivity`. Deny works from the shade.
5. **Resolve** (`approval.resolved` on every device): the card collapses into "Approved once · by your phone · 10:42". If another device answered first: "Answered on your phone" (no error). If `apply_error` is set, the card says so with a fix.
6. The face returns to working and the ActivityLine moves to the next step.

### 10.5 Start and stop a task

1. Type "Find out why the build is failing" and press Enter. The bubble appears at once (◌). The face goes to thinking on `turn_started`.
2. `start_job` tool_call: the ghost JobCard "Investigating the build failure" appears in the thread and in Now; the status line reads "Starting · 0:01".
3. `job.changed`: a live step ("Reading CI logs · 0:12") with a hairline. Detailed shows step tool, args (redacted) and output.
4. **Keep talking:** Send becomes **Queue**; the chip "Will send after this step" shows.
5. **Stop:**
   - Stop on the card → `jobs.cancel` → "The task was stopped."
   - Stop in the status line → `session.cancel` → all of the chat's tasks stop.
   - Both show "Stopping…" until `final{cancelled:true}` → "Stopped" (grey receipt, no haptic, no read-back).
6. **Coding task:** a terminal icon, "Claude Code · cindro · laptop · no window", a live / laptop-off chip and the last 3 lines.
   - Tapping it opens ST.Code (#4).
   - A prompt "Claude Code wants to: edit 3 files" shows Allow / Deny on the card and as chips (`jobs.respond`).
   - If the laptop goes offline: "Laptop offline: waiting for it to come back".

### 10.6 Connect a laptop and coding agents

1. On the laptop, choose Connect to my Cindro Core, then Find my server.
2. Enter the code minted on the host (SET › Connections › Devices › **Add a computer**, which shows a QR + code + 5:00 ring).
3. Choose what bots may use. The title bar shows "Streaming from cindro-core · 23 ms" and a laptop dot.
4. **Coding agents** rows: Claude Code · Codex · Cursor, each "Installed & signed in ✓" / "Installed · Sign in" / "Not installed · Install". Install streams `coding.install` lines into a 4-line mono well with a hairline. Then Sharing on/off and Shared folders.
5. If a bot asks to code and something is missing, the chat shows a **checklist card** with a Next lane (laptop connected · Claude Code installed · sharing on · not paused · Atlas has access), each with an in-place fix.

### 10.7 Pair the phone from the desktop

1. **Add your phone** (or the pair card): a 240 px QR (`jarvis://pair?host=…&code=…&fp=…`), the 6-digit code in 26 px mono, a 5:00 ring, then Get a new code at expiry.
2. The phone scans → hello → paired. The QR tile flips into the phone's device tile with a green check pop.
3. As `<PhoneSetup>` runs on the phone, the desktop card's mirror checklist ticks each step live.
4. A phone dot appears in the title bar. Approvals now forward to the phone.

### 10.8 STOP everything

1. Hold the STOP button (or Ctrl Shift .) for 600 ms. The ring fills, and the "This will:" line under the button shows exactly what stops.
2. `emergency.stop`. Every face goes to blocked "Paused". A red banner reads "Everything is stopped · Resume on your phone".
3. Resume needs the phone (`emergency.resume` with a fingerprint). On desktop the banner shows "Resume from your phone".

---

## 11. Accessibility

- **Contrast** (B+ tokens, WCAG 2.x). The table is generated from `app/design/tokens.json` by
  `bun tools/contrast-report.ts --write`, and a unit test fails if it drifts; the floors are
  enforced by `src/design/tokens.test.ts`.

<!-- contrast:start (generated by tools/contrast-report.ts --write) -->
| Text and controls | Dark | Light | Floor |
|---|---|---|---|
| `fg` on bg, s1, s2, s3, s4 | 12.35–15.34:1 | 12.67–16.45:1 | 7:1 |
| `mut` on bg, s1, s2, s3, s4 | 5.83–7.24:1 | 4.83–6.26:1 | 4.5:1 |
| `faint` on bg, s1, s2 (the only surfaces it may sit on) | 4.70–5.13:1 | 4.51–5.08:1 | 4.5:1 |
| Status text (`terraText`, `blueText`, `greenText`, `redText`, `amberText`) on bg–s4 | 6.89–10.52:1 | 4.53–7.59:1 | 4.5:1 |
| `inkFg` on `fg` (ink pill buttons) | 15.19:1 | 15.65:1 | 7:1 |
| `needsYouOnInk` on `fg` (hold ring on the ink pill) | 3.63:1 | 6.80:1 | 3:1 |
| `controlLine` on bg, s1, s2 (off toggle edge) | 3.23–3.52:1 | 3.25–3.66:1 | 3:1 |
| `focus` on bg, s1, s2 (focus ring) | 8.04–8.77:1 | 5.68–6.40:1 | 3:1 |
<!-- contrast:end -->

- **`faint`** passes only on bg/s1/s2 and is lint-banned on s3/s4. Light `faint` was darkened
  from the B+ prototype's #8a8174 to #756c5f to reach 4.5:1.
- **Bot colours** are never text in light mode, and faces get a 1 px `--line2` outline there.
- **State is never colour-only:** every face state has its label text; rings pair with glyphs.
- **Keyboard:**
  - Full tab order with a `focus` ring (`size.focus` wide, offset `size.focusGap`), for keyboard focus only (`:focus-visible`).
  - Roving focus in the faces row and lists.
  - Esc closes the top layer.
  - The approval sheet traps focus with Approve focused first.
- **Screen readers:**
  - The thread is `role="log"`, `aria-live="polite"`, announced per finished paragraph.
  - Approvals and questions are announced once as assertive.
  - Timers are announced only on state change.
  - Native notifications carry TalkBack labels.
- **Motion:** §7.5. Nothing flashes more than 3 times per second; the particle burst is a single event.
- **Targets and text:** 44 px / 48 dp; text scales to 200% and reflows.
- **Voice never approves.** Every voice action has a typed equivalent.
- **Language:** the §9 glossary; grade 8 or below in Simple mode; errors say what happened, why, and one fix.
- **Time limits:** every countdown offers "Get a new one".

---

## 12. Doc-conflict decisions

| Conflict | Decision | Why |
|---|---|---|
| Settings: 6 sections (Dec 13 plan) vs 17 rows (PARITY_CHECKLIST) | **Superseded by BRIEF §3 (S12): four tiles, You · Connected · Safety · About,** in the Cindro sheet. The rows fold in as panels (§6.12); per-bot rows belong on the bot's page | BRIEF wins; fewer places |
| Android nav: 4 tabs vs 5 destinations | **Superseded by BRIEF §3 (F09): three places, Home · Team · Inbox,** on both phone and desktop. Search is the ask bar; settings are the Cindro sheet from the face; STOP is always in the bar. No More tab, no Spine | BRIEF wins; fewer places, nothing hidden in a menu |
| Phone calls setup: "Settings → API keys" (PHONE_CALLS_PLAN.md:132) vs a chat card | **Calls card** with an embedded key paste box; the Settings row opens the same card | That doc line is a dead end |
| Home: a TodayStrip in chat (Direction 0) vs a Home page (plan) | **Home page** is primary; the TodayStrip is a collapsible line in the executive chat | The plan says the app opens on Home |
| Settings window: separate OS window vs in-window | **In-window sheet** | No second socket, a real shared element, less disorientation |
| Inbox segments: 6 vs fewer | **3 segments** + Captures filter | Scannability |
| Build in the composer's mode pill (§6.5) vs Core's one global `agent_mode` | **No Build in the pill.** Build is L04's PlanCard "Approve & build" plus the global plan/build setting (P06 Permissions, also sayable in chat) | Core has no per-chat Build; a pill that changed every chat would lie (S05) |
| Cut-in with a "Steering" pill (MOTION §4, C1) vs Queue and "Will send after this step" (§6.5) | **Queue until Core ships C1.** The message waits for the running turn, and says so on your message until Core starts the turn that reads it; then the Steering pill (L02 with C1) | Core holds a message sent mid-turn (S05) |
| Esc as stop-turn | **No.** Esc only closes layers; Ctrl . stops the turn | Accidental stops |
| The waiting words: BRIEF §4 "Waiting for your phone", DESIGN §5 Toggle3 "Waiting for your fingerprint", P03 "Waiting for your OK" | **"Waiting for your OK"** everywhere (Toggle3, P03, P04), set on 2026-12-14 by P04's review | BRIEF's rule is that a security change shows a wait, never a done. The OK can come from the phone's fingerprint or the desktop's recovery PIN, so naming one would be wrong half the time |
| Add a computer: "QR + code + 5:00 ring" (§10.6 step 2) | **Code, address and ring, no QR** | The other computer types the address and code into Connect; a laptop has no camera flow to scan with. The phone's card keeps the QR |
| The pair code's size: "26 px mono" (§10.7) | **`type.title` size (25) in mono** | The nearest step on the type scale; no one-off size |
| Done duration: 30 s (face-spec and Core) vs 6 s (`doneHold`) | **Both, for different things.** The **face** shows `happy` for as long as Core's `face_state` says so. That is 30 s after a verified task (face-spec `truthfulStates` "task verified in the last 30 s", Core `kHappyWindowMs` in `core/include/jarvis/BotFaceState.h`), unless a higher state wins. The app never overrides it (F03 `clientFaceState`). The **UI's Done moment** (the job card's "Done", the Undo toast) holds 6 s (`doneHold` and `undoHold` tokens), then becomes a receipt that persists. | The face must be truthful and match Core and the other surfaces. A 6 s face would need a Core change to the shared spec. The card is the app's own timing, and a long Done card reads as stale. |
| Skeleton delay (60 ms) | **150 ms show, 300 ms minimum** | Avoids flashes and flicker |
| `modes.*` (docs) vs `mode.*` (Core) | **`mode.*`** | Core is the truth |
| Desktop opens on a new chat on toggle (legacy) | Linux `--toggle` from hidden opens Dock with the **executive chat focused and an empty composer**; no new chat object is created per toggle | One chat per bot |
| Team page vs FEATURES' "no Team page" (P.bots-nav-pinning) | **Team is a page**, BRIEF §3's one place for bots: the pinned faces row and one row per bot. Pins also show on the Dock (N01/N02) and through Ctrl 1–5 (S10) | BRIEF wins; there is no Spine any more, so pins need a home (S03) |
| Helper lists on Team: always (DESIGN §6.4) vs hidden in Simple (FEATURES P.one-chat-per-bot) | **Hidden in Simple**, nested in Detailed; the helpers badge shows in both | Simple stays calm; the badge still says work is happening (S03) |
| Refused pin: toast plus shake (§7.3) vs a single 2 px nudge (MOTION §3.11) | **Nudge, and the message next to the control** (the faces row or that bot's row) in the error colour, with the reason and Try again | MOTION wins; the message sits where the eye is (S03) |
| Glass everywhere | Glass only on Summon, Now pill and Driving banner, behind a capability probe | WebKitGTK performance |
| Two Stops in a chat: the composer's (the turn) and the status line's (the chat's jobs, §5) | **One at a time (S07).** While a turn runs, the composer's Stop (`session.cancel`) is the only one; once the turn ends and the chat still has running jobs, the status line shows Stop (also `session.cancel`, which Core applies to the chat's jobs). A job's own Stop stays on its card (`jobs.cancel`) | One main action; both stop the same chat |
| Needs-you colour: terracotta (`semantic.needsYou`) vs amber for waiting pills | **Amber (S07)** for the Now pill, the `needs_input` chip and the job card's edge, as S06's approvals already are; terracotta stays the brand's | §3.2 allows amber for waiting pills; one colour for "waiting on you" across S06 and S07 |
| A failed job card: collapse into a receipt like Done (§10.5) vs stay open | **Failed and Didn't start stay open (S07)** with their next step (Try again, Open Connected); only Done and Stopped hold, then fold into a receipt | BRIEF: no dead ends |
| The job card's progress ring (§10.5, BRIEF live cards) | **An indeterminate hairline (S07)** under the status; no percentage | Core sends no step total (FEATURES Core gaps) |
| The job card's `layoutId`: `job:<id>` (§7.4 #4) vs the thread row | **`job:<row key>` (S07)**: the ghost has no job id yet, and one element must go from ghost to real. L02 (the card → task screen move) maps the job id to that key, so no two elements ever share one | One element, ghost to real |
