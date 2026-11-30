# Cindro memory (E16 layered memory v1)

Cindro owns the memory. It persists across conversations, devices, restarts and
model changes, and lives in one SQLite file on the server (`jarvis.db`).

## Layers

| Layer | Store | What's in it | Budget share |
|---|---|---|---|
| **Working** | live daemon state | the session goal, the executive's life model, the active personal mode | 25% |
| **Episodic** | `memory_episodes` | finished turns, tasks, decisions (with evidence), mistakes, model handoffs | 15% |
| **Semantic** | `memories` (kinds fact, preference, person, project, responsibility, deadline, goal) | long-term facts | 35% |
| **Procedural** | `memories` (kinds procedure, engineering, instruction) + skills | how things are done here, plus engineering findings (verified or hypothesis) | 25% |

Each memory has:
- **kind** and **domain** (personal, school, business, or "" for general)
- **owner** (a bot, or "" for the user) and **shared**
- **pinned**, **provenance** and **confidence**
- **evidence** and **source**
- **revisions**: a correction *supersedes* the old fact, which stays in history

## Who sees what

Identity comes from the **session row**: the session's bot and that bot's trust domain. Request params are never trusted for this.

- **The user's own chats and the executive** read every domain.
- **A specialist** reads general memories plus its own domain. A school bot never sees business rows.
- **A bot's private memory** is visible only to that bot, unless it shares it.
- **An agent call that names no real session** gets general and personal memories only.
- **Passwords, tokens and keys** are refused on every write path, including the review queue.
- **Never-store phrases** are refused too (Memory → Settings).

## Per turn

The **context compiler** builds one bounded block for each turn:
- **Order:** pinned items first, then the best match per layer.
- **Budget:** set from the model's context window. A smaller model gets a smaller block.
- **No repeats:** it skips what this brain thread already received.
- **Records:** every injected item is written to `memory_usage` with its reason ("Why did it know that?" in the chat's CONTEXT chip).
- **API brains:** they keep the rules in the system message. They rebuild the conversation from the transcript after a restart, and they compact by the contract described in [MEMORY_RESEARCH.md](redesign/MEMORY_RESEARCH.md).

## Switching models

`session.switch_brain {session_id, brain, model}` builds a handoff package and sends it on the next turn. The package has:
- the goal and the open tasks
- the decisions, constraints and unfinished items from the whole history
- the latest turns

The new brain also gets the memories again, under a new injection epoch.

## Claude Code and Codex on the laptop

Laptop sessions reach Cindro through the MCP gateway (the computer-use tool server), using these tools:

| Tool | What it does |
|---|---|
| `session_context(project)` | Call it at the start of a session. It returns the project notes and engineering findings for that project. It never includes private or personal memories. |
| `memory_capture(text, project, kind="engineering", verified, evidence, source)` | Hands Cindro what was learned. It is deduplicated, stored with provenance `claude_code` / `codex` and lower confidence unless verified, and becomes recallable in Cindro straight away. |
| `recall(query, kind="engineering")` | Check before touching code you've worked on. |
| `memory_correct(id, text)` | Fix a finding that turned out wrong. |

A generated `CLAUDE.md` / `AGENTS.md` section comes from `memory.project_instructions {project}`. It returns markdown between `<!-- cindro:memory:begin -->` and `<!-- cindro:memory:end -->`, so a hook or script can replace just that block.

**Shipped hook:** `packaging/claude-code/cindro_memory_hook.py`. It needs only Python 3, no venv.

| Command | What it does |
|---|---|
| `session-start` | The Claude Code SessionStart hook. It prints the repo's project memory as `additionalContext`. The project is the git top-level folder name, or `$CINDRO_PROJECT`. |
| `instructions --file CLAUDE.md` | Writes or refreshes the generated block in place. Everything outside the markers is kept, and running it twice changes nothing. |
| `capture "…" [--verified] [--project X]` | Hands Cindro a finding. |

Connection:
- **URL:** `$CINDRO_CONTROL_WS` for a remote cindro-core, otherwise the local daemon.
- **Token:** the restricted engine token, from `$JARVIS_CONTROL_TOKEN` or `~/.config/jarvis/control_token`.
- **Failure:** a down daemon never blocks the session; the hook prints nothing and exits 0.

Install by adding this to `~/.claude/settings.json`:

```json
{"hooks": {"SessionStart": [{"hooks": [{"type": "command",
  "command": "python3 /path/to/cindro_memory_hook.py session-start"}]}]}}
```

`scripts/claude_hook_smoke.py` checks all of this against a live jarvisd.

## Acceptance on a live server

`scripts/memory_smoke.py` runs the whole suite against an already running jarvisd, for example the real cindro-core:

```bash
env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/memory_smoke.py \
  --live ws://cindro-core:8795 --live-device ws://cindro-core:8796 \
  --admin-token "$(cat ~/.config/jarvis/admin/admin_token)" --engine-token "$(cat ~/.config/jarvis/control_token)" \
  --restart-cmd "ssh cindro-core systemctl --user restart jarvisd"
```

- **It writes real test data:** memories, a "Sage" bot, and a few sessions with tiny real model turns.
- **Restart checks:** without `--restart-cmd` they report SKIP.

## RPCs (Contract A, also on the phone's device channel)

These calls are reachable from both the desktop and the phone:
- **Read and write:** `memory.add` (kind, domain, private, evidence, verified), `memory.edit`, `memory.supersede`, `memory.revisions`, `memory.remove` (cascade: index, links, embeddings, usage, revisions, earlier versions, derived memories)
- **Curation (user only):** `memory.pin`, `memory.share`
- **Browsing and history:** `memory.search`, `memory.list` (kind/owner/provenance filters), `memory.get`, `memory.expand`, `memory.timeline`, `memory.usage`, `memory.compactions`, `history.expand`
- **Life model, project context and capture:** `memory.life`, `memory.life.set`, `memory.session_context`, `memory.project_instructions`, `memory.capture`, `memory.bots`
- **Settings and export:** `memory.settings.get`, `memory.settings.set` (embeddings, retention_days, never_store), `memory.export`
- **Context and model switching:** `context.budget`, `session.switch_brain`

**Retention:** `retention_days` only expires machine-captured memories (auto, model, dream, claude_code, codex). What you said and what you pinned stay until you delete them.
