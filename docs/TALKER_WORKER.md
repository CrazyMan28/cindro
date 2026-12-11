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
| `start_job{title, instructions, device_hint?}` | creates a job and its worker; returns `job_id` |
| `check_job{job_id?}` | state, status line, elapsed time, last steps, latest output (all active jobs by default) |
| `cancel_job{job_id}` | stops the worker and marks the job cancelled |
| `message_job{job_id, text}` | adds a correction or extra information to the job inbox |
| `notes_read` / `notes_append` | shared notes |

Free text the talker writes outside `send_message` is shown only in Detailed
mode.

Workers additionally get `ask_user{question, options?}`, which sets the job to
`needs_input` and queues a `job_needs_input` event; the talker relays it with
the options as reply chips.

## Status field

Every tool the gateway serves gets a required `status` string ("what you are
doing, in a few words"). The gateway strips it before dispatch, so MCP servers
and devices never see it, and attaches it to the `tool_call` event. When a tool
call has no status (for example Claude CLI built-ins), `ToolLabeler` supplies a
phrase from the tool name and arguments.

## Device tools

Each device client connects outbound and reports its tools. Every turn the
gateway lists each online device's tools as `<device>__<tool>` (shown as
`device.tool` in the UI). Calls are routed by name, matched by request id and
time out; a device going offline fails its pending calls at once.

As built:

- Job workers get the flat list. Their tools are re-read on every `tools/list`, so
  a device that drops out or comes back changes the list for the next turn. The
  talker never gets device tools.
- A worker uses its chat bot's device grants, lending and pins
  (`deviceBotFor`). Calls go through the same policy, approval, signed-Action
  and receipt path as before (`callRemoteDevice`). The Action records
  `addressing: "device_name"` so a resumed approval keeps the same routing.
- Names:
  - The prefix is the sanitized device name. Reserved gateway group names get
    `_device`, and duplicate names get `_2`, `_3`, ….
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
- RPCs (user clients only, never engine or gateway tokens):
  `jobs.list{session_id?, active_only?}`, `jobs.get{id, last?}` (with steps),
  `jobs.cancel{id}`, `bots.architecture.get{id}`,
  `bots.architecture.set{id, architecture: "talker"|"classic"}`,
  `notes.list`, `notes.put{id?, title, body}`, `notes.remove{id}`, and the
  `notes.changed{version}` event.
- `session.send` to a talker never waits: while the talker is busy (or has
  queued events) the message is published at once and joins the event queue.
  Queued events reach the talker as one turn; job-only turns add no user bubble.

## Limits and recovery

- A talker turn may make at most 8 tool calls; more cancel the turn.
- A job may take at most 200 steps and 45 minutes of running time
  (`needs_input` time does not count); beyond that it fails and the talker is told.
- Workers do not survive a daemon restart: their jobs are reported as failed
  on boot, and leftover queued events are drained.
- A worker that fails to start or ends a turn with an error fails its job,
  even if the failure happened before `start_job` linked the worker to the job.
- Messages to a worker (`message_job`) are delivered at its next turn boundary;
  an answer to `ask_user` is delivered at once.

## UI

Simple mode shows only messages, approvals and errors, plus one status line
above the composer (status text and a timer since the job started; cleared
when the result arrives) and reply chips under the latest talker message.
Detailed mode adds every tool call, job cards with each step's inputs and
outputs, and the talker's own tool calls. See the approved plan for the full
visual spec.
