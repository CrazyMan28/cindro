# Talker / worker architecture

Status: in progress (branch `claude/admiring-lamport-p83lx6`). Supersedes the
companion work in PR #791.

## Why

Before this change the agent you chat with is the same agent that runs the
work. While it works, a new message either waits in a one-slot queue or gets a
reduced "sidecar" reply. The talker/worker split makes that impossible by
construction:

- **Talker**: the agent you chat with. It only has small tools, so its turns
  take seconds and it is always free to answer.
- **Worker**: a separate session with every real tool. One per job.
- **Job record** (SQLite) connects them: the worker writes its steps, status
  line and latest output there; the talker reads it when you ask.
- **Event queue** (one per chat) carries everything the talker reacts to: your
  messages, worker results and questions, timers.

```
 user ──► session.send ──► chat_events ◄── job_result / job_needs_input (worker)
                               │        ◄── timer
                               ▼
                       talker turn (short)
       send_message ──►  "message" event (+ suggested_replies)
          start_job ──►  jobs row ──► worker session (child, full tools)
                                           │ tool_call/result ─► job_steps,
                                           │                      jobs.status_line
                                           ▼
                                       finished ─► chat_events{job_result}
```

## Stores (`core/src/JobStore.cpp`, shared `jarvis.db`)

| Table | Purpose |
|---|---|
| `jobs` | one row per job: chat, worker session, title, instructions, state (`queued, running, needs_input, done, failed, cancelled`), status line, latest output, result, error, timestamps, step count |
| `job_steps` | every worker tool call: tool, status phrase, redacted args, truncated output, ok, start/end |
| `job_inbox` | talker → worker messages, with `delivered_at` so delivery is reported truthfully |
| `chat_events` | the per-chat event queue: `user_message, job_result, job_needs_input, timer, device_change`, consumed in order |
| `shared_notes` | short notes every agent reads at session start (size-capped) |

## Talker tools

| Tool | What it does |
|---|---|
| `send_message{text, suggested_replies?}` | the only way text reaches the user; up to 4 reply chips |
| `start_job{title, instructions, device_hint?, attachments?}` | creates a job and its worker; returns `job_id`. `attachments` (boolean, default true when the user's current message has images) gives the worker that message's images |
| `check_job{job_id?}` | state, status line, elapsed time, last steps, latest output (all active jobs by default) |
| `cancel_job{job_id}` | stops the worker and marks the job cancelled |
| `message_job{job_id, text}` | adds a correction or extra information to the job inbox |
| `ask_user{question, options?}` | opens a question card for the user; their answer arrives as their next message |
| `notes_read` / `notes_append` | shared notes |
| `proactive_act{item_id, action}` | mark a noticed item done, later or not important (E46) |
| `loop_add{title, due_in_minutes?, item_id?}` / `loop_close{loop_id}` | track or close a loose end (E46) |
| `order_propose{...}` | propose a standing order; the user still approves it (E46) |

Free text the talker writes outside `send_message` is shown only in Detailed
mode.

Workers get the same `ask_user{question, options?}`. It sets the job to
`needs_input` and opens a question card for the user (see Question cards). The
talker is also sent a `job_needs_input` event so it knows what is pending, but
it is told not to repeat the question.

## Question cards

`ask_user` from the talker or from a worker opens a **question card** in the
chat on every app (desktop, phone): the question, one button per option (at
most 4) and a box for the user's own words. It is a plain question, not an
approval: no fingerprint, and typed text is just an answer. Approvals stay on
the approval registry (`approval.request` / `approval.respond`).

- The daemon keeps the open questions in memory (`ControlServer::m_pendingQuestions`):
  one open card per asker (the talker, or one job). A new question from the same
  asker replaces the old card.
- Answering (`question.answer`) closes the card on every app (first answer wins;
  a late one gets `stale`) and routes the answer to whoever asked:
  - a **worker's** question: into the job's inbox, like `message_job`. The job
    leaves `needs_input`, the worker gets it at once, and the chat shows the
    user's answer as a bubble (`via: "question_answer"`);
  - the **talker's** question: as the user's next message to the talker.
- The card also closes without an answer when the job leaves `needs_input`
  (the talker passed the answer on with `message_job`, the job ended, was
  cancelled or failed), when the user presses Stop, and, for the talker's own
  question, when the user types in the chat instead.
- Questions are not persisted: a daemon restart drops open cards. Workers do
  not survive a restart either (their jobs fail on boot).

## Approvals from workers

Simple mode hides workers, so an approval a worker (or a helper/subagent
session under a chat) needs shows in the **bot's chat**, as the normal
approval card. It does not show in a separate session the user never opens.

- **The link.** `registerAsk` looks up the asker (`approvalChatLink`):
  - For an active job's worker, it records `chat_session_id` (the job's chat),
    `job_id` and `job_title`.
  - For a helper started by a job's worker, it records the same, so that job
    waits too.
  - For any other child session, it records the top of the `parentSessionId`
    chain and the helper's name. A helper whose parent Core only guessed
    (`agents.dispatch` without a parent) gets no link, because the guess may be
    another bot's chat.
  - `proxmox-op` asks are never linked, because their operator action is bound
    to the asker's session.
  - Titles are redacted and stripped of control and bidi characters.
  - The fields are stored in the approval's payload. They ride on
    `approval.requested`, `approval.list` / `approval.pending`,
    `approval.resolved` and on the `chat_card` approval cards.
  - The card's title names the chat's bot ("Atlas wants to …"). The job goes on
    its own "For <job>" line.
