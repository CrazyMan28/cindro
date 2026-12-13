# Motion, interactivity and seamlessness (plan)

Owner-approved direction, 2026-12-13: B+ with the improvements, dark by default, light just as
good. The owner said the app must "look, work and feel like we need it and want it", with
"fucking awesome animations", and must not just copy the prototype artifact. This file is how.
It sits under `BRIEF.md` (§4 there is the short form) and is binding for every area spec and
every build unit.

**The prototypes are not the source.** `app/docs/looks/sim/` shows colours, type, faces, glow
and live cards, nothing else. Its motion is CSS keyframes on string templates that redraw the
whole screen. That is exactly what makes things feel cheap: everything blinks, nothing moves
from somewhere to somewhere, and state is lost on every redraw. None of that code is ported.

## 1. Three principles

1. **Motion explains.** Every animation answers "where did that come from, and where did it
   go?". If a move doesn't answer that, it is cut. Nothing moves just to be pretty, except the
   few signature moments in §3, which carry the character.
2. **Never wait, never lose your place.** The app responds within one frame, never shows a blank
   screen, never reloads a view and never throws away scroll, drafts or an open card.
3. **Alive, not busy.** Things move because real work is happening: a bot thinks, a test runs, a
   call talks. Idle screens are calm. Only a bot that needs you glows.

## 2. The motion system (one set of values, everywhere)

Defined once in `src/design/motion.ts` and exported as CSS variables. A component never writes
its own duration or curve.

| Name | Value | Used for |
|---|---|---|
| `tap` | 120 ms, ease-out | press feedback, toggles, chips |
| `card` | 220 ms, spring (stiffness 420, damping 34) | cards enter or leave, sheets, toasts |
| `big` | 420 ms, spring (stiffness 260, damping 30) | shared-element moves between places |
| `land` | soft spring (stiffness 300, damping 22), one small overshoot | things that arrive: a pill, a born bot, a "Done" card |
| `stagger` | 40 ms per item, at most 8 items, then all at once | lists on first appearance |
| `breathe` | 2.4 s loop | the needs-you glow, an idle face |
| `fade` | 120 ms opacity | everything when reduced motion is on |

- **Built with:** `motion` (`layout`, `layoutId`, `AnimatePresence`). Every animation is
  interruptible: a new target retargets from the current position and velocity, never from the
  start. This matters for a fast user.
- **Only `transform` and `opacity`** are animated on content. No height or width tweens on big
  content. Collapses use a measured `scaleY` with a counter-scaled child, or a `layout`
  animation on visible items only. Small controls (buttons, toggles, chips) may also cross-fade
  `background-color`, `color` and `box-shadow` at `tap`: they are tiny and never reflow.
- **Particles, glow and the wake sequence** are one `<canvas>` layer, run by a single
  `requestAnimationFrame` loop that stops when nothing is playing. No DOM particles.
- **Reduced motion** (OS setting or Cindro sheet → You): every move becomes `fade`; particles,
  glow and page flips are off. The needs-you glow becomes a still terracotta ring, so the
  meaning stays. The hold-to-approve ring is progress, not decoration: it keeps filling over
  the 600 ms hold, and a countdown ("Hold · 0.4 s") shows beside it.
- **Low-power mode.** Entered on Linux WebKitGTK when the frame probe (§6) measures slow frames,
  or on Android in battery saver: no backdrop blur, no particles, shadows baked as flat
  borders. The look stays B+.

## 3. Signature moments (where the animation is the feature)

Each one is a named unit in its area's spec, with a test and a video.

1. **The wake.** A point of light breathes twice, swells into the face, eyes open and blink,
   particles in the bot's colour, a glow settles, "Cindro" fades in. Then the face flies into
   the header and the chat fades up around it. (Setup area.)
2. **Face → bot page.** Tapping a bot's face anywhere (Home, Team, a chat header, a job card)
   grows that face into the bot page header with `layoutId`. The page content rises in with a
   stagger. Back reverses the same path into the same spot.
3. **Job card → task screen.** The card expands to fill the window. The live content (terminal
   tail, progress ring, call wave) keeps streaming during the move. It is the same component,
   not remounted. Esc or Back shrinks it back into its card.
4. **Approve.**
   - Hold for 600 ms; a ring fills around the button, with haptics on Android.
   - At 100% the card squishes (scale 0.96, then a `land` into a pill). "Sent ✓" flies to the
     bot's activity line, which changes to "Running tests".
   - Deny folds the card away to the left.
   - Releasing early drains the ring back. Nothing happens.
5. **"Done" with Undo.** When chat changes something ("don't call me after 9"), a small Done card
   lands in the chat and a 6 s Undo toast rises from the composer. Undo plays it backwards, so
   the card lifts out.
6. **Sheets rise from what opened them.** The Cindro sheet grows from the face in the top bar. A
   bot's quick menu grows from where you long-pressed. The transform origin is the trigger's
   rect, never the screen centre.
7. **Live cards.**
   - **Progress ring:** the number counts up with a spring.
   - **Terminal tail:** new lines slide up one line height under a soft top mask.
   - **Research:** a page flip per real step.
   - **Calls:** a wave driven by the real audio level from the call stream, not a loop.
   - Updates patch in place, keyed by job id, so no animation restarts on an update.
8. **The needs-you glow.** It appears only while that bot waits on you, breathing at 2.4 s. When
   the wait is handled anywhere (even on your phone), the glow settles out over 400 ms and the
   card collapses with a "Handled on your phone" pill.
