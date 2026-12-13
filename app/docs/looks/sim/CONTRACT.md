# Cindro simulation: the look contract

Every look (A Orbit, B Paper dark/light, B+ Paper, C Studio) is a set of pure render
functions that plug into one shared simulation. The simulation owns the data, the clock, every
action and every flow. A look only draws. This file is the whole interface. If a look needs
something that is not here, add it to the shared engine (and to this file), never inside the look.

```
sim/
  a.html  b-dark.html  b-light.html  b-plus.html  c.html  debug.html   entry pages
  CONTRACT.md                                                         this file
  shared/
    inventory.js      generated from inventory.json (screens, overlays, flows, features, nav)
    data.js           Sim.makeWorld(now): the sample world; Sim.errors (X3)
    engine.js         state, Sim.act/subscribe, clock and ticker, toasts, notifications,
                      overlays, proof, confirm, X5 secure changes, connection, face ladder, selectors
    engine-chat.js    chat, jobs, approvals, questions, co-worker, stage, voice, calls, STOP, lock, summon
    engine-world.js   settings, bots, home, inbox, routines, modes, memory, skills, accounts, tools,
                      devices, phone line, remote machines, permissions, security, vault, usage, tour,
                      window and phone actions, random events
    engine-setup.js   wake, setup chat, phone scanner and phone setup, Windows "Connect this PC"
    face.js           Sim.face / Sim.faceFor
    icons.js          Sim.icon
    demos.js          "Show me" for every feature, overlay demos, flow steps
    shell.js/.css     toolbar, menus, device frames, render loop, events, hash routing
    list-actions.mjs  prints the action table at the end of this file
  looks/
    _debug/look.js    the plain stand-in (also the fallback for anything a look has not drawn)
    a/ b/ c/          look.css + look.js (+ optional part files)
```

## 1. Entry pages and load order

Each entry page loads, in this order: `shared/shell.css`, `looks/<x>/look.css`, the shared
scripts (`inventory, data, engine, engine-chat, engine-world, engine-setup, face, icons, demos,
shell`), `looks/_debug/look.js`, `looks/<x>/look.js`, then one inline call:

| Page | Title | Boot config |
|---|---|---|
| a.html | Cindro look A: Orbit | `{ look: 'a' }` |
| b-dark.html | Cindro look B: Paper dark | `{ look: 'b', theme: 'dark', plus: false }` |
| b-light.html | Cindro look B: Paper light | `{ look: 'b', theme: 'light', plus: false }` |
| b-plus.html | Cindro look B+: Paper | `{ look: 'b', theme: 'auto', plus: true }` |
| c.html | Cindro look C: Studio | `{ look: 'c' }` |
| debug.html | Cindro simulation: plain stand-in | `{ look: '_debug' }` |

`Sim.boot(config)` builds the page, starts the clock, waits for the look's part files, applies
theme and motion, reads the hash and renders. The config is `ctx.config` (`look`, `theme`,
`plus`, `title`). If the look id is not registered the page shows the plain stand-in and says
so in the toolbar.

A look that is too big for one file lists extra files in `parts`; the shell loads them from
`looks/<dir>/` (dir defaults to the id) before the first render. Part files call
`Sim.extendLook(id, { screens, overlays, system, frame, css })`.

## 2. Registering a look

```js
Sim.registerLook({
  id: "b",                       // matches config.look
  name: "Paper",                 // shown in "Not drawn in Paper yet" notes
  fonts: ["https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap"],
  theme: "auto",                 // "dark" | "light" | "auto"; config.theme wins when set
  css: "",                       // optional extra CSS (look.css is the normal place)
  parts: ["screens-home.js"],    // optional, loaded from looks/<dir>/ before first render
  dir: "b",                      // optional, defaults to id
  screens:  { home(ctx) { return "..."; }, chat(ctx) { ... }, ... },
  overlays: { "approval-sheet"(ctx) { ... }, ... },
  frame: {                       // optional chrome around every screen
    windows(ctx, body) { return "<div>title bar + nav + " + body + "</div>"; },
    android(ctx, body) { return "<div>" + body + " + bottom nav</div>"; },
  },
  system: {                      // optional, replaces the shell's OS-level defaults
    lockScreen(ctx),             // Android lock screen
    headsUp(ctx),                // ctx.params = { mode: "heads-up", id, note } (note = the notification)
    osToast(ctx),                // ctx.params = { mode: "toast", id, note }; falls back to overlays["win-toast"]
  },
});
```

* Every function returns an HTML string (or `Sim.h` SafeHTML). Return the same markup for the
  same state: the shell re-renders on every change and on every 1 s tick.
* Screens not in `screens` fall back to the plain stand-in with a small "Not drawn in <name>
  yet" note. Overlays the same. A finished look draws all 56 screens and 28 overlays
  (`win-desktop`, `an-home-screen`, `win-toast`, `win-tray-menu` and `an-shade` have shell
  defaults; a look may still draw them).
* `frame[platform](ctx, body)` wraps the screen: title bar, nav, STOP, connection pill. Use
  `ctx.chromeless` to drop nav on wake, connect, setup-chat, phone-pair-scanner, phone-setup,
  core-unreachable, an-home-screen and win-desktop. Without a frame the shell draws a thin title bar on Windows and nothing on
  Android.
* Fonts: only `https://fonts.googleapis.com/...` URLs are accepted.
* Scope CSS to the device: `.simx-device[data-look="b"] .x { }`. Theme:
  `html[data-look-theme="dark"] .simx-device[data-look="b"] { }`. B+ adds
  `ctx.config.plus` (true) for its variations. Set these custom properties so the shell's shared
  pieces match the look:

  | Property | Used by |
  |---|---|
  | `--sim-bg`, `--sim-fg`, `--sim-muted`, `--sim-line`, `--sim-card`, `--sim-accent` | window, phone screen, generic stand-ins |
  | `--sim-banner-red-bg/-fg`, `--sim-banner-amber-bg/-fg`, `--sim-banner-ok-bg/-fg` | `ctx.banners()` |
  | `--sim-toast-bg`, `--sim-toast-fg` | `ctx.toasts()` |
  | `--sim-status-fg` | Android status bar text |
  | `--sim-face-outline` | outline on very light faces (Cindro) |

## 3. Rendering model

* The shell morphs the new HTML into the page (no full replace). Elements keep identity by
  `data-key` (or `id`), otherwise by position and tag. So: give repeated items a stable
  `data-key` (message id, job id, card id); do not put changing values into `data-key`.
* Inputs: the field you are typing in is never touched. Other inputs take the value from their
  `value` attribute only when that attribute changes. Checkboxes follow `checked`.
  `<details open>` keeps whatever the user did after the first render.
* Face animations keep running across renders because the SVG nodes survive.
* A scroll box with `data-autoscroll="<name>"` sticks to the bottom when it was at the bottom
  before the render (chats, setup log, transcripts).
* No `<script>`, no inline `on…=` handlers, no `style` that loads URLs, no remote images.
  Everything interactive uses the data attributes below.
* Never put user-typed text in markup unescaped: use `ctx.esc(x)` or the `ctx.h` template
  (`ctx.h\`<p>${text}</p>\`` escapes every value; `ctx.face`, `ctx.icon`, `ctx.act` etc. return
  SafeHTML and pass through).

## 4. ctx

| Field | Meaning |
|---|---|
| `platform` | `"windows"` or `"android"`; also `isWindows`, `isAndroid` |
| `state`, `data` | `Sim.state` (read only: change it only through actions) |
| `sel` | `Sim.sel` selectors (section 9) |
| `screen`, `params` | screen or overlay id being drawn, and its params |
| `info` | the inventory entry for this screen or overlay (`name, purpose, shows, actions, states, features`) |
| `config` | boot config (`look, theme, plus, title`) |
| `theme` | resolved `"dark"` or `"light"` |
| `look` | the registered look object |
| `nav` | nav items for this platform: `{ id, label, icon, active, badge }` (Windows: Home, Bots, Inbox, Search, Settings; Android: Home, Bots, Inbox, More) |
| `settingsSections`, `stageTabs`, `inboxSegments` | grouping from the inventory |
| `chromeless` | true on full-bleed screens (see 2) |
| `compact` | true on the phone and in Dock mode |
| `detailed` | Simple / Detailed level (X10) |
| `now` | simulated time (ms) |
| `face(color, body, state, size, opts)`, `faceFor(bot, size, opts)` | faces (section 10) |
| `icon(name, size, opts)` | stroke icons (`Sim.icon.names` lists all) |
| `esc`, `h`, `raw`, `fmt` | escaping and formatting (`fmt.time, clock, clock24, day, longDay, dur, ago, in, left, pct, plural, lowerFirst`) |
| `go(screen, params)` | attribute string: navigate |
| `act(name, arg)` | attribute string: run an action |
| `overlay(id, params)` | attribute string: open an overlay |
| `close(id?)` | attribute string: close that overlay (or the top one) |
| `hold(name, arg, label)` | attribute string: run after a 600 ms press (STOP) |
| `input(name, arg)` | attribute string: run on every input or change, payload `{ ...arg, value }` (`on` too for checkboxes) |
| `copy(text)` | attribute string: copy to the clipboard, then a "Copied" toast |
| `feature(...ids)` | attribute string: marks where a feature lives, so "Show me" can highlight it |
| `pending(key)` | X5 state for a secure setting (section 8) |
| `hidden(key)` | X8: true when a host-only row must not be drawn at all |
| `banners()` | the shared banner stack (section 7); call it where banners belong in your layout |
| `toasts()` | the in-app toast stack; call it if you want to place it, otherwise the shell adds it |
| `windowButtons()` | Dock / Minimize / Maximize / Close buttons wired to the window actions |
| `renderScreen(id, params)` | draws another screen's body (Dock mode reuses Home) |

