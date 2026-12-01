# The team: bots, inboxes, memory, permissions (E13.13)

How the executive, specialists and workers fit together on cindro-core. This doc was written before the E13 build issues, and those issues follow it. Decisions it relies on: [DECISIONS.md](DECISIONS.md) (E00.04 brains, E00.05 folders, E00.06 memory → [MEMORY_VISION.md](MEMORY_VISION.md)).

## 1. Who is who

| Kind | How many | Created by | Lives | Visible in |
|---|---|---|---|---|
| **Executive** ("Cindro") | exactly one, id `exec` | the daemon at first start | forever (cannot be archived) | roster, top |
| **Specialist** | any number | the executive proposes, **the user approves with a fingerprint**; or the user creates one directly | until the user archives it | roster |
| **Worker** | temporary | a specialist (or the executive) dispatches one for one task | until its task finishes, then archived automatically | Detailed view only (never the roster) |

- **No recursive promotion.** A worker can't create workers or specialists, and it can't be promoted into a specialist. A specialist can create workers only.
- **Worker depth is 1.** A worker's session can't dispatch another agent.
- **Per-parent concurrency cap:** 3 workers by default (`team.worker_cap`).

## 2. Identity

Every bot has a stable **id** (`b_` + 16 hex chars, or `exec`). Everything links to the id, never to the name:

- sessions (`session_bots.agent_id`)
- memory scope
- inbox messages
- schedules
- grants and trust domain

So renaming a bot keeps its history, memory and grants. The old `AGENT.md` slug stays as an alias for the system prompt.

The identity fields are:
- name, body (face spec id), colour, personality (one line), kind and parent (for workers)
- memory scope (`bot:<id>`), workspace root, profile ref (E14), trust domain (E11)
- **stage** (`observe` | `supervised` | `trusted`)

`bots.list` returns the face spec and live state of each bot, so every surface draws the same face.

On the server (`role=server`), agents are **not** mirrored into `~/.claude/agents`. The server's Claude CLI is not the user's laptop CLI.

## 3. Stages (until E38's stage store)

- **New bots start in `supervised`.** The user may pick `observe` instead.
  - **observe:** the bot may suggest, but every mutation is denied.
  - **supervised:** every mutation asks (rule `STAGE-SUPERVISED`).
  - **trusted:** the normal policy applies.
- Only the user can raise a bot's stage, with a fingerprint approval.
- So a new bot can't write anything on day one without an approval.
- The engine takes the stage from the bot's row, never from the caller.

## 4. Standing sessions

- Every permanent bot (executive and specialists) has **one canonical chat**, its standing session.
- The user can message any specialist directly there.
- Schedules that target a bot (E15.04) deliver into that same session.
- Workers have no standing session. Their task session is their only one.

## 5. Inboxes (agent-to-agent and durable wakes)

`agent_messages` columns:

| Column | Meaning |
|---|---|
| `id` | message id |
| `to_agent` / `to_session` | the recipient |
| `from` | the sender |
| `thread` | the conversation thread |
| `kind` | Ordinary message, task request, clarification, status, escalation, deferral or result |
| `body` | the message text |
| `task_id` | Optional task known to the sender or recipient |
| `wake` | Quiet, normal or urgent delivery preference |
| `dedupe_key` (UNIQUE) | blocks duplicate sends |
| `state` | `queued`, `dispatching`, `delivered`, `acked` or `held` |

How delivery works:
- Core batches actionable messages for the recipient at an idle turn boundary. The
  permanent conversation displays attributed teammate messages with stable IDs.
  Provider input carries sender, thread and task provenance separately from the
  body. A teammate message carries no user approval or additional permissions.
- A durable claim records each dispatch before the provider starts. Successful
  turns and explicit acknowledgements finish the claim. Interrupted deliveries
  can retry with backoff and the same event ID. After repeated failures, the
  message remains visible in the inbox for manual inspection.
- Quiet messages remain available without a model turn. Urgency changes delivery
  order. Bot-originated messages still respect quiet hours, mode and admission
  limits. Sender and thread limits bound recursive message chains.
- Subagent wakes ("[SUBAGENT DONE]") and held follow-up turns are persisted the same way. A restart no longer drops them.

**Who may message whom.** An agent may message:
- its parent
- its own workers
- the executive
- any agent it has an `agent_links` row with (the user creates links)

Unlinked specialists cannot message each other. Trust domains and current bot
status also apply. A reply must reference an existing thread between the two
participants. A user can address any active bot.

**Escalations** always go to the executive and are also shown to the user.

## 6. Priority and deferral

- `priority_holds(requester, target, scope, until, reason)` records "the user's interactive work on X takes priority until T".
- An agent whose work conflicts with a hold defers. It gets a `deferral` message, and the holder gets a matching `status`, so both bots see the deferral.

## 7. Memory: private vs shared

- **Each bot's memories are private by default:** memory scope `bot:<id>`.
- **Shared memory** is scope `shared:<domain>`. A bot reads it only if its trust domain matches, or a link grants it. The executive reads all shared memory in the domains it is part of.
- **Workers** read their parent's private memory **read-only**. A worker's writes go to its parent's scope, marked with `provenance=worker:<id>`. They are never shared.
- **The executive's "life model"** (responsibilities, preferences, projects, deadlines) is semantic memory in `shared:personal`.
- Credentials never become memories (E16.20).

## 8. Permissions bots inherit

- A worker's grants are its parent's grants ∩ the task scope (E08.06). Its stage is its parent's stage, never higher.
- A specialist's grants are its own (the Policy Studio matrix row). It inherits nothing from the executive.
- **The executive has no blanket power.** It uses its own matrix row, the same as any other bot.
- The trust domain is per bot. Crossing domains is denied by default (E11.01).

## 9. Schedules, notifications and budgets

- **Schedules** target a bot (`schedule.bot_id`) and run in its standing session under a signed `schedule` intent. They are unattended (E09.01).
- **Notifications** come from a bot. The NotificationRouter (E15.05) applies urgency, aggregation and quiet modes (E17) per bot, and child, worker or schedule sessions never push "task done" individually.
- **Budgets** (E14) are per bot. A worker spends from its parent's budget, and the usage controller keeps capacity reserved for interactive work.
- **When a bot is archived:** its schedules pause, its standing session closes, its memories stay (searchable, read-only), and its grants are revoked.
