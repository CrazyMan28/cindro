# Coding workers: Claude Code, Codex and Cursor on the laptop

Status: Phase 1 in progress (epic E27, GitHub #162). Builds on the talker/worker
jobs in [`TALKER_WORKER.md`](TALKER_WORKER.md) and the device providers in
[`DEVICE_PROVIDERS.md`](DEVICE_PROVIDERS.md).

## What it does

You talk to one bot, the **talker**. For a coding task the talker starts a
coding CLI on your laptop **directly as the job's worker**: Claude Code, Codex
or Cursor. No Cindro bot sits in between. The job record, status line, reply
chips, job cards, Stop and the event queue all work the same as for a Cindro
worker.

The CLIs run on the laptop (Fedora KDE or Windows), never on cindro-core: the
server's CPU cannot run the newest Claude Code, and the laptop is where your
repos and sign-ins are.

```
 you ── talker ── start_job{agent:"claude_code", repo, mode} ──► jobs row (agent, device)
                                                                     │
         Core ── signed invoke coding_start ──► laptop provider ─────┘
                                                  │ spawns claude / codex / cursor-agent
                                                  │ (no shell, allowed folders, worktree per job)
         Core ◄── "event" frames (steps, status, permission, result) ┘
           │
           ├─ job_steps / status line / job.changed  ──► Simple + Detailed UI
           ├─ permission prompt ──► job needs_input (Allow / Deny) ──► coding_allow / coding_deny
           └─ result ──► chat_events{job_result} ──► talker tells you
```

## Talker tools

| Tool | Change |
|---|---|
| `start_job` | New optional `agent` (`cindro`, `claude_code`, `codex`, `cursor`), `repo`, `mode`, `device`, `resume_session`. The CLI choices appear only while a laptop reports them installed and signed in. Without `agent` it starts a Cindro worker as before. |
| `check_job` | Also returns agent, device, session id, mode, worktree and any open permission prompt. |
| `message_job` | For a CLI job, sends the text to the CLI session (`coding_send`). |
| `cancel_job` | For a CLI job, stops the CLI process (`coding_stop`). |
| `list_worker_sessions` | New. Lists coding sessions on the laptop (running and resumable), from the provider's last snapshot. Never calls the device, so it answers instantly. |

**Rule:** the talker only gets tools that answer in a few seconds. Everything
slow or risky (commands, file edits, repo work, long research, approvals) runs
in a worker. Talker tools are labelled `lane: talker` in the gateway (`_meta["cindro/lane"]` in `tools/list`; worker tools say `worker`) and
`scripts/coding_worker_smoke.py` fails if a talker tool can block.

## Modes

| Mode | Claude Code | Codex | Cursor |
|---|---|---|---|
| `plan` (read only) | `--permission-mode plan` | `--sandbox read-only` | `--mode plan`, no `--force` |
| `ask` (default for Claude) | default permissions; every prompt becomes a fingerprint approval | `--sandbox workspace-write` (exec mode has no prompts) | no `--force` (prompts are refused) |
| `edit` (default for Codex/Cursor) | `--permission-mode acceptEdits`, other prompts become approvals | `--sandbox workspace-write` | `--force` limited to the worktree |
| `full` | `--permission-mode bypassPermissions` | `--dangerously-bypass-approvals-and-sandbox` | `--force` |

`full` needs the user's approval when the job starts.

## Laptop provider: environment `coding`

One shared Python package, [`coding-workers/`](../coding-workers/), used by
both the Linux provider host (`cindro-coding-provider`) and the Windows engine
provider. Tools:

| Tool | What it does | Policy |
|---|---|---|
| `coding_agents` | Installed, version, signed in, install method, for each CLI | read |
| `coding_sessions` | Running and resumable sessions | read |
| `coding_start` | Start a session: agent, repo (must be inside an allowed folder), task, mode, model, resume id. Creates a git worktree `cindro/<job>` when the repo is a git checkout. Returns at once. | routine (starting is not risky; the CLI's own prompts are) |
| `coding_send` | Send a message to a session (queued until the current turn ends) | routine |
| `coding_allow` / `coding_deny` | Answer a permission prompt (allow / deny, with optional guidance) | Core only, on the user's own answer |
| `coding_stop` | Interrupt the current turn, or stop the session | routine |
| `coding_install` | Install a CLI (npm or the vendor's installer) | ask |
| `coding_login` | Open the CLI's own sign-in in a terminal on the laptop | ask |

Each adapter turns its CLI's stream into the same events:

- **Claude Code:** one long-lived `claude -p --input-format stream-json
  --output-format stream-json --verbose` process per session, with
  `--session-id`/`--resume`. Permission prompts reach the host over the control
  protocol (`--permission-prompts host`, or `--permission-prompt-tool stdio` on
  older versions) and wait for `coding_allow` / `coding_deny`.
- **Codex:** `codex exec --json` per turn, `codex exec resume <thread>` for
  follow-ups.
- **Cursor:** `cursor-agent -p --output-format stream-json` per turn,
  `--resume <chat>` for follow-ups.

Every adapter parses defensively: unknown lines are kept as raw text, never
fatal, because CLI output formats drift between versions.

### Events (provider protocol 1.1, additive)

After the hello, a provider may send `{"type":"event","event":{...}}` at any
time. Core accepts events only on the current connection, at most 16 KB each and
50 a second, and treats every field as untrusted data. Kinds:

- `agents`: the `coding_agents` snapshot (sent on connect and on change).
- `sessions`: the session list snapshot (on connect and on change).
- `session`: a session started, changed state or ended (`running`, `idle`,
  `waiting`, `done`, `failed`, `stopped`).
- `step` / `step_result`: one tool call of the CLI, with redacted input and
  truncated output.
- `text`: the CLI's message text (latest output).
- `permission`: a permission prompt (tool, input summary, request id).
- `result`: the session's turn finished, with its final message.

Older Cores ignore the frame; older providers never send it.

## Install from setup or Settings

Settings → Devices → your laptop → **Coding agents** shows each CLI as
installed / signed in / missing, with **Install** and **Sign in** buttons. The
setup chat offers the same on the laptop step. Install runs on the laptop:

| CLI | Linux (Fedora) | Windows |
|---|---|---|
| Claude Code | `npm i -g @anthropic-ai/claude-code` (or `curl -fsSL https://claude.ai/install.sh \| bash` without Node) | `npm i -g @anthropic-ai/claude-code` (or `irm https://claude.ai/install.ps1 \| iex`) |
| Codex | `npm i -g @openai/codex` | `npm i -g @openai/codex` |
| Cursor | `curl https://cursor.com/install -fsS \| bash` | `irm 'https://cursor.com/install?win32=true' \| iex` |

Sign-in always happens in the CLI's own login on the laptop (`claude` then
`/login`, `codex login`, `cursor-agent login`); Cindro opens it and never sees
the credentials.

## UI (from the Cindro Redesign mockup)

- **Job card** for a CLI job: terminal icon, title, `session · repo · device ·
  no window` line, a `live` / `laptop off` chip, and the last 3 lines of the
  CLI's activity. Detailed mode adds each step's inputs and outputs.
- **Bot panel → "Coding on your laptop"**: the running sessions as cards with
  `n/cap running`; tapping one opens the big view.
- **Big view**: session tabs, the title line (`Claude Code CLI · repo · worktree
  · Victus laptop · started by the talker`), Stop, the full activity log and a
  "Tell Claude Code something…" input.
- Permission prompts appear on the job card as "<agent> wants to: …" with Allow / Deny, and the
  talker relays them in chat with Allow / Deny reply chips.

## Debugging without the real machines

`infra/coding-workers/` has Docker setups:

- `Dockerfile.fedora`: Fedora 44 with Python, Node and git, running the
  provider host against a Core in another container. `docker compose up` runs
  the whole loop with fake CLIs (`coding-workers/fakes/`), or the real ones when
  you mount your sign-ins.
- `Dockerfile.windows`: Windows Server Core with Python, Node and git for a
  Windows Docker host, plus `compose.windows-vm.yml`, which boots a Windows 11
  VM inside Docker (needs `/dev/kvm`) for debugging the Windows provider from a
  Linux machine.

## Phases

1. **Claude Code end to end, on Fedora and Windows:** provider package, Linux
   provider host and the Windows engine's `coding` environment, Claude adapter,
   event frames, CLI jobs in JobStore, talker tools, permission approvals, job
   card and panel UI, install rows, Docker, smoke test.
2. **Codex and Cursor adapters** (written alongside, verified against the real
   CLIs on the laptop), Android big view.
3. Issue watcher, MCP config pointing laptop CLIs at the gateway, diff and test
   tabs, PTY mode if still wanted.

## Contract for the apps (desktop, Android, web)

Everything below goes over the existing Contract A control WebSocket (desktop, web) and the
Contract C device WebSocket (Android); the `jobs.*`/`coding.*` methods are routed on both.

### Job JSON (`job.changed` event, `jobs.list`, `jobs.get`)

A CLI coding job is an ordinary job plus these fields (absent on in-daemon worker jobs):

| field | meaning |
|---|---|
| `agent` | `claude_code` \| `codex` \| `cursor` |
| `agent_label` | `Claude Code` \| `Codex` \| `Cursor` |
| `device_id`, `device_name` | the laptop it runs on |
| `device_online` | bool: false → show the "laptop off" chip instead of "live" |
| `external_session` | the laptop's coding session id (`cs_…`) |
| `mode` | `plan` \| `ask` \| `edit` \| `full` |
| `repo`, `worktree` | folder it works in and its git worktree |
| `tail` | array of at most 3 strings: the latest terminal lines (card preview) |
| `permission` | present while the CLI waits for an OK: `{"summary": "...", "tool": "..."}`; state is `needs_input` and `question`/`options` (`["Allow","Deny"]`) are set too |

`jobs.get` `steps` is the full terminal log: each step is `{seq, tool, status, args, output, ok, started, ended}`.
`tool == "message"` is the agent's prose (`output` holds the text); `tool == "user"` is a message the
user or talker sent to the CLI (`output` holds it); every other step is a tool use
(`status` is a one-line summary like `Bash: npm test`, `args` the input, `output` the result).
Simple mode shows only `status`/messages; Detailed mode shows `args` and `output` too.

### RPCs

| method | params | result |
|---|---|---|
| `coding.agents` | – | `{"devices":[{"device_id","name","online","shared","agents":[{"agent","label","installed","version","signed_in","install"}],"sessions":[{"id","agent","repo","state","title","mode","job_id","updated","tail":[...]}]}],"bots":[{"id","name"}]}`. `shared` is whether any bot may code on that computer (an older Core omits it: treat as unknown, not as no); `bots` lists the user's bots for the "choose which bots may" picker. |
| `jobs.respond` | `{"id": job_id, "allow": bool, "message"?: str}` | `{"sent": true}` — answers the open permission prompt (the job card's Allow / Deny) |
| `jobs.message` | `{"id": job_id, "text": str}` | `{"sent": true}` — the big view's composer ("Tell Claude Code something…") |
| `jobs.cancel` | `{"id": job_id}` | existing; also stops the CLI on the laptop. Replies `{cancelled, id, state}`; `cancelled: false` when the job had already ended, and then it leaves a laptop session that a newer job resumed alone |
| `coding.install` / `coding.login` | `{"device_id", "agent"}` | `{"started": true, "device_id", "agent", "action": "<action id>", "approval_id"?}` — Install / Sign in for any online, shared laptop (Settings, the in-chat coding setup card, the phone). `approval_id` is set when policy waits for the user's OK; the row shows that approval card inline. Core runs the laptop's `coding_install` / `coding_login` as a bot that laptop's coding is shared with (the executive first, else the oldest; never a bot mid-turn). The click gets its own one-off signed task with fixed words ("Install <agent> on computer <device_id> (the user pressed Install …)") — never the laptop-supplied name, never the conversation's task — and the bot's earlier task is restored when the call ends. Each call writes an audit line naming the human caller (`admin` or `device:<id>`). Errors: `offline`, `not_shared` ("Bots can't code on <name> yet. Choose which bots may."), `busy`, `not_found`, `bad_request`. The user's apps only: the desktop control socket and, deliberately, the phone socket at the `action` tier (the approval card is where the fingerprint is asked); the engine token and the gateway are refused. |

### Events

- `job.changed` — as today, with the fields above.
- `coding.changed` `{"device_id"}` — a laptop's agents or sessions changed: re-read `coding.agents`.
- `coding.install` `{"device_id","agent","state":"running"|"done"|"failed","message"?,"action"?,"approval_id"?}` — install progress
  when an install was started on the laptop through Core. `action` is `"login"` for a sign-in started with
  `coding.login` (Core reports `done` once the laptop opened it); absent or `"install"` otherwise.
  `approval_id` names the approval card Core waits for before the laptop is called; it is sent as soon as
  the card exists, including when a security reviewer creates it later. `message` is redacted, one line.
- `chat_card` with `card_type: "coding_setup"` `{need: "share"|"install"|"login", device_id?, device_name?, agent?, purpose}`
  — when a bot can't start a coding job (no shared computer, the agent missing or signed out), Core puts this card
  in the chat and tells the bot to point at it in one line. Desktop renders it as the Coding agents list narrowed
  to that computer, with the real buttons (Let bots code / Install / Sign in).

### Installing a CLI from Settings (desktop on the laptop)

Every online laptop's rows get Install / Sign in. On a Linux laptop with the local helper, THIS
laptop installs and signs in locally: `cindro-coding-provider install <agent>` (streams its progress
lines; exit 0 = done) and `cindro-coding-provider login <agent>` (opens the CLI's own sign-in in a
terminal). Every other laptop, and this PC on Windows, goes through Core (`coding.install` /
`coding.login`) with progress from `coding.install` events. An offline laptop says "Offline — turn on
Cindro on <name>". The page never shows terminal instructions. Afterwards it refreshes
`coding.agents`. On Windows, when this PC's coding is not shared yet, the page shows "Let bots code on
this PC" with the folders and bots inline (the same `windowsProviderSetup` call as WindowsSharing,
keeping what the PC already shares; bots come from Core's grants, never pre-ticked). An unshared online
laptop gets an inline bot picker (`devices.lend.set` + `grants.set_agent`), and Install / Sign in stay hidden
until it is shared. Failures read "Couldn't install <agent> on <name>. Try again." with the raw text behind
Details. On Android each row has Install / Sign in (an online, shared laptop), the approval card inline while
Core waits, progress, and Try again with Details; an unshared laptop says to choose bots in Cindro on that
computer. The first-run setup offers the same rows as one optional step.

On Linux the same page has **Coding on this laptop**: the on/off switch and the shared folders,
through `cindro-coding-provider status --json`, `folders add|remove <path>` and
`sharing on|off` (`Bridge::codingProviderCommand` runs only those). The running provider reads
its config on every call, so a change applies to the next call with a new permission revision.
The Windows edition shares coding folders through WindowsSharing instead.

## Security and policy (as built)

- **Only Core calls `coding_*`.** The `coding` environment is left out of every model-facing device
  catalog (flat `<device>__` tools, `remote__list_devices`/`list_tools`), and `callRemoteDevice`
  refuses it unless Core itself is making the call. A model reaches the CLIs only through the
  talker's `start_job{agent}`, `message_job`, `cancel_job`, `check_job` and `list_worker_sessions`.
- **Every laptop call is a normal Action** under the talker bot's device grant
  (`grants.set_agent{group:"device.<id>"}`), the device's lending (`provider_environments.coding`
  `on`/`ask`), the approved manifest pin and policy. `coding.*` is in the `claude` policy group;
  agents/sessions/start/send/stop/allow/deny are routine, install/login are mutations.
- **Policy mode.** In **Ask** mode, `R-ask-device` makes every device call ask (so starting,
  messaging or stopping a CLI shows an approval card). In **Auto** / **Run Everything**, the coding
  provider attests local consent (`localConsentEnforced`: sharing switch, folders confined to the
  shared roots, the CLI's own permission prompts) and routine coding operations run without a card.
- **Permission prompts need the user's own answer.** Core keeps the open prompt per job. The job
  card's Allow / Deny (`jobs.respond`, the user's client) answers it directly. When the talker
  relays an answer with `message_job`, Core accepts **allow** only if a user message reached the
  talker after the prompt was raised; anything that is not an explicit allow is sent as a deny
  with the user's words as guidance.
- **Events are untrusted.** Core accepts `event` frames only on the current connection of a
  provider whose report has a `coding` environment, drops frames over 16 KB or over 50/s, redacts
  and bounds every string, and only maps events onto jobs that belong to that same laptop.
- **Limits.** A CLI job's wall-clock budget is 4 hours (needs_input time excluded); there is no
  200-step cap for CLI jobs (the laptop runs the work). Laptop offline → the job stays running with
  the status "Laptop offline: waiting for it to come back"; a session that is gone or stopped after
  a provider restart fails the job with a `resume_session` hint.

## Verification

- `coding-workers/tests` (adapters, sessions, environment against the fake CLIs).
- `core/tests/job_store_test.cpp` (CLI job columns, migration step 3, lookups).
- `scripts/coding_worker_smoke.py --jarvisd build/daemon/jarvisd`: a real jarvisd plus the coding
  provider with the fake CLIs. Covers pairing → approve → grant → lend, `list_worker_sessions`,
  Claude Code with a permission prompt (the talker can't allow it; the job card can), resume,
  Codex, Cursor, `message_job`, `check_job`, `cancel_job` stopping the CLI, laptop offline, a repo
  outside the shared folders, and that no model catalog offers `coding_*`. Every talker tool call
  must return in under 5 s (the few-seconds rule).