9. **Streaming replies.** Text arrives in word chunks with a 120 ms fade per chunk, never a
   character typewriter, except Cindro's very first setup message, which is typed at reading
   speed. The chat scroll sticks to the bottom only if you were already there.
10. **Theme switch.** A circular reveal from the toggle, using a snapshot of the old theme and
    the new one wiping in. It falls back to a 220 ms cross-fade.
11. **Errors.** The card nudges once (2 px, 120 ms; there is no shake loop). The exact error
    unfolds under the title and the fix button becomes the main action. On success the card
    turns into a green pill with a small burst.
12. **Bots are born.** Faces form one at a time (`land` plus a burst), then fly into the Team
    rail.

## 4. Interactivity

**Response budgets** (enforced by tests, §6):
- Visual press feedback in the same frame (CSS `:active` scale 0.97, under 16 ms).
- The action is acknowledged within 100 ms: optimistic for safe changes, an honest "Waiting
  for your phone" for security ones.
- Content-shaped skeletons appear only after 150 ms. Under that, nothing flashes.

**Keyboard (desktop):**
- **Ctrl+K: Ask.** One box for everything, fuzzy over places, bots, chats, memories,
  settings, actions and recent items.
  - Enter does the action; Tab previews it.
  - Anything that isn't a match becomes "Ask Cindro: …".
- `?` lists every shortcut.
- G then H, T or I jump to Home, Team or Inbox.
- Arrows move through lists; Enter opens; Esc closes the top layer (it never stops work);
  Ctrl+. stops the current turn.
- Ctrl+Z undoes the last undoable action, the same as the toast.
- Focus is always visible for keyboard users only (`:focus-visible`). Every layer traps
  focus, and closing it returns focus to where it came from.

**Touch (Android):**
- Swipe a needs-you card right for OK (where it is safe) and left for "Not now".
- Long-press anything for its quick menu; drag to reorder pinned bots.
- Pull down to refresh. System back closes the top layer.
- Haptics for approve, deny, done and error.
- Targets are at least 44 px; one main action per card.

**Pointer (desktop):**
- Hover lifts a card 1 px with a deeper shadow.
- Hovering a bot face for 400 ms shows a peek: the activity line, the current job, and one
  action.
- Right-click opens the same quick menu as long-press.
- Drop files on a bot (face, chat or card) to send them to that bot. Dropping anywhere else asks
  "Send to which bot?".

**The composer (every chat):**
- Enter sends; Shift+Enter adds a new line; Up edits your last message.
- `/` lists actions; pasted images attach.
- The paste guard turns a pasted key into a vault card.
- A draft is kept per chat, across restarts.
- Typing while the bot works cuts in at once (C1). A small "Steering" pill shows it was heard.

## 5. Seamlessness

- **Instant start.** The shell paints from a persisted snapshot (the zustand store plus the
  TanStack Query cache, both persisted) in under 1 s on desktop and 1.5 s on Android, then
  reconciles with the daemon live. Stale data is shown honestly: "Updated 2 min ago" until
  fresh.
- **No reloads, ever.** Every change arrives as a daemon event into a store. Components subscribe
  to small slices and keep their identity by id, so lists animate in place and nothing flickers.
- **Places keep their state.** Scroll positions, drafts, open cards, a half-filled sheet and the
  task screen tab all survive navigation and restarts. Back and forward restore exactly.
- **Prefetch.**
  - Hover or focus on a nav target loads its data.
  - The likely next place is loaded on idle.
  - Images are decoded before they are shown.
  - In setup, the next card's checks run while you read.
- **No layout shift.** Sizes are reserved for media, cards and skeletons. The target CLS is 0.
- **Offline and reconnect.**
  - A quiet "Reconnecting…" in the status pill, never a modal.
  - Safe actions queue and replay; security actions show why they wait.
  - On reconnect, the stores catch up from `since` cursors without a refetch storm.
- **Across devices.** One conversation on phone and PC. Something answered on one disappears
  from the other with a pill. Reading position syncs.
- **Windows, Linux and Android behave the same.** The same components, timing and words. Only
  the layout adapts: the top bar against the bottom bar, cards against bottom sheets, hover
  against long-press.

## 6. How "feels right" is tested (not self-reported)

Every area must pass all of these before its PR merges:

1. **Unit and component tests:**
   - Every state of every card: loading, empty, error, live, done, waiting.
   - Reduced motion and both themes.
2. **Interaction e2e (Playwright):**
   - Keyboard-only runs of every flow.
   - Touch emulation at phone size.
   - Press-to-feedback under 16 ms and action-ack under 100 ms, measured with `performance`
     marks.
   - Focus return after every layer.
3. **Frame probe.** A `requestAnimationFrame` sampler runs during each signature moment in
   Chromium. It fails on more than 2 frames over 20 ms or a long task over 50 ms. Layout shift
   is measured with `PerformanceObserver`; the target is 0.
4. **Visual snapshots:** dark and light, at desktop 1280×800 and phone 412×915.
5. **Live test** against a real `jarvisd`, with real events (a job streaming, an approval, a
   call), not only the fake.
6. **Video** of each area at desktop and phone sizes, in dark and light, sent to the owner.
7. **The review gate.** Four lenses plus the two blockers from BRIEF §5 ("reads as toggles or the
   old sidebar"; "looks like QML"), and a third blocker: **"a move that doesn't say where
   something came from or went".**

Windows and Android real-device checks belong to the owner. Linux WebKitGTK is checked here.
