# Cindro memory vision (user decision E00.06, 2026-11-29)

This is the user's complete answer to E00.06 and the binding vision for Cindro's memory system. It extends directions 011 (layered memory), 012 (engineering memory), 013 (skills), 030 (search) and 032 (knowledge graph) in [CINDRO_PLAN.md](CINDRO_PLAN.md). The user wants all four basic options (remembers me across chats, project notes like CLAUDE.md, auto-summarizing long chats, dreaming/cleanup) and much more. Do not reduce it to those four. Implementation: [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) epics E16, E28, E29, E36, E37, E40 (plus E24 for the MCP gateway and E09 for permanent rules).

## 1. Persistent memory independent of the model

Cindro itself owns the memory system. Memory persists across conversations, devices, restarts, and changes between Claude, Codex, local models, and other supported providers.

Each permanent bot has its own identity, private memory, conversation history, responsibilities, learned knowledge, and objectives. Bots also have access to relevant shared memories based on their permissions.

The executive agent maintains an understanding of the user's life, responsibilities, preferences, projects, deadlines, and goals.

## 2. Multiple memory layers

Four main memory layers:

- **Working memory:** current conversation, active tasks, recent tool results, plans, and immediate context.
- **Episodic memory:** previous conversations, experiences, decisions, completed tasks, mistakes, and historical events.
- **Semantic memory:** long-term facts about the user, their projects, preferences, responsibilities, relationships, and established knowledge.
- **Procedural memory:** learned workflows, skills, project instructions, debugging methods, and successful approaches.

Do not treat everything as one giant collection of text memories. Each layer serves a different purpose.

## 3. Token-aware context compiler

A Claude-inspired context management system that intelligently selects what information the model needs. Research Claude Code's memory, token management, auto memory, context compaction, and context engineering approaches.

Cindro should:

- Track or conservatively estimate model-specific token usage.
- Retrieve relevant memories before each model turn.
- Prioritize important instructions, current objectives, and relevant knowledge.
- Automatically summarize older conversations when necessary.
- Preserve important decisions, constraints, unfinished work, and evidence references during compaction.
- Avoid repeatedly injecting entire conversation histories or all stored memories.
- Retrieve original information when summaries are insufficient.
- Support different context windows and provider capabilities.

The goal is better memory while reducing unnecessary token consumption, not simply increasing the context size.

## 4. Engineering and debugging memory (extremely important)

Whenever Cindro, Claude Code, or Codex investigates a problem, it automatically preserves useful engineering discoveries. Remember:

- Bugs and their symptoms.
- Root causes.
- Edge cases discovered during development.
- Race conditions and architectural limitations.
- What files, classes, functions, or systems to investigate.
- Failed approaches and why they failed.
- Successful fixes and why they worked.
- Regression tests and verification procedures.
- Relevant commits, PRs, issues, logs, and source references.
- Unresolved problems and suspected issues.
- Corrections the user makes when an agent gets something wrong.

Engineering memories are scoped to the relevant repository, project, subsystem, environment, and code revision. Before another coding agent begins work, Cindro automatically retrieves relevant previous discoveries and provides a compact context package.

Example: if an agent previously discovered an important collision edge case in Voidcraft Prime, future agents working on collision know to check that edge case and test for regressions without the user repeatedly telling them.

Distinguish verified findings from hypotheses. Old findings must be revalidated when the relevant code changes. Never claim something was tested when it was not.

## 5. Automatic memory dreaming and consolidation

Agents learn even when the user is not interacting with them. Background consolidation can:

- Extract useful knowledge from previous conversations and completed tasks.
- Merge duplicate memories.
- Identify outdated information and contradictions.
- Organize related discoveries.
- Summarize older experiences.
- Extract lessons from successful and failed work.
- Identify repeated workflows that could become skills.
- Connect relevant knowledge between authorized agents and projects.

