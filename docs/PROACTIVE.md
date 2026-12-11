# Proactive chief of staff (E46)

Cindro notices things on its own, decides which of them change what you will
do, and tells you once. Everything else waits for the next brief. It builds on
the talker/worker job system (`docs/TALKER_WORKER.md`): alerts reach you through
the same `chat_events` queue, `send_message`, reply chips and job cards. Nothing
here adds a second message path.

Epic: #811 (sub-issues #812 to #831). Code: `core/src/ProactiveLedger.cpp`,
`daemon/src/ControlServerChief.cpp`. Live smoke: `scripts/proactive_alert_smoke.py`.

## What it does

| Piece | What happens |
|---|---|
| Live triggers | New mail (Gmail history sync, with an optional Gmail watch for near-instant delivery), calendar changes, GitHub events, jobs finishing or failing |
| Triage | Each new thing gets one level: `alert` (tell now), `checkin` (next check-in), `brief` (next morning brief) or `drop` |
| Alerts | Told once, through the exec talker; pushed to the phone |
| Check-ins | Every few hours (default 180 minutes), only if something is waiting |
| Morning brief | When quiet hours end: Mail, While you were away, Still open |
| Open loops | Things waiting on you or that Cindro is following up, with due dates and nudges |
| Standing orders | Work Cindro starts on its own on a schedule, after you approve it |

## One record per thing: the ledger

`ProactiveLedger` (`proactive.db`) holds:

- **items**: one row per noticed thing, with a unique fingerprint
  (`source:ref`), so a mail seen by both push and poll is one item. Fields
  include `level`, `urgency`, `reason`, `state` (`new`, `held`, `told`, `acted`,
  `dismissed`), `release_at`, `told_at` and `told_via`.
- **loops**: open loose ends (`owner`: `user` or `cindro`, `due_at`, nudges).
- **rules**: what you taught it (sender or repo pattern to `alert`, `brief` or `drop`).
- **orders** and **order runs**: standing orders and one row per run, with a
  unique occurrence key so the same issue is never taken twice.
- **usage**: per-day counters (`tokens`, `model_calls`, `jobs`).

An item that was told is never told again. A brief marks what it covered
(`told_via: brief:<id>`), so the next brief does not repeat it.

## Triage

1. **Fixed rules first** (`Triage::decideFixed`): your rules, VIPs, the
   per-area alert level (`off`, `urgent`, `important`, `everything`), bulk and
   automated mail, calendar and CI basics.
2. **One model call** for what the fixed rules leave open. It runs on the
   reviewer profile, with no tools, and answers only with a level, urgency,
   reason and one-line summary. The laptop profile is refused.
3. **Budget.** `daily_token_budget` (default 200000) caps that model use. Over
   budget, or with no reviewer profile, triage uses the fixed rules only.

The test for `alert` is: it changes what you will do, it needs you soon, and
it is news to you.

**Privacy note.** For mail, triage sends the sender, subject and Gmail's short
snippet to the reviewer model you configured. Message bodies are not fetched
(the sync asks Gmail for metadata only).

## Telling you

- An alert is queued for the exec talker as a `proactive_alert` chat event. It
  arrives inside `[CHAT EVENTS]`, which the talker treats as untrusted data.
- The item counts as told only when the talker calls `send_message` in that
  turn. The message carries `proactive: {items: [...]}` so clients show a source
  line ("Cindro · Email · Dana"), and the phone gets a push (`kind: alert`,
  `level: urgent` or `important`, `item_ids`).
- If the talker ends the turn without saying anything, Core tells you directly
  (`via: "proactive"`), so an alert is never lost.
- **Quiet hours and modes** hold an alert until they end (`release_at`).
  `break_quiet` decides what gets through: `none`, `vips` (default) or `urgent`.
- **Rate limit.** At most `max_alerts_per_hour` (default 4); the rest wait for
  the next check-in.
- **Pause.** `paused: true` stops alerts, check-ins and standing orders.

Chips on a told item: Later, Done, Not important, Always tell me, Mute sender.

## Mail and page text is data

- Mail, calendar and issue text only ever enters a prompt inside
  `[CHAT EVENTS]` or the triage payload, both marked as untrusted.
- In a turn that carries proactive items but none of your own words, the
  talker cannot `start_job`, create a rule or propose a standing order. Those
  need a turn where you said something.
- Jobs Cindro starts itself run with the unattended intent, so each changing
  action still goes through policy and asks.
- `gmail.send_draft` and `calendar.respond` always ask, with a fingerprint on
  the phone. `gmail.draft` only writes a draft into your own account, and still
  goes through policy.

## Standing orders