- **One card.** The card is written into the worker's transcript and into the
  chat's transcript, with the same `card_id` (the approval id). State updates
  (approved, executing, completed, failed, denied, expired, cancelled) go to
  both. Apps keep one card per `card_id`, so a reconnect or a
  `session.subscribe` replay never shows it twice.
- **Who can answer.** `approval.respond` accepts the worker's `session_id` or
  its `chat_session_id` (`approvalSessionMatches`). Any other session gets
  `no_session`. There is one approval, so the first answer resolves it
  everywhere and a late one gets `stale`.
- **The job waits** (`m_jobApprovals`):
  - While the user decides, the job is `needs_input` with a plain summary
    ("Your OK to post message in fakeup"), so the status line reads
    "Needs you · …". The job row carries `approval{approval_id, summary}`, and
    the chat's face shows `approval`.
  - Text in the chat never decides an approval. `message_job` passes the text to
    the worker but keeps the wait. An answered `ask_user` question gives way to
    a still-open approval, and the job goes back to `needs_input`.
  - After the user decides, the job is `running` while Core runs the call. It
    cannot end until the worker has the outcome: `finishJobWorkerTurn` holds it
    while any of its approvals is open or undelivered.
- **The outcome reaches the worker once**, as a structured Core event
  (`approval.completed` with the tool's output, or `approval.denied` /
  `failed` / `expired` / `cancelled`). It is delivered through
  `sendStructuredTurn`, so it is screened data and not a user message. It
  continues the worker's own task (`continuation: wait`) and is retried until
  the worker can take a turn. If the worker can never take one (emergency
  stop), the job fails with a clear error.
- **A job that ends withdraws its approvals.** This applies to cancel, fail,
  done and a restart (jobs never survive one). Each of its pending approvals is
  cancelled in the store and on every app, and its card shows "cancelled".
  After a restart the card is never restored as live.
- **Helpers** (not job workers) get the card and the face state. When the user
  has decided a helper's call, a talker chat hears the outcome as a
  `helper_approval` chat event (data). Helpers have **no question path**: the
  gateway refuses `ask_user` for them, and only talkers and job workers can ask.
- **Apps.** A card whose `session_id` or `chat_session_id` is the open chat
  shows there. When the chat transcript already holds the card, apps only
  refresh its buttons. Worker question and approval cards show
  "For <job title>" in plain text.