## 5. Interaction attributes

| Markup | Effect |
|---|---|
| `<a href="#bots" data-go="bots">`, `data-params='{"bot":"forge"}'` | `nav.go`. If the id is an overlay it opens instead. Links never change the page URL themselves |
| `<button data-act="job.stop" data-arg='{"id":"j-build"}'>` | `Sim.act(name, arg)` |
| `<form data-act="chat.send" data-arg='{"bot":"cindro"}'>` | on submit: arg + every named field (`text`, `pin`, …; checkboxes as booleans) then text fields are cleared (add `data-keep` to keep one) |
| `<textarea data-enter>` | Enter submits its form, Shift+Enter is a new line |
| `data-input-act` (via `ctx.input`) | live input: text on `input`, checkbox/radio/select on `change` |
| `data-overlay="mode-chip"` + `data-params` | opens an overlay |
| `data-close` / `data-close="error-card"` | closes the top / that overlay |
| `data-backdrop` | a click on this element itself (not its children) closes the top overlay |
| `data-hold="stop.all"` + `data-hold-label` | press 600 ms (mouse, touch, Space or Enter); a short click shows "Keep holding to …"; `.sim-holding` is set while held |
| `data-copy="text"` | clipboard copy, inside try/catch, from the click |
| `data-feature="P.home-dashboard"` | "Show me" outlines it for a few seconds (`.simx-hl`) |
| `aria-disabled="true"` | the click is ignored |
| `role="button" tabindex="0"` on a non-button | Enter and Space click it |
| Escape | closes only the top overlay (never `lock-gate`, `driving-overlay`, `an-incoming-call`); with no overlay: stops a driving bot, or leaves a Stage view |
| Ctrl+K / Cmd+K | Search (`lens`) |
| Pasting an image in the device | `chat.pasteImage` |

Use real `<button>` and `<a>`. Every input has a `<label>`. On the phone every target is at
least 44 px.

## 6. Screens, overlays and the shell

Screen ids (56) come from the inventory; `Sim.inventory.screens` has name, group, platforms,
purpose, what it shows, actions, states and features for each. Windows only: `connect`,
`win-desktop`, `dock`. Android only: `phone-pair-scanner`, `phone-setup`, `an-more`, `an-sms`,
`an-home-screen`. Common params: `bot`, `tab`, `sub`, `job`, `id`, `q`, `filter`, `device`,
`helpers` (`Sim.screenParams(id)` gives the defaults).

How the shell places things:

* **Windows** (1440 × 900): wallpaper and desktop, the Cindro window (`state.win.mode`:
  `float` 1220 × 790, `maximized`, `docked` 440 px on the right; hidden when `win.state` is
  `minimized` or `hidden`, or on `win-desktop`), a desktop layer, OS toasts bottom-right, and a
  taskbar with Start, the Cindro button, the tray face (tooltip = top activity line) and the
  clock (opens the notification list).
* **Android** (390 × 844): status bar (tap = shade), the app, a system layer, heads-up
  notifications and a gesture bar (Back, Home). `phone.locked` shows the lock screen;
  `phone.appOpen === false` or `an-home-screen` shows the launcher with widgets.
* **X9**: while `conn.state === "unreachable"` every screen is replaced by `core-unreachable`
  (params `{ from }`), except `wake`, `connect`, `core-unreachable`, `win-desktop`,
  `an-home-screen`. Looks do nothing extra.
* Overlay layers: `an-*` go to the phone's system layer; `win-tray-menu`, `win-toast`,
  `summon-bar`, `popout-card`, `driving-overlay`, `consent-prompt` go to the Windows desktop
  layer; everything else is inside the app window or app area. Each overlay is wrapped in
  `<div class="sim-ov sim-ov-<id>" data-ov="<id>" role="dialog">` (the newest also gets
  `.sim-ov-top` and `aria-modal="true"`) covering its layer with `pointer-events: none`; your
  top element gets `pointer-events: auto`. Draw your own backdrop
  (`data-backdrop`) and position. The newest overlay's first field or button gets focus.
* Overlays of the other platform are never drawn.

Overlay inputs (what each reads):

| Overlay | Params / state |
|---|---|
| `connection-banner` | `params.kind` `"status"` or `"identity"`; `sel.connection()` |
| `error-card` | `params.code` → `Sim.errors[code]` `{ title, text, fix, act, arg }`; buttons `error.fix {code}`, `error.retry`, `error.dismiss` |
| `approval-sheet` | `params.id` → `sel.approval(id)` |
| `stop-everything` | `sel.stopPreview()`; hold → `stop.all` |
| `lock-gate` | `state.lock` |
| `driving-overlay` | `state.driving`, `state.computer.cursor`, `state.computer.path` |
| `consent-prompt` | `params.id` (`"a-screen"`) → approval |
| `win-tray-menu` | `sel.activity(...)`, `state.summon.shortcut` |
| `win-toast` | `params.mode` `"toast"` (also used for the OS toast, `params.note`) or `"center"` (list of `state.notifications`) |
| `summon-bar` | `state.summon` |
| `popout-card` | `params.id` → `sel.liveCard(id)` |
| `pair-sheet` | `state.pair` `{ kind: phone|computer|browser, code, expiresAt, state: waiting|paired|expired, mirror }` |
| `browser-signin` | `state.browserSignin` `{ service, state: waiting|connected|cancelled|timed-out, expiresAt }` |
| `slash-menu` | `params.bot`, `params.filter` → `Sim.slashItems(filter)` groups; pick → `chat.slashPick { bot, item }` |
| `hire-sheet` | `state.hire` `{ state, why, draft: { name, body, color, personality, role, brain } }` |
| `mode-chip` | `sel.mode()`, `state.modes` |
| `confirm-sheet` | `state.confirm` `{ title, thisWill[], confirm, danger, state: open|working|done|failed }`; `confirm.yes`, `confirm.no` |
| `coach-tour` | `state.tour.step` → `Sim.TOUR[step]` `{ screen, title, text, target? }` |
| `about-device` | `Sim.HOST_ONLY`, `ctx.platform`, `state.conn.client` |
| `file-offer` | `state.fileOffer` `{ bot, name, size, state: offered|too-big|opened|saved|shared }` |
| `call-screening` | `state.screening` `{ from, bot, state: screening|you-took-over|ended, transcript[] }` |
| `an-shade` | `state.notifications` grouped by `channel` |
| `an-lock-approval` | `params.id` → approval (redacted text while locked) |
| `an-fingerprint` | `state.proof` (section 8) |
| `an-unlock-desktop` | `state.lock` |
| `an-qs-tile` | `params.state`, `state.voiceSession` |
| `an-share-target` | `params.what`; `share.send { bot }` |
| `an-incoming-call` | `state.incoming` `{ bot, from, state }` |

## 7. Shared mechanisms

**Toasts.** `Sim.toast(text, { kind: info|ok|warn|error, action?: { label, act, arg }, ms })`
puts `{ id, text, kind, action }` in `state.ui.toasts` (max 3, gone after `ms`, default 3.8 s). `ctx.toasts()`
draws them (`.sim-toasts > .sim-toast.sim-toast-<kind>`); dismiss is `ui.dismissToast { id }`.

**OS notifications.** `Sim.notify({ key?, kind, channel, bot, title, text, actions[], approval?,
ongoing? })` adds to `state.notifications` (duplicates by `key` never show twice). On Windows,
loud kinds (approval, consent, reminder, call, urgent, unlock) or an unfocused window set
`state.ui.osToast = { id }`; on Android a locked phone, a closed app or the Needs you / Urgent
channels set `state.phone.headsUp = id`. `notification.open { id }` routes to the right place.
Channels: Needs you, Updates, Urgent, Briefs.

**Banners.** `ctx.banners()` returns the stack, in this order, each `.sim-banner.sim-banner-<tone>`:
* STOP on (red): "Everything is stopped · Resume on your phone" + Resume (`stop.resume`).
* Offline (red): "Offline · Reconnecting in 4 s · 2 messages waiting to send · Showing what you
  had 3 min ago" + Retry now (`conn.retry`). Backoff 4, 8, 16 s; after 3 failed tries the state
  becomes `unreachable` (X9). Show cached blocks with "From 3 min ago"
  (`fmt.ago(state.conn.lastOnline)`).
* Server key changed: Windows blocks (red, Pair again + Check), Android warns (amber, Check).
* No token (amber): Sign in again.
* Caught up (green): "Caught up · 3 new" for ~6 s after a reconnect.
If a frame never calls `ctx.banners()` the shell floats them over the top of the app.