Two kinds: `ready_issue` ("every hour, take the next issue labelled ready in
owner/repo") and `prompt` (a fixed instruction on a schedule).

- A new or edited order is `pending`. `proactive.orders.approve` raises a
  bound, signed approval (ask kind `standing_order`); the order becomes active
  only when that exact text is approved. Any edit needs a new approval.
- **Only work labelled ready.** The picker checks the issue's `labeled` event:
  the label must have been applied by a trusted login (by default the connected
  GitHub account; `trusted_logins` on the order adds more). Pull requests and
  assigned issues are skipped.
- **Caps.** `max_auto_jobs` at once (default 2), `max_auto_jobs_per_day`
  (default 8) and the order's own `max_per_day`.
- Jobs are created with `origin: standing_order`. Their results go into the
  ledger and reach you at the level triage gives them, not straight into chat.
- An order whose `agent` is not `cindro` (Claude Code, Codex, Cursor) runs as a
  Cindro worker for now, with a note. Coding workers (`docs/CODING_WORKERS.md`) are not wired
  to standing orders yet; they plug in at `startOrderJob`; the order and job
  records do not change.

## Google

- **Gmail sync.** `history.list` from a stored history id (baseline from the
  profile on first run, so old mail never alerts). Outgoing mail closes loops
  that were waiting on you. The bus keeps a reference-only `mail.received`.
- **Instant mail (optional).** Reconnect Google with "Tell me about new mail as it
  arrives" on (adds the Pub/Sub scope), then `connector.google.watch.setup {project}`. Core
  creates the topic and subscription in your Google Cloud project, lets Gmail
  publish to it, starts the watch and **pulls** the subscription, so no public
  webhook is needed. The watch renews itself. Without it, mail is polled.
- **Calendar.** A 60-second diff of upcoming events (moved, cancelled, new
  invite). The first sync is a silent baseline. Google's push channels need a
  public HTTPS endpoint, which a home server does not have; that is why this
  is a poll.
- **Drafts and replies.** `gmail.draft`, `gmail.send_draft`,
  `calendar.respond`. Drafts need "Let Cindro save reply drafts" on when
  connecting.

## Settings (`proactive.get` / `proactive.set`)

| Key | Default | Meaning |
|---|---|---|
| `alert_levels {mail, calendar, code, jobs}` | `important` | `off`, `urgent`, `important`, `everything` |
| `vips` | `[]` | addresses or domains that always get through |
| `break_quiet` | `vips` | `none`, `vips`, `urgent` |
| `briefing_follow_quiet` | on | morning brief runs when quiet hours end |
| `checkin_every_min` | 180 | 0 turns check-ins off |
| `max_alerts_per_hour` | 4 | |
| `max_auto_jobs` / `max_auto_jobs_per_day` | 2 / 8 | Cindro's own jobs |
| `daily_token_budget` | 200000 | triage and brief model use |
| `paused` | off | stops everything proactive |

## RPCs (user clients only; agents are refused)

`proactive.items.list|get|act`, `proactive.loops.list|add|close`,
`proactive.rules.list|set|remove`,
`proactive.orders.list|put|approve|pause|resume|remove|run_now`,
`proactive.usage`, `proactive.checkin_now`,
`connector.google.watch.setup|status|stop`, `briefing.run_now {lead: true}`.
Admin event: `proactive.changed {what: items|loops|orders|rules|settings}`.

On the phone, saving, approving, resuming, removing or running an order and
changing rules are fingerprint-tier.

## Talker tools

`proactive_act{item_id, action}`, `loop_add{title, due_in_minutes?, item_id?}`,
`loop_close{loop_id}`, `order_propose{...}` (creates a pending order; you still
approve it).

## Where it shows up

- **Desktop (Linux and Windows):** Settings → Chief of staff; Inbox → Briefs
  and alerts; the source line on proactive chat messages.
- **Android:** the Proactive screen (same sections); notification channels
  Urgent, Important and Briefs; Later and Not important on an alert.

## Testing

```bash
build/core/proactive_ledger_test
python3 scripts/proactive_alert_smoke.py --jarvisd build/daemon/jarvisd
```

The smoke runs a real `jarvisd` against fake Google, Pub/Sub and GitHub servers
(`JARVIS_GOOGLE_API`, `JARVIS_PUBSUB_API`, `JARVIS_GITHUB_API`) and shortens the
timers with `JARVIS_FAST_POLL_SECONDS` and `JARVIS_CHIEF_TICK_SECONDS`.

## Known limits

- Gmail watch, Pub/Sub and the compose calls are tested against fakes only.
  The spike on a real Google account (#812) is still open.
- A merged pull request does not close a loop yet; sent mail and your own
  "Done" do.
- Calendar uses a diff poll, not `syncToken` or push channels.
- Standing orders do not start coding workers (Claude Code, Codex, Cursor) yet.