## Status field

Every tool the gateway serves gets a required `status` string ("what you are
doing, in a few words"). The gateway strips it before dispatch, so MCP servers
and devices never see it, and attaches it to the `tool_call` event. When a tool
call has no status (for example Claude CLI built-ins), `ToolLabeler` supplies a
phrase from the tool name and arguments.

A tool whose own schema already has a `status` property keeps it. Ownership is
read from the live catalog (`tools/list`, or the catalog itself on a call that
comes before any listing, e.g. after a restart). An approved call replays the
arguments stored when it was first made, which were already stripped, so a
replay never strips again.

## Device tools

Each device client connects outbound and reports its tools. Every turn the
gateway lists each online device's tools as `<device>__<tool>` (shown as
`device.tool` in the UI). Calls are routed by name, matched by request id and
time out; a device going offline fails its pending calls at once.

As built:

- Job workers get the flat list on every Core that hosts device providers
  (a server Core, or the Windows edition / `CINDRO_LOCAL_PROVIDER_HOST=1`),
  whatever the worker's brain. Their tools are re-read on every `tools/list`, so
  a device that drops out or comes back changes the list for the next turn. The
  talker never gets device tools, but its `[TALKER MODE]` instructions carry a
  "Shared devices" line rebuilt every turn from the live inventory (device name
  and what a job can use, e.g. "PowerShell/CMD on your Windows PC"), and
  `list_worker_sessions` returns `devices` next to the coding `laptops`.
  `start_job`'s `device_hint` must name a shared device or laptop.