**Caught up · N new (X6).** After a reconnect the current chat gets a message
`{ from: "system", kind: "marker", text: "Caught up · 3 new" }` right where the missed messages
start, and `sel.connection().caughtUp = { count, bot }` for ~6 s.

**Outbox (X4).** Messages sent while offline have `state: "waiting"` (draw "Waiting to send");
`sel.connection().outbox` counts them; on reconnect they go out in order (`sent`), exactly once.

**Errors (X3).** Never show raw error text. `Sim.errors` maps each code (forbidden, bad_request,
unknown_method, not_found, unavailable, no_session, stale, in_progress, proof_required, bad_proof,
bad_pin, locked_out, independent_authorization_required, channel_not_allowed, emergency_stop) to
one sentence and one fix. `error.show { code }` opens `error-card`.

**Proof** (`state.proof`): `{ reason, state, tries? }`. States: `prompt` (Android fingerprint
sheet), `recognised`, `failed`, `key-changed`, `waiting-phone` (Windows, auto-approves after
~2.6 s), `needs-pin`, `set-pin`, `wrong-pin`, `locked-out`. Actions: `proof.touch`,
`proof.fail`, `proof.keyChanged`, `proof.devicePin`, `proof.phoneApprove`, `proof.pin { pin }`,
`proof.cancel`. PIN "0000" is wrong; 3 wrong tries lock it for 30 minutes.

**Confirm with "This will".** `Sim.confirm({ title, thisWill, confirm, danger, then })` opens
`confirm-sheet`; every removal goes through it.

**Approvals.** `approval.open/scope/approve/usePin/pin/deny/withdraw`. States: `pending`,
`waiting-phone` (Windows: "Waiting for your phone"), `pin-entry`, `approved` (with `receipt`),
`denied`, `withdrawn` ("Forge withdrew this"), `answered-elsewhere`, `expired`, `error`. A second
approve says "Already done". Voice never approves.

## 8. X5 secure settings and X8 host-only rows

**X5.** Raising a permission (Permissions mode, a bot's mode or stage, account grants, lending,
sharing, tool toggles, add-ons) calls `Sim.secureChange(key, value, label)`. Draw the toggle in
three states from `ctx.pending(key)`:

| `pending(key)` | Draw |
|---|---|
| `null` | the real current value |
| `{ state: "waiting", value }` | "Waiting for your fingerprint…" in place (Windows lands when the phone approves, ~2.8 s) |
| `{ state: "needs-pin" }` | "Set a recovery PIN" in place (no phone paired, no PIN) |
| `{ state: "pin" }` | a PIN field in place → `secure.pin { key, pin }` |

On Android the fingerprint sheet opens first. Keys: `policy`, `botmode:<bot>`, `stage:<bot>`,
`grant:<account>:<bot>:<part>:<field>`, `lend:<key>`, `dlend:<device>:<key>`, `sharing:<device>`,
`tool:<id>`, `addon:<id>`. `secure.cancel { key }` drops it.

**X8.** Some rows exist only on the PC that runs Core: `Sim.HOST_ONLY` = hooks, updates-apply,
unlock-approvals, remote-machines, proxmox, webhook-token, file-push, extension-pair,
stop-resume-desktop. When `ctx.hidden(key)` is true (phone, or a client PC) do not draw the row
at all (never grey it out). `about-device` explains why.

**X10.** `settings.level` is `simple` or `detailed` (`ui.level`). Simple only ever says chat,
task, Needs your OK, Tool connection, Off switch, Restore point, Recovery PIN. Detailed adds
tool rows, step details, commands, fps, stats.

## 9. Selectors (`ctx.sel`)

`bot(id)`, `bots({all})`, `archived()`, `pinned()`, `face(id)`, `faceLabel(state)`, `job(id)`,
`approval(id)`, `question(id)`, `chat(bot)`, `jobSeconds(job)`, `currentStep(job)`,
`stepSeconds(job)`, `jobsFor(bot)`, `liveJobs()`, `queue()`, `handled()`, `needsYou(bot?)` →
`[{ kind: approval|prompt|question|conflict, id, bot, title, at, ref }]`, `needsCount()`,
`inboxCounts()` → `{ needs, updates, messages }`, `activity(bot)` → `{ text, tone:
amber|live|ok|red|muted, face, ref }` (one ladder, first match wins: Archived > Offline > Paused ·
STOP is on > Needs your OK > Asked you > Paused / Off switch > On a call > Listening > Replying >
current step (or "Still working" after 30 s of silence) > Laptop offline > Starting > Thinking >
Done > Using a tool > Ready), `comingUp(n)`, `mode()` → `{ name, text, until, next, reason,
override }`, `connection()` → `{ state, text, pill, retryIn, failures, outbox, caughtUp,
identity: null|soft|block, noToken, details }`, `devicesDots()`, `pending(key)`, `hidden(key)`,
`isCompact()`, `level()`, `detailed()`, `stopPreview()`, `toasts()`, `notifications()`,
`unreadNotifications()`, `botApp(bot)`, `liveCard(id)`, `homeCards()`, `greeting()`,
`search(q)` → `{ query, groups: [{ name, items: [{ title, go?, params?, act?, arg?, bot? }] }],
sources }`, `errors()`, `phoneTime()`. Also `Sim.slashItems(filter)`, `Sim.currentBot(state)`,
`Sim.setupCard(id)`.

## 10. Faces and icons

`Sim.face(color, body, stateOrExpr, size, { ink, shadow, label, trick, personality, cls, still })`
returns an SVG `svg.sim-face[data-state][data-expr][data-body] > g.f-root > g.f-react > g.f-loop >
g.f-body` with decor (`.f-orbit`, `.f-dots`, `.f-waves`, `.f-zz`, `.f-badge`). `Sim.faceFor(bot,
size)` uses the bot's colour, body, personality and its truthful state. States (the ladder,
first match wins): offline > alert > approval > blocked > sleeping > listening > talking >
using_tool > working > thinking > happy > surprised > idle. Labels: `Sim.faceLabels`. Faces
never show a state that is not true. Motion stops under `html[data-reduced-motion="on"]`.

`Sim.icon(name, size, { stroke, label, cls })`: 24 px stroke icons in `currentColor`, about 170
names (`Sim.icon.names`). Never emoji.

## 11. The setup chat

`state.setup`: `{ active, done, branch: fresh|found, name, dots[5] (0..2 for Brain, Accounts,
Devices, Phone, Bots), dotNames, later: [{ name, dot }], log: [], activity, wait, pending,
tries: [{ label, text }], phase }`.

Log items: `{ id, kind: "bot"|"me"|"note"|"card", text, typing, safe, card }`. Draw bot text
as Cindro's bubbles (`typing` = dots), `me` as yours, `note` small and centred (`safe` = a
lock-style note about secrets).