Dreaming runs through scheduled or event-driven background jobs with configurable model and token budgets. It must not silently overwrite explicit user preferences, permanent security rules, or verified facts with model-generated assumptions.

## 6. Shared memory with Claude Code and Codex

Cindro, Claude Code, and Codex participate in the same authorized knowledge ecosystem through the unified MCP gateway.

When Claude Code discovers something useful on the laptop, Cindro captures and remembers it. When Cindro learns something relevant, Claude Code can retrieve that knowledge through MCP or receive it when a session starts. Use supported session events, hooks, task-completion reports, and structured memory tools.

Claude Code remains laptop-only. Cindro's memory remains authoritative on the server.

Support project-specific CLAUDE.md, AGENTS.md, provider-compatible project instructions, and shared skills without blindly copying all private memories into every project.

## 7. Shared skill ecosystem

Skills are part of procedural memory but have their own management system. Cindro and Claude Code automatically synchronize compatible SKILL.md skills and their supporting files. Agents can create, modify, discover, test, and reuse skills, with version history, permissions, validation, conflict handling, and rollback.

A repeated successful debugging procedure can become a skill, while a specific project bug or architectural fact belongs in engineering memory. Do not automatically execute untrusted imported skill scripts.

## 8. Living knowledge graph

Cindro understands relationships between information instead of only storing isolated facts. It connects people, classes, projects, competitions, repositories, VMs, servers, agents, deadlines, tasks, skills, and documents.

Example: a particular VM hosts a CI runner, the runner supports a business project, and the project has an upcoming deadline.

This improves proactive decision-making, dependency awareness, cross-agent communication, and relevant memory retrieval. Use structured relationships with source references, confidence, timestamps, and permission boundaries.

## 9. Intelligent retrieval and global search

Hybrid retrieval: full-text search, optional local embeddings, semantic search, metadata filtering, relevance ranking, and graph relationships where useful. Build on Cindro's existing SQLite/FTS5 and MemoryProvider architecture where practical; inspect the actual implementation before deciding whether additional databases are necessary. No unnecessarily complicated memory architecture that consumes more tokens than it saves.

Global search across authorized memories, conversations, engineering findings, skills, coding sessions, tasks, files, and connected services.

## 10. Memory management UI

A genuinely good memory interface consistent with the new Cindro design. The user can:

- See what each bot remembers.
- Browse shared and private memories.
- Search and filter memories.
- Edit, correct, pin, and delete memories.
- View original sources and supporting evidence.
- Inspect engineering discoveries and known edge cases.
- Explore the knowledge graph.
- See which memories were retrieved for a conversation.
- View context usage and compaction history.
- Configure dreaming schedules, models, and budgets.
- Control which information can be shared between agents.

Keep the default interface clean, with advanced technical details available when requested.

## 11. Security and permanent rules

Memory respects agent identities, project boundaries, MCP permissions, and trust domains. School agents do not automatically access business information. Temporary workers receive only the information necessary for their assigned tasks.

Passwords, OAuth tokens, and raw credentials never become ordinary memories. Permanent security rules are stored separately as enforceable policies; memory dreaming and model-generated suggestions can never override them.

Support provenance, confidence, correction history, retention, deletion, and removal of associated search indexes and derived memories.

## 12. Implementation requirements

This is a full persistent memory architecture, not just Claude-style chat summaries or a CLAUDE.md file. Review what Cindro already implements, reuse working infrastructure, identify gaps, and create detailed implementation issues covering storage, retrieval, compaction, dreaming, engineering memory, shared MCP access, skill synchronization, knowledge graphs, UI, security, migration, performance, and testing.

Test memory persistence across devices, conversations, server restarts, and model changes. Test permission isolation, accurate retrieval, outdated information, compaction, deletion, and engineering regression prevention.

The ultimate goal: Cindro and its agents become more knowledgeable and effective over time without wasting tokens or repeatedly rediscovering things they already learned.