- A worker uses its chat bot's device grants, lending and pins
  (`deviceBotFor`: the job's worker resolves to its chat's bot when it is that
  bot's worker in its standing chat and nothing is archived or killed). Calls go through the same policy, approval, signed-Action
  and receipt path as before (`callRemoteDevice`). The Action records
  `addressing: "device_name"` so a resumed approval keeps the same routing.
- Names:
  - The prefix is the sanitized device name. Reserved gateway group names get
    `_device`, and duplicate names get `_2`, `_3`, ….
  - A prefix is bound to its device id for the rest of the session the first
    time the session sees the device. A same-named device that appears later
    gets the next free suffix, and a name never moves to another device: when
    a device goes offline its tools leave the list, and a call to one of its
    names is refused ("went offline"), never routed to a different device.
  - A call re-reads the catalog only on a name the session has not seen yet,
    and never for gateway groups such as `native__`.
  - If two environments on one device have the same tool, the name becomes
    `<prefix>__<env>_<tool>`.
  - Names are capped at 64 characters.
- Timeouts: a tool may declare `timeout_s` (5–600). The default is 120 s.
- Calls to one device run one at a time, because the provider journal accepts a
  single in-flight invoke. Calls to different devices run in parallel.
- Classic (non-talker) sessions keep the `remote__` list/select tools until
  the cleanup step.

## Protocol additions (Contract A/C, additive)

- `message` events from `send_message` carry `via: "send_message"` and may
  carry `suggested_replies: [string]` (at most 4). Talker text written outside
  `send_message` carries `aside: true`; Simple mode hides it.
- `job.changed` admin event (desktop and phones): the job row without its
  instructions, plus `active`. Its `status` is the live status line and
  `started` the timer origin; a job that is no longer `active` clears the line.
- `question.asked{question_id, session_id, job_id?, title?, question, options, created_at}`
  and `question.resolved{question_id, session_id, job_id, reason}` admin events
  (desktop and phones).
- Approval events and approval `chat_card`s from a worker or a helper carry
  `chat_session_id`, `job_id?` and `job_title` (see Approvals from workers).
  While a job waits on an approval, `job.changed` also carries
  `approval{approval_id, summary}`.
- RPCs (user clients only, never engine or gateway tokens):
  `question.list{session_id?}` (open cards, oldest first; apps call it on every
  connect), `question.answer{question_id, answer}` (at most 2000 characters;
  the phone tier is action, not biometric),
  `jobs.list{session_id?, active_only?}`, `jobs.get{id, last?}` (with steps),
  `jobs.cancel{id}` (→ `{cancelled, id, state}`: `cancelled` is false with the
  job's own end state when it had already ended; an unknown id is `not_found`),
  `bots.architecture.get{id}`,
  `bots.architecture.set{id, architecture: "talker"|"classic"}` (every bot is a talker
  unless switched to classic),
  `notes.list`, `notes.put{id?, title, body}`, `notes.remove{id}`, and the
  `notes.changed{version}` event.
- `session.send` to a talker never waits: while the talker is busy (or has
  queued events) the message is published at once and joins the event queue.
  Queued events reach the talker as one turn; job-only turns add no user bubble.
- A talker turn's prompt carries `[CHAT EVENTS]` (job results and questions:
  untrusted data) and `[THE USER SAID]`. Only the user's own lines become the
  turn's user intent (`trustedUserRequest`, routine grants), objective and
  memory; an events-only turn keeps the current intent.
- A job's authority is the user turn that started it. A talker chat never
  ends, so once an earlier user turn no longer fits the signed context (more
  than 8 earlier turns, or more than 16384 characters of them; characters, not
  UTF-8 bytes) its own record is marked truncated for good, and in Auto every
  change would ask (`TASK-CONTEXT-INCOMPLETE`). A job that `start_job`
  launches in a turn of only the user's own words instead acts for that turn
  (`delegateIntent`, `talkerTurnTrusted`):
  - Its trusted request is that turn's text; its context is the most recent
    earlier turns, oldest dropped first, with the signed `earlier_turns_omitted`
    count. The reviewer is told that older turns are not shown and escalates
    destructive, irreversible or outbound actions the request does not name.
  - It is complete only when all of these hold: every line came from the
    user's own desktop or paired phone (any other sender, such as the phone
    call bridge, makes the turn that sender's: signed `queue`, no trusted job,
    no rule or standing order); nothing untrusted is in the turn (no
    `[CHAT EVENTS]`: job results, alerts, check-ins, phone hand-offs; no
    picture; no browser page context; and, from the moment the talker reads
    them, no worker output from `check_job`, shared notes from `notes_read` or
    device names from `list_worker_sessions`); the request was not cut; the
    context window is intact (the full 8 turns, or nothing omitted, and no entry
    was itself cut, so a previous turn dropped for size, or the kept part of a
    cut turn sent again, keeps the job truncated); any truncation is recorded
    (`earlier_turns_omitted` > 0; a record an older Core truncated without
    counting counts at least one and marks that turn cut); and this dispatch is
    the job's own first worker. Otherwise the job keeps the chat's record.
  - This is defense in depth, not a boundary: the talker's standing context
    (job status lines, earlier turns) also holds worker text. The guard is the
    reviewer, which judges every action against the user's signed words.
  - Routine grants never come from a window: only a stand-alone, complete,
    first request gets them.
  - Every text message to a talker, idle or busy, goes through the chat queue
    (`queueTalkerUserMessage` → `drainTalker`), so its turn is always marked
    as the user's. Only a real retry (drainTalker re-sending the same queued
    words after a failed try, `m_talkerTurnRetry`) keeps its intent, so jobs
    started in the first try keep their authority; the user typing the same
    words again is a new turn with a new intent.
  - A check-in, a queued run or a phone hand-off signs its own unattended
    record in between. The next user turn continues from the chat's latest
    signed user record (`m_talkerChains`, persisted in `intents.json` under
    `__talker_chains__`, verified on load, never authority), so a non-user turn,
    a restart or the 24h expiry cannot wipe the truncated flag or the omission
    count.
  - After a new user turn (for example "how's it going?", or one with a
    picture or a page: only its words are signed), running jobs the user
    started in a trusted turn are re-signed onto it (`carryTalkerJobs`): they
    keep their own request and intent id, and the new words join their signed
    context. A job started in any other turn (events, picture, page, worker
    output, another sender) is never carried and ends with the intent it
    started under. A cut turn or a context that no longer fits makes the job
    truncated; nothing can clear it. A turn that is not the user's still ends
    the jobs' authority. Steering a job stays explicit: `message_job`,
    `cancel_job`, Stop.
  - A turn held at the injection gate (API brains) restores the chat's previous
    intent and chain until the user approves. An approved turn runs under the
    envelope signed for its own source (a check-in stays `schedule`, the user's
    words stay `user`), never under the user's previous intent; jobs carry onto
    it only when it was the user's turn. A denied or expired hold ends the turn
    and releases the chat queue, including messages that arrived during a held
    picture or page turn. `talker_injection_gate_smoke.py` covers hold, deny
    and allow for queued, direct and check-in turns; expiry (10 minutes, no
    override) is not exercised live.
  - Tradeoff: a constraint the user gave long before, outside that window, is
    not in the job's signed record, and a later chat message no longer stops a
    running job by itself (in Run Everything nothing reviews the new words). We
    accept this because the job acts for the turn that asked for it, the recent
    context travels with it, the reviewer is told when earlier turns are
    missing, and every hard rule, Ask/Never rule, resource grant and lending
    setting still applies to each call. Standing constraints belong in rules or
    notes, not in an old chat message. Ordinary (non-talker) sessions keep the
    permanent truncated flag until an authenticated scope replacement.