Cards: `{ id, type, status: open|done|later, dot, title, text, rows: [{ label, value, state }],
buttons: [{ v, label, kind: primary|secondary|later|chip|fingerprint, disabled }], proof, error,
… }`. Types: `name` (field `name`), `detect` (rows tick in), `use-found`, `proof`, `brain`
(tiles in `buttons`), `device-code` (`code`, `expiresAt`, `total` 900 s), `claude-signin`,
`local-model`, `vault` (one masked field `secret`, `hint` "Goes straight to Cindro's vault. I
never see it.", `providers`, `saved: { label, tail }`, `caught`), `uses` (`chips` with `on`),
`github`, `laptop`, `google` (`toggles`), `test-call`, `perms` (`toggles`, `demo` while
showing), `voice` (`voices`, `chatty`, `playing`), `phone` (`qr`, `code`, `expiresAt`,
`mirror`), `fingerprint`, `move`, `bots` (`bots` with `on`), `born`, `first-task`, `task`,
`summary` (`laterItems`), `tray` (Finish setup).

Actions: `setup.pick { card, v, name?, secret?, provider?, fields? }` (secrets become
`fields.secretTail` only), `setup.toggle { card, key, demo? }`, `setup.send { text }` (paste
guard, "skip all that, let's just talk", the Codex vs Claude question), `setup.input { value }`,
`setup.dot { i }`, `setup.tray`, `setup.reopen { name }`, `setup.start { branch }`,
`setup.end { tour? | screen, params }`. Only `open` cards take clicks. A pasted key anywhere
becomes a vault card and never reaches state or the model; only the last 3 characters are kept.

## 12. State reference

`Sim.state` (all times are simulated ms; the day starts Mon 14 Dec 2026, 10:42):

| Key | Shape |
|---|---|
| `user` | `{ name, timeZone }` |
| `core` | `{ name, host, version, appVersion, brain, toolCount }` |
| `bots[]` | `{ id, name, executive, color, body, personality, role, pinned, stage, voice, brain: { chat, work, phone }, folder, mode, base, paused?, archived?, rt: { thinking, streaming, tool, alert, happyUntil, surprisedUntil, trick } }` (cindro, forge, atlas, echo, pilot, scout, ledger) |
| `jobs[]` | `{ id, bot, title, kind, agent, repo, device, state: starting|running|needs-ok|needs-input|on-call|queued|held|paused|stopping|stopped|done|failed|laptop-offline, startedAt, endedAt, progress, priority, steps: [{ text, state: done|current|next, took }], tail[], log[], helpers[], prompt, diff, checklist }` |
| `approvals[]` | section 7; plus `why, rule, risk, ifApprove, thisWill[], command, preview, safer[], scopes[], scope, createdAt, expiresAt, receipt` |
| `questions[]` | `{ id, bot, job, text, options[], why, blocking, state: pending|answered|answered-elsewhere, answer }` |
| `chats{bot}` | `{ bot, mode: chat|plan|build|coworker, model, modelNote, folder, earlier, draft, attachments[], dictating, messages: [{ id, from: me|bot|system, at, text, state: waiting|sent|…, kind?: thinking|tool|card|note|marker, chips?, card?, attachments?, streaming? }] }` |
| `plan` | `{ bot, state, note, todo[], proposal }` |
| `call`, `callHistory[]`, `incoming`, `screening` | live call `{ bot, with, state: ringing|live|ended|failed, startedAt, muted, takenOver, transcript[] }` |
| `inbox` | `{ seenUpdatesAt, updates[], threads[], captures[], conflicts[] }` |
| `sms` | `{ permission, botMaySend, threads[] }` |
| `routines[]` | `{ id, name, when, bot, kind, on, nextAt, lastRun }` |
| `modes` | `{ active, until, next, reason, override, waited, phoneSignals, list[] }` |
| `memories[]`, `memoryStats`, `skills[]`, `commands[]`, `notes[]`, `files{bot}`, `actionHistory[]` | bot knowledge |
| `accounts[]`, `tools[]`, `addons[]` | connections (grants per bot: read/write on|off|asks) |
| `devices[]`, `thisDevice`, `folders[]`, `remote` | WORK-PC, thinkpad, Pixel 8, build-box; lending; sharing; Proxmox |
| `phoneLine`, `voice`, `vault`, `signIns[]`, `usage`, `security`, `permissions`, `safety` | settings data (`permissions.mode`: Read-only, Ask, Auto-review, Run everything; `permissions.pending` is X5) |
| `settings` | `{ theme: system|dark|light, level: simple|detailed, reducedMotion: system|on|off, wake, startWithWindows, notifications, homeSummary, sounds, language, bots, chief, updates }` |
| `liveCards[]`, `apps[]`, `browser`, `computer`, `coworker`, `replay`, `customPage`, `warRoom` | Stage and Home data |
| `notifications[]` | OS notifications (section 7) |
| `clock` | `{ now, start, ticks }` |
| `meta` | `{ platform, simulation: true }` |
| `conn` | `{ state: online|connecting|reconnecting|unreachable, retryAt, failures, latency, identityChanged, noToken, caughtUp, lastOnline, client: null|{ server, ms } }` |
| `ui` | `{ screen, params, history[], overlays: [{ id, params }], toasts[], osToast, view{} (free per-screen UI state via ui.tab/ui.toggle), highlight, popouts[] }` |
| `win` | `{ state: shown|minimized|hidden, mode: float|maximized|docked, focused }` |
| `phone` | `{ locked, appOpen, unpaired, previewsWiped, headsUp, battery }` |
| `stop` | `{ active, at, resuming, paused[] }` |
| `lock` | `{ desktop, state: locked|waiting-for-phone|wrong-pin|unlocked|denied|expired, tries, expiresAt, lockedUntil }` |
| `proof`, `confirm`, `pair`, `browserSignin`, `fileOffer`, `studio`, `hire`, `tour` | open flows, null when closed |
| `driving` | `{ active, bot, demo, until, step }` |
| `voiceSession` | `{ state: idle|listening|thinking|speaking|no-mic, bot, handsFree, captions[], level, reply, queue[], reading }` |
| `summon` | `{ state: closed|open|listening|sent, text, bot, shortcut }` |
| `wake` | `{ state: playing|done|error, step, steps[], error: null|no-token|server-unreachable, next }` |
| `setup` | section 11 |
| `scanner` | `{ state: camera-permission|camera-denied|scanning|typing|pairing|paired|wrong-network|expired-code, host, code, error }` |
| `phoneSetup` | `{ step, steps: [{ key, title, text, state: todo|done|later, button }], error, notEnrolled, done }` |
| `connect` | `{ state: choose-mode|switching-mode|searching|found|tailscale-missing|enter-code|wrong-code|pairing|lend|paired|identity-changed, mode, server, error, lend{} }` |
| `sim` | toolbar switches: `{ offline, unreachable, noMic, appClosed, laptopNotReady, tailscaleMissing, … }` |

## 13. Rules

1. The new UI is a whole new design. Never open, read or imitate the old UI code
   (`desktop/qml`, `desktop/src`, `windows/`, `web/src`, Android `ui/`, `iphone_app/`).
2. Everything lives under `app/docs/looks/sim`. Only relative paths to its own files.
3. Claude.ai artifact rules: no CDNs or frameworks, no remote images, no fetch to other hosts;
   fonts and stylesheets only from fonts.googleapis.com / fonts.gstatic.com; `alert`,
   `confirm`, `prompt`, `window.open` and downloads do not work, so draw in-page dialogs;
   clipboard only from a click, in try/catch; localStorage only in try/catch and only for
   conveniences (the shell keeps the platform).
4. Hash routes are a plain `#screen-id` (letters, digits, hyphens). Never `#/path` or `#a=b`,
   never `#settings`, `#sidebar`, `#customize`, `#upgrade`, `#downloads`, `#comment-*`.
5. Works at about 700 px and 400 px wide with no sideways scroll; the device is scaled with a
   CSS transform.
6. Plain, short, friendly words (DESIGN §9): no ids, JSON or jargon in normal views. Detailed
   may show a command in a code block.
7. Icons are inline stroke SVG, never emoji. Text contrast at least 4.5:1 in both themes.
   Respect reduced motion (`html[data-reduced-motion="on"]` and the media query).
8. Real `<button>` and `<a>`; inputs have labels; 44 px targets on the phone.
9. The data is simulated and believable; the toolbar says so once. Do not say it again inside
   the device.
10. Never insert user-typed text as HTML. Escape everything.
11. A look never changes `Sim.state` directly and never calls `setTimeout` for product
    behaviour: time, randomness and flows belong to the engine.

## 14. Minimal example look

```js
// looks/x/look.js
(function () {
  const nav = (ctx) => '<nav class="x-nav" aria-label="Main">' + ctx.nav.map((n) =>
    '<a href="#' + n.id + '" ' + ctx.go(n.id) + (n.active ? ' aria-current="page"' : "") + ">" +
    ctx.icon(n.icon, 20) + "<span>" + ctx.esc(n.label) + "</span>" +
    (n.badge ? '<span class="x-badge">' + n.badge + "</span>" : "") + "</a>").join("") + "</nav>";

  Sim.registerLook({
    id: "x", name: "Example", theme: "auto",
    fonts: ["https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap"],
    frame: {
      windows: (ctx, body) => '<div class="x-win"><header class="x-title">' +
        ctx.face("#f4f4f5", "blob", ctx.sel.face("cindro"), 22) +
        '<button type="button" ' + ctx.overlay("connection-banner", { kind: "status" }) + ">" + ctx.esc(ctx.sel.connection().text) + "</button>" +
        '<button type="button" class="x-stop" ' + ctx.hold("stop.all", null, "stop everything") + ">STOP</button>" +
        ctx.windowButtons() + "</header>" + ctx.banners() +
        '<div class="x-cols">' + (ctx.chromeless ? "" : nav(ctx)) + '<main class="x-main">' + body + "</main></div></div>",
      android: (ctx, body) => '<div class="x-phone">' + ctx.banners() + '<main class="x-main">' + body + "</main>" + (ctx.chromeless ? "" : nav(ctx)) + "</div>",
    },
    screens: {
      home: (ctx) => ctx.h`<h1>${ctx.sel.greeting()}</h1>
        <p>${ctx.sel.needsCount()} things need you</p>
        <ul>${ctx.raw(ctx.sel.bots().map((b) => ctx.h`<li data-key="${b.id}">
          <a href="#bot-panel" ${ctx.go("bot-panel", { bot: b.id })}>${ctx.faceFor(b, 36)} ${b.name}</a>
          <span>${ctx.sel.activity(b.id).text}</span></li>`).join(""))}</ul>`,
      chat: (ctx) => {
        const bot = ctx.params.bot || "cindro", c = ctx.sel.chat(bot);
        return '<div class="x-thread" data-autoscroll="t-' + bot + '">' + c.messages.map((m) =>
          '<p data-key="' + m.id + '" class="' + (m.from === "me" ? "me" : "") + '">' + ctx.esc(m.text || "") + "</p>").join("") + "</div>" +
          '<form ' + ctx.act("chat.send", { bot }) + '><label for="x-in">Message</label>' +
          '<textarea id="x-in" name="text" data-enter ' + ctx.input("chat.input", { bot }) + ">" + ctx.esc(c.draft || "") + "</textarea>" +
          '<button type="submit">Send</button></form>';
      },
    },
    overlays: {
      "error-card": (ctx) => { const e = Sim.errors[ctx.params.code]; return '<div class="x-scrim" data-backdrop><div class="x-sheet"><h2>' +
        ctx.esc(e.title) + "</h2><p>" + ctx.esc(e.text) + '</p><button type="button" ' + ctx.act("error.fix", { code: ctx.params.code }) + ">" +
        ctx.esc(e.fix) + '</button> <button type="button" ' + ctx.close() + ">Close</button></div></div>"; },
    },
  });
})();
```

```css
/* looks/x/look.css */
.simx-device[data-look="x"] { --sim-bg: #fff; --sim-fg: #18181b; --sim-muted: #52525b; --sim-line: #e4e4e7; --sim-card: #f4f4f5; --sim-accent: #4f46e5; }
html[data-look-theme="dark"] .simx-device[data-look="x"] { --sim-bg: #111113; --sim-fg: #f4f4f5; --sim-muted: #a1a1aa; --sim-line: #27272a; --sim-card: #1c1c1f; --sim-accent: #a5b4fc; }
.simx-device[data-look="x"] .x-scrim { position: absolute; inset: 0; background: rgb(0 0 0 / .4); display: grid; place-items: center; }
```

## 15. Testing a look

Open the page, then in the console (or Playwright): `Sim.goScreen(id)` for every
`Sim.inventory.screens` id, `Sim.showOverlay(id)` for every overlay, `Sim.showMe(featureId)` for
every feature, `Sim.act("sim.speed", { x: 20 })` then `Sim.act("setup.start", { branch: "fresh" })`
and pick each `state.setup.pending` card. A drawing error shows "Couldn't draw …" in the device
and logs to the console. `Sim.actions()` lists every action; `Sim.debugTry` has working example
payloads for every screen and overlay.

## 16. Action reference

Generated by `node shared/list-actions.mjs` (fields are the `p.x` each handler reads; a toggle
without `on` flips). All actions are also reachable from the plain stand-in's "Try it" buttons.

479 actions

**account**

| Action | Payload fields | File |
|---|---|---|
| `account.connect` | `{ id, service, from }` | engine-world.js |
| `account.grant` | `{ id, bot, part, value, field, ok }` | engine-world.js |
| `account.mailWatch` | `{ on }` | engine-world.js |
| `account.remove` | `{ id }` | engine-world.js |
| `account.removeNow` | `{ id }` | engine-world.js |
| `account.saveDrafts` | `{ on }` | engine-world.js |

**action**

| Action | Payload fields | File |
|---|---|---|
| `action.cancel` | `{ id }` | engine-world.js |

**addon**

| Action | Payload fields | File |
|---|---|---|
| `addon.install` | `{ id }` | engine-world.js |
| `addon.remove` | `{ id }` | engine-world.js |

**app**

| Action | Payload fields | File |
|---|---|---|
| `app.askChange` | `{ bot, text }` | engine-chat.js |
| `app.close` | none | engine-world.js |
| `app.error` | `{ bot }` | engine-chat.js |
| `app.open` | `{ screen, params }` | engine-world.js |
| `app.reload` | `{ bot }` | engine-chat.js |

**approval**

| Action | Payload fields | File |
|---|---|---|
| `approval.answeredElsewhere` | `{ id }` | engine-chat.js |
| `approval.applyError` | `{ id }` | engine-chat.js |
| `approval.approve` | `{ id, scope }` | engine-chat.js |
| `approval.deny` | `{ id, note }` | engine-chat.js |
| `approval.new` | none | engine-chat.js |
| `approval.open` | `{ id }` | engine-chat.js |
| `approval.pin` | `{ id, pin }` | engine-chat.js |
| `approval.raise` | `{ bot, action, why, rule, risk, ifApprove, thisWill, command, scopes, securityClass, chat, instant }` | engine-chat.js |
| `approval.resolve` | `{ id, by }` | engine-chat.js |
| `approval.scope` | `{ id, scope }` | engine-chat.js |
| `approval.usePin` | `{ id }` | engine-chat.js |
| `approval.withdraw` | `{ id }` | engine-chat.js |

**bot**

| Action | Payload fields | File |
|---|---|---|
| `bot.archive` | `{ bot }` | engine-world.js |
| `bot.archiveNow` | `{ bot }` | engine-world.js |
| `bot.brain` | `{ bot, slot, value }` | engine-world.js |
| `bot.brainDefault` | `{ bot }` | engine-world.js |
| `bot.brainEffort` | `{ bot, value }` | engine-world.js |
| `bot.brainFallback` | `{ bot, value }` | engine-world.js |
| `bot.brainTest` | `{ bot }` | engine-world.js |
| `bot.link` | `{ a, b }` | engine-world.js |
| `bot.pin` | `{ bot, on }` | engine-world.js |
| `bot.release` | `{ id }` | engine-world.js |
| `bot.restore` | `{ bot }` | engine-world.js |
| `bot.stage` | `{ bot, dir }` | engine-world.js |
| `bot.trick` | `{ bot, trick }` | engine-world.js |

**brief**

| Action | Payload fields | File |
|---|---|---|
| `brief.play` | none | engine-world.js |
| `brief.runNow` | none | engine-world.js |

**browser**

| Action | Payload fields | File |
|---|---|---|
| `browser.approve` | none | engine-world.js |
| `browser.back` | none | engine-chat.js |
| `browser.cancel` | none | engine-world.js |
| `browser.click` | `{ link }` | engine-chat.js |
| `browser.closeTab` | `{ i }` | engine-chat.js |
| `browser.forward` | none | engine-chat.js |
| `browser.go` | `{ url }` | engine-chat.js |
| `browser.newTab` | none | engine-chat.js |
| `browser.reload` | none | engine-chat.js |
| `browser.retry` | none | engine-world.js |
| `browser.screenshot` | none | engine-chat.js |
| `browser.tab` | `{ i }` | engine-chat.js |

**call**

| Action | Payload fields | File |
|---|---|---|
| `call.accept` | none | engine-chat.js |
| `call.bot` | `{ bot }` | engine-chat.js |
| `call.callMe` | `{ bot }` | engine-chat.js |
| `call.decline` | none | engine-chat.js |
| `call.dial` | `{ bot, with, number, dir }` | engine-chat.js |
| `call.end` | none | engine-chat.js |
| `call.fail` | none | engine-chat.js |
| `call.incoming` | `{ bot, from }` | engine-chat.js |
| `call.mute` | none | engine-chat.js |
| `call.noLine` | `{ on }` | engine-chat.js |
| `call.replyText` | `{ text }` | engine-chat.js |
| `call.retry` | none | engine-chat.js |
| `call.screen` | none | engine-chat.js |
| `call.start` | `{ bot, to, why, number }` | engine-chat.js |
| `call.takeOver` | none | engine-chat.js |

**canvas**

| Action | Payload fields | File |
|---|---|---|
| `canvas.clear` | none | engine-world.js |
| `canvas.clearNow` | none | engine-world.js |
| `canvas.token` | `{ token }` | engine-world.js |

**capture**

| Action | Payload fields | File |
|---|---|---|
| `capture.delete` | `{ id }` | engine-world.js |
| `capture.drop` | `{ name }` | engine-world.js |
| `capture.reroute` | `{ id, bot }` | engine-world.js |

**chat**

| Action | Payload fields | File |
|---|---|---|
| `chat.attach` | `{ bot, kind, name }` | engine-chat.js |
| `chat.chip` | `{ bot, msg, text }` | engine-chat.js |
| `chat.copy` | none | engine-chat.js |
| `chat.dictate` | `{ bot }` | engine-chat.js |
| `chat.folder` | `{ bot, folder }` | engine-chat.js |
| `chat.input` | `{ bot, value }` | engine-chat.js |
| `chat.intentOpen` | `{ bot }` | engine-chat.js |
| `chat.loadEarlier` | `{ bot }` | engine-chat.js |
| `chat.mode` | `{ bot, mode }` | engine-chat.js |
| `chat.model` | `{ bot, model }` | engine-chat.js |
| `chat.openCard` | `{ card, bot }` | engine-chat.js |
| `chat.pasteImage` | `{ bot }` | engine-chat.js |
| `chat.popout` | `{ card }` | engine-chat.js |
| `chat.readAloud` | `{ bot, id }` | engine-chat.js |
| `chat.removeAttachment` | `{ bot, id }` | engine-chat.js |
| `chat.send` | `{ bot, text }` | engine-chat.js |
| `chat.slashPick` | `{ bot, item }` | engine-chat.js |
| `chat.startAs` | `{ bot, agent }` | engine-chat.js |
| `chat.stop` | `{ bot, tasks }` | engine-chat.js |
| `chat.stopReading` | none | engine-chat.js |
| `chat.vaultSave` | `{ bot, card, v }` | engine-chat.js |

**chrome**

| Action | Payload fields | File |
|---|---|---|
| `chrome.open` | none | engine-world.js |
| `chrome.stale` | none | engine-world.js |

**command**

| Action | Payload fields | File |
|---|---|---|
| `command.create` | `{ name, about }` | engine-world.js |

**confirm**

| Action | Payload fields | File |
|---|---|---|
| `confirm.no` | none | engine.js |
| `confirm.open` | none | engine.js |
| `confirm.yes` | none | engine.js |

**conflict**

| Action | Payload fields | File |
|---|---|---|
| `conflict.resolve` | `{ id, choice }` | engine-chat.js |

**conn**

| Action | Payload fields | File |
|---|---|---|
| `conn.checkKey` | none | engine.js |
| `conn.findServer` | none | engine.js |
| `conn.identity` | `{ on }` | engine.js |
| `conn.noToken` | `{ on }` | engine.js |
| `conn.offline` | `{ on }` | engine.js |
| `conn.openTailscale` | none | engine.js |
| `conn.pairAgain` | none | engine.js |
| `conn.retry` | none | engine.js |
| `conn.status` | none | engine.js |
| `conn.unreachable` | `{ on }` | engine.js |

**connect**

| Action | Payload fields | File |
|---|---|---|
| `connect.address` | `{ address }` | engine-setup.js |
| `connect.code` | `{ code }` | engine-setup.js |
| `connect.find` | none | engine-setup.js |
| `connect.finish` | none | engine-setup.js |
| `connect.forget` | none | engine-setup.js |
| `connect.forgetNow` | none | engine-setup.js |
| `connect.identity` | none | engine-setup.js |
| `connect.lend` | `{ key, value }` | engine-setup.js |
| `connect.mode` | `{ mode }` | engine-setup.js |
| `connect.openTailscale` | none | engine-setup.js |
| `connect.pairAgain` | none | engine-setup.js |
| `connect.pick` | `{ server }` | engine-setup.js |
| `connect.tailscaleMissing` | `{ on }` | engine-setup.js |

**consent**

| Action | Payload fields | File |
|---|---|---|
| `consent.allow` | `{ remember }` | engine-chat.js |
| `consent.deny` | none | engine-chat.js |

**coworker**

| Action | Payload fields | File |
|---|---|---|
| `coworker.askRealScreen` | none | engine-chat.js |
| `coworker.noFrames` | none | engine-chat.js |
| `coworker.start` | `{ bot, brain }` | engine-chat.js |
| `coworker.startNow` | `{ bot }` | engine-chat.js |
| `coworker.stop` | none | engine-chat.js |
| `coworker.unpause` | `{ bot }` | engine-chat.js |

**custom**

| Action | Payload fields | File |
|---|---|---|
| `custom.change` | none | engine-world.js |
| `custom.empty` | none | engine-world.js |
| `custom.refresh` | none | engine-world.js |
| `custom.run` | `{ id }` | engine-world.js |

**demo**

| Action | Payload fields | File |
|---|---|---|
| `demo.notify` | `{ kind, channel, bot, title, text }` | demos.js |

**device**

| Action | Payload fields | File |
|---|---|---|
| `device.addFolder` | `{ device, path }` | engine-world.js |
| `device.install` | `{ device, agent }` | engine-world.js |
| `device.laptopOffline` | `{ on }` | engine-chat.js |
| `device.lend` | `{ device, value, key }` | engine-world.js |
| `device.phoneOffline` | `{ on }` | engine-world.js |
| `device.remove` | `{ id }` | engine-world.js |
| `device.removeNow` | `{ id }` | engine-world.js |
| `device.sharing` | `{ device, on }` | engine-world.js |
| `device.signin` | `{ device, agent }` | engine-world.js |
| `device.unpairPhone` | none | engine-world.js |

**diag**

| Action | Payload fields | File |
|---|---|---|
| `diag.copy` | none | engine-world.js |
| `diag.screenshot` | none | engine-world.js |

**driving**

| Action | Payload fields | File |
|---|---|---|
| `driving.demo` | none | engine-chat.js |
| `driving.stop` | none | engine-chat.js |

**error**

| Action | Payload fields | File |
|---|---|---|
| `error.dismiss` | none | engine-world.js |
| `error.fix` | `{ code }` | engine-world.js |
| `error.retry` | none | engine-world.js |
| `error.show` | `{ code }` | engine-world.js |

**file**

| Action | Payload fields | File |
|---|---|---|
| `file.delete` | `{ bot, name }` | engine-world.js |
| `file.download` | `{ name }` | engine-world.js |
| `file.offer` | `{ bot, name, size, tooBig }` | engine-world.js |
| `file.offerAction` | `{ v }` | engine-world.js |
| `file.rename` | `{ bot, name, to }` | engine-world.js |
| `file.upload` | `{ bot, name }` | engine-world.js |

**folder**

| Action | Payload fields | File |
|---|---|---|
| `folder.choose` | `{ bot, path }` | engine-world.js |
| `folder.offline` | none | engine-world.js |
| `folder.stop` | `{ bot }` | engine-world.js |
| `folder.sync` | `{ bot }` | engine-world.js |

**github**

| Action | Payload fields | File |
|---|---|---|
| `github.app` | none | engine-world.js |
| `github.pickFile` | `{ name }` | engine-world.js |

**hire**

| Action | Payload fields | File |
|---|---|---|
| `hire.back` | none | engine-world.js |
| `hire.born` | none | engine-world.js |
| `hire.confirm` | none | engine-world.js |
| `hire.dismiss` | none | engine-world.js |
| `hire.edit` | `{ field, value }` | engine-world.js |
| `hire.open` | `{ id }` | engine-world.js |

**home**

| Action | Payload fields | File |
|---|---|---|
| `home.reorder` | none | engine-world.js |

**job**

| Action | Payload fields | File |
|---|---|---|
| `job.add` | `{ bot, title }` | engine-chat.js |
| `job.allow` | `{ id }` | engine-chat.js |
| `job.codingMode` | `{ id, mode }` | engine-chat.js |
| `job.commit` | `{ id }` | engine-chat.js |
| `job.deny` | `{ id }` | engine-chat.js |
| `job.fix` | `{ id, key }` | engine-chat.js |
| `job.hold` | `{ id }` | engine-chat.js |
| `job.open` | `{ id }` | engine-chat.js |
| `job.openPR` | `{ id }` | engine-chat.js |
| `job.priority` | `{ id, dir }` | engine-chat.js |
| `job.reassign` | `{ id, bot }` | engine-chat.js |
| `job.resume` | `{ id }` | engine-chat.js |
| `job.retry` | `{ id }` | engine-chat.js |
| `job.run` | `{ id }` | engine-chat.js |
| `job.start` | `{ bot, title, kind, rate }` | engine-chat.js |
| `job.steer` | `{ id, text }` | engine-chat.js |
| `job.stop` | `{ id }` | engine-chat.js |

**lend**

| Action | Payload fields | File |
|---|---|---|
| `lend.set` | `{ key, value }` | engine-world.js |

**liveCard**

| Action | Payload fields | File |
|---|---|---|
| `liveCard.closePopout` | `{ id }` | engine-world.js |
| `liveCard.move` | `{ id, dir }` | engine-world.js |
| `liveCard.popout` | `{ id }` | engine-world.js |
| `liveCard.remove` | `{ id }` | engine-world.js |
| `liveCard.save` | `{ id }` | engine-world.js |
| `liveCard.stale` | `{ id }` | engine-world.js |

**lock**

| Action | Payload fields | File |
|---|---|---|
| `lock.desktop` | `{ on }` | engine-chat.js |
| `lock.newRequest` | none | engine-chat.js |
| `lock.password` | `{ password }` | engine-chat.js |
| `lock.pin` | `{ pin }` | engine-chat.js |
| `lock.withPhone` | none | engine-chat.js |

**memory**

| Action | Payload fields | File |
|---|---|---|
| `memory.add` | `{ text, bot }` | engine-world.js |
| `memory.dreaming` | `{ on }` | engine-world.js |
| `memory.edit` | `{ id, text }` | engine-world.js |
| `memory.export` | `{ ok }` | engine-world.js |
| `memory.forget` | `{ id }` | engine-world.js |
| `memory.pin` | `{ id }` | engine-world.js |
| `memory.restore` | `{ m }` | engine-world.js |
| `memory.share` | `{ id, bot }` | engine-world.js |

**mode**

| Action | Payload fields | File |
|---|---|---|
| `mode.add` | `{ name, when }` | engine-world.js |
| `mode.clearOverride` | none | engine-world.js |
| `mode.edit` | `{ id, when, rule }` | engine-world.js |
| `mode.end` | none | engine-world.js |
| `mode.override` | none | engine-world.js |
| `mode.phoneSignals` | `{ on }` | engine-world.js |
| `mode.switch` | `{ id, name, minutes }` | engine-world.js |

**msg**

| Action | Payload fields | File |
|---|---|---|
| `msg.callBack` | `{ with }` | engine-chat.js |
| `msg.close` | none | engine-chat.js |
| `msg.delete` | `{ thread }` | engine-chat.js |
| `msg.open` | `{ thread }` | engine-chat.js |
| `msg.quick` | `{ thread, reply }` | engine-chat.js |
| `msg.reply` | `{ thread, text }` | engine-chat.js |

**nav**

| Action | Payload fields | File |
|---|---|---|
| `nav.back` | none | engine.js |
| `nav.go` | `{ screen, id, params, keepOverlays }` | engine.js |

**note**

| Action | Payload fields | File |
|---|---|---|
| `note.add` | `{ bot, title, text }` | engine-world.js |
| `note.edit` | `{ id, title, text }` | engine-world.js |
| `note.remove` | `{ id }` | engine-world.js |

**notification**

| Action | Payload fields | File |
|---|---|---|
| `notification.clear` | none | engine-world.js |
| `notification.dismiss` | `{ id }` | engine-world.js |
| `notification.later` | `{ id }` | engine-world.js |
| `notification.notImportant` | `{ id }` | engine-world.js |
| `notification.open` | `{ id }` | engine-world.js |

**overlay**

| Action | Payload fields | File |
|---|---|---|
| `overlay.close` | `{ id }` | engine.js |
| `overlay.open` | `{ id, params }` | engine.js |

**pair**

| Action | Payload fields | File |
|---|---|---|
| `pair.close` | none | engine-world.js |
| `pair.copyCode` | none | engine-world.js |
| `pair.kind` | `{ kind }` | engine-world.js |
| `pair.newCode` | none | engine-world.js |
| `pair.openExtensions` | none | engine-world.js |
| `pair.openFolder` | none | engine-world.js |
| `pair.simulateJoin` | none | engine-world.js |
| `pair.start` | `{ kind, inline }` | engine-world.js |

**phone**

| Action | Payload fields | File |
|---|---|---|
| `phone.lock` | `{ on }` | engine-world.js |
| `phone.unlock` | none | engine-world.js |

**phoneline**

| Action | Payload fields | File |
|---|---|---|
| `phoneline.androidGrant` | `{ key }` | engine-world.js |
| `phoneline.answerer` | `{ bot }` | engine-world.js |
| `phoneline.error` | none | engine-world.js |
| `phoneline.key` | `{ secret }` | engine-world.js |
| `phoneline.puck` | `{ on }` | engine-world.js |
| `phoneline.rule` | `{ i, value }` | engine-world.js |
| `phoneline.screening` | `{ on }` | engine-world.js |
| `phoneline.setup` | none | engine-world.js |
| `phoneline.testRule` | none | engine-world.js |

**phoneSetup**

| Action | Payload fields | File |
|---|---|---|
| `phoneSetup.allow` | `{ pin }` | engine-setup.js |
| `phoneSetup.deny` | none | engine-setup.js |
| `phoneSetup.enrolled` | none | engine-setup.js |
| `phoneSetup.finish` | none | engine-setup.js |
| `phoneSetup.go` | `{ i }` | engine-setup.js |
| `phoneSetup.later` | none | engine-setup.js |
| `phoneSetup.notEnrolled` | `{ on }` | engine-setup.js |

**phoneTool**

| Action | Payload fields | File |
|---|---|---|
| `phoneTool.grant` | `{ key }` | engine-world.js |
| `phoneTool.set` | `{ key, value, ok }` | engine-world.js |

**platform**

| Action | Payload fields | File |
|---|---|---|
| `platform.set` | `{ platform }` | engine.js |

**policy**

| Action | Payload fields | File |
|---|---|---|
| `policy.botMode` | `{ bot, mode }` | engine-world.js |
| `policy.grantRevoke` | `{ id }` | engine-world.js |
| `policy.grantRevokeNow` | `{ id }` | engine-world.js |
| `policy.mode` | `{ mode }` | engine-world.js |
| `policy.ruleAdd` | `{ text }` | engine-world.js |
| `policy.ruleToggle` | `{ id }` | engine-world.js |
| `policy.try` | `{ text }` | engine-world.js |

**proof**

| Action | Payload fields | File |
|---|---|---|
| `proof.cancel` | none | engine.js |
| `proof.devicePin` | none | engine.js |
| `proof.fail` | none | engine.js |
| `proof.keyChanged` | none | engine.js |
| `proof.phoneApprove` | none | engine.js |
| `proof.pin` | `{ pin }` | engine.js |
| `proof.request` | `{ reason }` | engine.js |
| `proof.touch` | none | engine.js |

**proxmox**

| Action | Payload fields | File |
|---|---|---|
| `proxmox.scout` | none | engine-world.js |

**qs**

| Action | Payload fields | File |
|---|---|---|
| `qs.longPress` | none | engine-chat.js |
| `qs.tap` | none | engine-chat.js |

**question**

| Action | Payload fields | File |
|---|---|---|
| `question.answer` | `{ id, answer }` | engine-chat.js |
| `question.answeredElsewhere` | none | engine-chat.js |

**remote**

| Action | Payload fields | File |
|---|---|---|
| `remote.install` | `{ id }` | engine-world.js |
| `remote.pair` | `{ code }` | engine-world.js |
| `remote.remove` | `{ id }` | engine-world.js |
| `remote.removeNow` | `{ id }` | engine-world.js |
| `remote.screenshot` | `{ id }` | engine-world.js |

**replay**

| Action | Payload fields | File |
|---|---|---|
| `replay.end` | none | engine-chat.js |
| `replay.pause` | none | engine-chat.js |
| `replay.play` | none | engine-chat.js |
| `replay.seek` | `{ pos }` | engine-chat.js |
| `replay.speed` | `{ x }` | engine-chat.js |
| `replay.step` | `{ dir }` | engine-chat.js |

**review**

| Action | Payload fields | File |
|---|---|---|
| `review.approve` | `{ id }` | engine-world.js |
| `review.reject` | `{ id }` | engine-world.js |

**routine**

| Action | Payload fields | File |
|---|---|---|
| `routine.add` | `{ ok, name, when, bot }` | engine-world.js |
| `routine.edit` | `{ id, ok, when, name }` | engine-world.js |
| `routine.remove` | `{ id }` | engine-world.js |
| `routine.removeNow` | `{ id }` | engine-world.js |
| `routine.runNow` | `{ id }` | engine-world.js |
| `routine.snooze` | `{ id, minutes }` | engine-world.js |
| `routine.toggle` | `{ id, ok }` | engine-world.js |
| `routine.webhook` | `{ id }` | engine-world.js |
| `routine.webhookNew` | `{ id }` | engine-world.js |

**safety**

| Action | Payload fields | File |
|---|---|---|
| `safety.eval` | none | engine-world.js |
| `safety.reviewer` | `{ name }` | engine-world.js |
| `safety.rulesApply` | none | engine-world.js |
| `safety.rulesEdit` | `{ text }` | engine-world.js |
| `safety.rulesRollback` | none | engine-world.js |
| `safety.test` | none | engine-world.js |

**scanner**

| Action | Payload fields | File |
|---|---|---|
| `scanner.allowCamera` | none | engine-setup.js |
| `scanner.denyCamera` | none | engine-setup.js |
| `scanner.retry` | none | engine-setup.js |
| `scanner.scan` | none | engine-setup.js |
| `scanner.submit` | `{ host, code }` | engine-setup.js |
| `scanner.type` | none | engine-setup.js |
| `scanner.wrongNetwork` | none | engine-setup.js |

**screen**

| Action | Payload fields | File |
|---|---|---|
| `screen.block` | none | engine-chat.js |
| `screen.end` | none | engine-chat.js |
| `screen.takeOver` | none | engine-chat.js |

**search**

| Action | Payload fields | File |
|---|---|---|
| `search.query` | `{ value, q }` | engine-world.js |

**secure**

| Action | Payload fields | File |
|---|---|---|
| `secure.apply` | `{ key, by }` | engine.js |
| `secure.cancel` | `{ key }` | engine.js |
| `secure.pin` | `{ key, pin }` | engine.js |

**security**

| Action | Payload fields | File |
|---|---|---|
| `security.block` | `{ site }` | engine-world.js |
| `security.export` | none | engine-world.js |
| `security.offSwitch` | `{ bot, on }` | engine-world.js |
| `security.offSwitchOff` | `{ bot }` | engine-world.js |
| `security.restore` | `{ id }` | engine-world.js |
| `security.restoreNow` | `{ id }` | engine-world.js |
| `security.restorePoint` | none | engine-world.js |
| `security.unblock` | `{ site }` | engine-world.js |
| `security.verify` | none | engine-world.js |

**selftest**

| Action | Payload fields | File |
|---|---|---|
| `selftest.run` | none | engine-world.js |

**settings**

| Action | Payload fields | File |
|---|---|---|
| `settings.askCindro` | `{ text }` | engine-world.js |
| `settings.saveFail` | `{ key }` | engine-world.js |
| `settings.set` | `{ key, value }` | engine-world.js |
| `settings.toggle` | `{ key }` | engine-world.js |

**setup**

| Action | Payload fields | File |
|---|---|---|
| `setup.dot` | `{ i }` | engine-setup.js |
| `setup.end` | `{ tour, screen, params }` | engine-setup.js |
| `setup.input` | `{ value }` | engine-setup.js |
| `setup.pick` | `{ card, v, fields }` | engine-setup.js |
| `setup.reopen` | `{ name }` | engine-setup.js |
| `setup.send` | `{ text }` | engine-setup.js |
| `setup.skipWake` | none | engine-setup.js |
| `setup.start` | `{ branch }` | engine-setup.js |
| `setup.startPhone` | none | engine-setup.js |
| `setup.toggle` | `{ card, key, demo }` | engine-setup.js |
| `setup.tray` | none | engine-setup.js |

**shade**

| Action | Payload fields | File |
|---|---|---|
| `shade.close` | none | engine-world.js |
| `shade.open` | none | engine-world.js |

**share**

| Action | Payload fields | File |
|---|---|---|
| `share.open` | none | engine-world.js |
| `share.send` | `{ bot, what, note }` | engine-world.js |

**sharing**

| Action | Payload fields | File |
|---|---|---|
| `sharing.rerun` | none | engine-world.js |

**signin**

| Action | Payload fields | File |
|---|---|---|
| `signin.again` | `{ id }` | engine-world.js |
| `signin.done` | `{ id }` | engine-world.js |
| `signin.out` | `{ id }` | engine-world.js |
| `signin.outNow` | `{ id }` | engine-world.js |

**sim**

| Action | Payload fields | File |
|---|---|---|
| `sim.laptopNotReady` | none | engine-chat.js |
| `sim.reminder` | none | engine-world.js |
| `sim.reset` | none | engine.js |
| `sim.speed` | `{ x }` | engine.js |

**skill**

| Action | Payload fields | File |
|---|---|---|
| `skill.activate` | `{ id }` | engine-world.js |
| `skill.assign` | `{ id, bot }` | engine-world.js |
| `skill.edit` | `{ id, body }` | engine-world.js |
| `skill.improve` | `{ id }` | engine-world.js |
| `skill.install` | `{ name, bot, about }` | engine-world.js |
| `skill.rollback` | `{ id, version }` | engine-world.js |
| `skill.unarchive` | `{ id }` | engine-world.js |

**sms**

| Action | Payload fields | File |
|---|---|---|
| `sms.allowBot` | `{ on }` | engine-chat.js |
| `sms.close` | none | engine-chat.js |
| `sms.open` | `{ thread }` | engine-chat.js |
| `sms.permission` | `{ on }` | engine-chat.js |
| `sms.reply` | `{ thread, text }` | engine-chat.js |
| `sms.retry` | `{ thread }` | engine-chat.js |

**stage**

| Action | Payload fields | File |
|---|---|---|
| `stage.budget` | `{ minutes }` | engine-chat.js |
| `stage.click` | `{ x, y }` | engine-chat.js |
| `stage.giveBack` | none | engine-chat.js |
| `stage.openApp` | `{ app }` | engine-chat.js |
| `stage.switchBot` | `{ bot }` | engine-chat.js |
| `stage.takeControl` | none | engine-chat.js |
| `stage.takeControlNow` | none | engine-chat.js |

**start**

| Action | Payload fields | File |
|---|---|---|
| `start.open` | none | engine-world.js |

**stop**

| Action | Payload fields | File |
|---|---|---|
| `stop.all` | none | engine-chat.js |
| `stop.resume` | none | engine-chat.js |
| `stop.resumeNow` | none | engine-chat.js |

**studio**

| Action | Payload fields | File |
|---|---|---|
| `studio.edit` | `{ bot, field, value }` | engine-world.js |
| `studio.open` | `{ bot }` | engine-world.js |
| `studio.previewVoice` | none | engine-world.js |
| `studio.save` | none | engine-world.js |

**suggestion**

| Action | Payload fields | File |
|---|---|---|
| `suggestion.hide` | `{ id }` | engine-world.js |

**summon**

| Action | Payload fields | File |
|---|---|---|
| `summon.bot` | `{ bot }` | engine-chat.js |
| `summon.close` | none | engine-chat.js |
| `summon.input` | `{ value }` | engine-chat.js |
| `summon.listen` | none | engine-chat.js |
| `summon.open` | `{ listening }` | engine-chat.js |
| `summon.send` | `{ text }` | engine-chat.js |
| `summon.shortcut` | none | engine-chat.js |

**tool**

| Action | Payload fields | File |
|---|---|---|
| `tool.add` | `{ name }` | engine-world.js |
| `tool.approveChange` | `{ id }` | engine-world.js |
| `tool.fail` | `{ id }` | engine-world.js |
| `tool.remove` | `{ id }` | engine-world.js |
| `tool.removeNow` | `{ id }` | engine-world.js |
| `tool.test` | `{ id }` | engine-world.js |
| `tool.toggle` | `{ id }` | engine-world.js |

**tour**

| Action | Payload fields | File |
|---|---|---|
| `tour.next` | none | engine-world.js |
| `tour.skip` | none | engine-world.js |
| `tour.start` | none | engine-world.js |

**tray**

| Action | Payload fields | File |
|---|---|---|
| `tray.open` | none | engine-world.js |

**ui**

| Action | Payload fields | File |
|---|---|---|
| `ui.dismissOsToast` | none | engine.js |
| `ui.dismissToast` | `{ id }` | engine.js |
| `ui.level` | `{ level }` | engine.js |
| `ui.tab` | `{ key, value }` | engine.js |
| `ui.toast` | `{ text }` | engine.js |
| `ui.toggle` | `{ key }` | engine.js |

**unlock**

| Action | Payload fields | File |
|---|---|---|
| `unlock.approve` | none | engine-chat.js |
| `unlock.approveNow` | none | engine-chat.js |
| `unlock.deny` | none | engine-chat.js |
| `unlock.open` | none | engine-chat.js |

**update**

| Action | Payload fields | File |
|---|---|---|
| `update.check` | none | engine-world.js |
| `update.mark` | `{ id, as }` | engine-world.js |
| `update.mute` | `{ from }` | engine-world.js |
| `update.now` | none | engine-world.js |
| `update.restart` | none | engine-world.js |
| `update.seen` | none | engine-world.js |

**usage**

| Action | Payload fields | File |
|---|---|---|
| `usage.backupCheck` | none | engine-world.js |
| `usage.budget` | `{ amount }` | engine-world.js |
| `usage.capacity` | `{ value }` | engine-world.js |
| `usage.fallback` | `{ text }` | engine-world.js |
| `usage.nearLimit` | none | engine-world.js |

**vault**

| Action | Payload fields | File |
|---|---|---|
| `vault.add` | `{ secret, name, kind }` | engine-world.js |
| `vault.adding` | `{ on }` | engine-world.js |
| `vault.catchPaste` | `{ text, where, bot }` | engine-world.js |
| `vault.exportKit` | `{ ok }` | engine-world.js |
| `vault.recoveryPin` | `{ pin }` | engine-world.js |
| `vault.remove` | `{ id }` | engine-world.js |
| `vault.removeNow` | `{ id }` | engine-world.js |
| `vault.replace` | `{ id, secret }` | engine-world.js |
| `vault.restoreKit` | none | engine-world.js |
| `vault.vaultwarden` | `{ on }` | engine-world.js |

**vm**

| Action | Payload fields | File |
|---|---|---|
| `vm.answer` | `{ vm, option }` | engine-world.js |
| `vm.restart` | `{ vm }` | engine-world.js |

**voice**

| Action | Payload fields | File |
|---|---|---|
| `voice.close` | none | engine-chat.js |
| `voice.handsFree` | `{ on }` | engine-chat.js |
| `voice.holdEnd` | `{ text }` | engine-chat.js |
| `voice.holdStart` | none | engine-chat.js |
| `voice.interrupt` | none | engine-chat.js |
| `voice.mute` | none | engine-chat.js |
| `voice.noMic` | `{ on }` | engine-chat.js |
| `voice.open` | `{ bot }` | engine-chat.js |
| `voice.output` | `{ device }` | engine-chat.js |
| `voice.say` | `{ text }` | engine-chat.js |
| `voice.sayHey` | none | engine-chat.js |
| `voice.switchBot` | `{ bot }` | engine-chat.js |
| `voice.wakeWord` | `{ on }` | engine-chat.js |

**wake**

| Action | Payload fields | File |
|---|---|---|
| `wake.fix` | none | engine-setup.js |
| `wake.off` | none | engine-setup.js |
| `wake.play` | `{ next }` | engine-setup.js |
| `wake.retry` | none | engine-setup.js |
| `wake.skip` | none | engine-setup.js |

**warroom**

| Action | Payload fields | File |
|---|---|---|
| `warroom.cancel` | none | engine-chat.js |
| `warroom.conference` | none | engine-chat.js |
| `warroom.go` | none | engine-chat.js |
| `warroom.leave` | none | engine-chat.js |
| `warroom.say` | `{ text }` | engine-chat.js |
| `warroom.start` | `{ reason }` | engine-chat.js |

**widget**

| Action | Payload fields | File |
|---|---|---|
| `widget.add` | `{ id, size }` | engine-world.js |
| `widget.remove` | `{ id }` | engine-world.js |
| `widget.size` | `{ id }` | engine-world.js |

**win**

| Action | Payload fields | File |
|---|---|---|
| `win.close` | none | engine-world.js |
| `win.dock` | `{ mode }` | engine-world.js |
| `win.focus` | `{ on }` | engine-world.js |
| `win.maximize` | none | engine-world.js |
| `win.minimize` | none | engine-world.js |
| `win.show` | none | engine-world.js |