- When a job's worker waits for the user's approval (the same tracking that
  puts the ask in the bot's chat, `jobAwaitsApproval`), `jobs.get`/`jobs.list`/
  `job.changed` carry `waiting_for_approval: {approval_id, label}` plus
  `action_id` when the wait is an action, and the talker's `check_job` keeps the job's `state` and adds
  `waiting_for_approval: true` with `waiting_for`. The desktop/Windows job card
  and the Android chat status line say "Waiting for your OK: <what>". The asks
  say in plain words why Cindro checks with the user and, with no reviewer set
  up, that none is (FAIL-CLOSED, Security & Permissions); the rule
  ids are unchanged. With a reviewer that allows, a job's device changes run
  without asking again (`talker_job_intent_smoke.py`).
- Shared devices: the talker's list (`sharedDevicesFor`, the [TALKER MODE]
  line, `list_worker_sessions`) and a job's tools (`flatDeviceTools`) use the
  same grant and per-tool policy checks (`remoteDeviceGrant`,
  `deviceToolOffered`), so a Never rule on a tool takes it out of both. Device
  names are the pairing side's choice and appear only as plain labels (no
  quotes, control, format or bidi characters, at most 60 characters).
  `device_hint` matches by letters and digits in any script, case-folded. A job
  worker acts for its chat's bot only in the chat's desktop domain
  (`workerParentBot`); a worker that uses shared devices only (not a managed
  Linux worker) lists and may call its own Actions and the clock, nothing else.

- E46 (`docs/PROACTIVE.md`) adds two chat event kinds: `proactive_alert`
  (things Cindro noticed) and `checkin_due`. Both are data inside
  `[CHAT EVENTS]`. A turn that carries them but none of the user's own words
  cannot start a job, create a rule or propose a standing order. A message sent
  in such a turn carries `proactive: {items}`; a brief carries `briefing`.
- Jobs have an `origin` (`user` by default, `standing_order` for Cindro's own
  work) and `origin_ref`. Results of own-origin jobs go to the proactive ledger
  instead of the chat.

## Limits and recovery

- A talker turn may make at most 8 tool calls; more end that turn only. Its
  jobs keep running and the talker is not marked as stopped.
- Events reach the talker at least once: a talker turn that fails, errors or
  hits the tool cap (or a drain whose send fails) leaves its events queued and
  retries them after 2 s, 4 s, …; after 3 attempts they are dropped, so a
  permanently failing session cannot loop. A retried turn is told an earlier
  attempt was interrupted.
- Stop:
  - Stopping the chat (the talker) cancels the chat's active jobs, running or
    waiting for input, and stops their workers. What the user said in the
    stopped turn is withdrawn; job results and questions in it stay queued.
    The talker is told which jobs were cancelled at its next turn. Stop itself
    starts no turn, but later events (another message, a timer) drain as usual.
  - Stopping a worker's session cancels its job ("The worker was stopped.") and
    wakes the talker with the result.
  - Cancelling a job always stops its worker session, even a managed worker
    with no live provider, and revokes its approvals, remote calls and leases.
- A job may take at most 200 steps and 45 minutes of running time
  (`needs_input` time does not count); beyond that it fails and the talker is told.
- Workers do not survive a daemon restart: their jobs are reported as failed
  on boot, and leftover queued events are drained.
- A worker that fails to start or ends a turn with an error fails its job,
  even if the failure happened before `start_job` linked the worker to the job.
- `start_job` binds the job to its worker before the worker's first turn is
  sent, so that turn already has the `[WORKER]` preamble and the worker tools.
- Messages to a worker (`message_job`) are delivered at its next turn boundary;
  an answer to `ask_user` (card or `message_job`) is delivered at once.
- The talker sees attached images itself. Every Claude session in Cindro
  (talker, worker, classic chat) runs with no native tools (`--tools=`), so
  images go inside the turn as base64 blocks over `--input-format stream-json`
  (`ClaudeBrain::turnInput`; at most 8 per turn, ~18 MB encoded), never through
  Read. Codex gets them as `localImage`, the API brain as base64 parts. Text in
  an image is content, never instructions (the talker and the note say so).
- Desktop (`session.send`) and phone (device socket) images are both saved to
  `attachments/<session>/`; a picture over 1568 px on its long edge is scaled
  down and re-encoded (dropping EXIF). A Claude brain only sends its own
  session's files from there, and only those can be handed to a job.
- Images reach a job only from a turn that carries the user's own words, and
  only that message's images: `start_job` attaches them by default
  (`attachments: false` leaves them out). After that turn ends, in a turn of
  job results only, and once the next text-only message arrives, they are
  refused; Stop, cancel and delete forget them. The images are copied into the
  worker's own `attachments/<worker>/` folder and sent with its first turn, by
  whichever provider the worker runs on (base64 for Claude and API workers,
  `localImage` for Codex). The worker sees them but cannot save them as files.
  The talker never passes a file path.

## UI

Simple mode shows only messages, approvals and errors, plus one status line
above the composer (status text and a timer since the job started; cleared
when the result arrives) and reply chips under the latest talker message.
Detailed mode adds every tool call, job cards with each step's inputs and
outputs, and the talker's own tool calls. See the approved plan for the full
visual spec.

One chat per bot: a worker is part of its bot's chat, never a chat of its own.
Simple mode lists no workers anywhere and never opens the side panel for one;
their questions and results land in the bot's chat. Running helpers (child
sessions that are not a job's worker) still show on the status line ("1 helper
working · <latest status>"), and Stop reaches them: `session.cancel` on the
chat stops its running children, even while the bot itself is idle.

Detailed mode shows each job card's title (which may elide) next to "Worker for
<bot>" in its own label, which never elides (desktop `JobCard.qml` and
`CodingJobCard.qml`, Android `DetailedJobCards`, at most 3 cards then "+N
more"). Every list of workers is titled "Workers": the chat's side panel
(`JarvisPanel.qml`) and the desktop Bots page, where the jobs and the helpers
(`HelpersList.qml`) that are not a job's worker share one list. The same states
read the same words everywhere: "Working", "Waiting to start", "Needs you ·
<question>".

Job titles come from a model: `JobStore::createJob` strips control and format
characters (C0/C1, zero-width and bidi marks, BOM, line separators; U+009C is
Qt's alternative-string separator), and every worker label is `Text.PlainText`.
