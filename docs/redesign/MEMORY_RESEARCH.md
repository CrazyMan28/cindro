# Memory research + benchmarks (E16.27)

The context compiler's budgets and retrieval choices come from these notes and
numbers. **Honesty note:** the research below summarises how Claude Code and
related tools manage memory and context, as of this writing. It was not
re-verified against live docs in this session. Re-check before relying on a
specific behaviour, because those products change quickly.

## What the reference tools do

| Idea | In Claude Code / the Claude API | What Cindro took |
|---|---|---|
| **Project instructions** | `CLAUDE.md` files are loaded hierarchically (user, project, local) at session start, with `@file` imports. | Generated project sections from *scoped project memory only* (`memory.project_instructions`, between `cindro:memory` markers). Private and personal memories never go into a project file. |
| **Auto memory** | The agent writes durable notes for itself as it works, and they are re-read later. | `memory_capture` (Claude Code / Codex → Cindro) and `remember(kind=…)`. Engineering findings carry `verified` and `evidence`. |
| **Compaction** | When the window fills, the conversation is summarised (auto-compact, or `/compact` with focus instructions). | A **compaction contract**: decisions, constraints, unfinished work and evidence refs are kept *verbatim*, and only the rest becomes a gist. Every compaction is recorded per session. |
| **Context editing** | Stale tool results are cleared out of the window. | Already in ApiBrain (tool-image pruning). History is always recoverable with `history_expand`. |
| **Just-in-time retrieval** | Keep light references in context and pull details on demand with tools. | Every block says "ask memory_expand / history_expand for the originals". The compiler injects one line per memory, not documents. |
| **Don't re-send** | The prompt cache only helps when the prefix is stable. Re-injecting everything every turn defeats it and costs tokens. | `memory_usage` per (session, brain epoch). Turn N+1 carries only memories this brain thread hasn't seen. Goal, mode and life items are the explicit exceptions. |

## Benchmarks (from `memory_layers_test`, run in ctest)

| Benchmark | Setup | Result |
|---|---|---|
| **Tokens per turn** (E16.26) | 240 memories + a 40-message history. Naive = all memories + the full history every turn. Compiled = what the compiler injects for the turn, with a 200k-window budget. | naive **6271** tokens, compiled **287** (4.6%). The needed fact (`detail number 147`) was recalled. |
| **Recall@5** (E16.12) | 8 target memories + 48 distractors. Queries have typos ("colision", "chemestry") and inflections ("deploying", "invoices parsing"). | FTS5-only **7/8**, hybrid (FTS5 + hashed-trigram embeddings, reciprocal-rank fusion) **8/8**. |

Re-run with:

```bash
ctest --test-dir build -R memory_layers_test --output-on-failure
```

The `BENCH` lines print the numbers.

### On real sessions (E16.26)

`memory_bench` replays real Claude Code transcripts. The run below used the 44 sessions in this build's container: one long main session plus its sub-agent sessions. It prints numbers only, never content. Per assistant turn:
- **naive** re-sends the whole earlier history.
- **compiled** is what Cindro's ApiBrain sends: the compaction-contract digest of everything older than the last 8 messages, plus those 8 messages verbatim.
- **Identifier recall** is the share of exact identifiers (file paths, `#issue` numbers, URLs) from the compacted part that are still present *verbatim* in the compiled context.

| | Result |
|---|---|
| Sessions / sampled turns | 40 with enough turns / 6979 turns |
| Total tokens, naive vs compiled | 516,176,115 vs 3,824,792 (**0.7%**) |
| Median per-session compiled/naive | **10.3%** |
| Median verbatim identifier recall | **89.6%** (p25 60.2%, worst 5.9%) |

How to read the recall numbers:
- **Typical sessions (100–800 messages):** they keep 80–100% of identifiers verbatim.
- **Very long sessions:** recall falls (31% at 787 messages, 6% at 5560). The digest caps evidence at the newest 40 references by design, to stay bounded.
- **Nothing is lost:** every dropped identifier is still exact through `history_expand`, which the digest header advertises. "Equal recall" therefore holds with one tool call. Verbatim recall does not hold for very long sessions.
- **Possible improvement:** keep identifiers that the current turn mentions. That is retrieval-time selection, not a bigger digest.

Re-run on any transcripts:

```bash
build/core/memory_bench ~/.claude/projects/*/*.jsonl
```

**Not yet benchmarked:**
- **Neural embeddings.** The `Embedder` interface takes one, but none is bundled: no model download, and it must run on a non-AVX CPU (see DECISIONS).
- **Real-tokenizer error of the estimator.** The meter switches to the provider's reported `input_tokens` as soon as a turn reports usage, so the estimate only matters before the first reply.

## Budgets chosen from this

- **Total memory block:** 2.5% of the model's window, clamped to 300–6000 tokens.
  - An 8k local model gets 300.
  - Claude (200k) gets 5000.
  - Codex (272k) and 1M windows cap at 6000. Past that, more memory cost more than it saved in the benchmark, since recall was already complete at a few hundred tokens.
- **Layer shares:** working 25%, semantic 35%, procedural 25%, episodic 15%. Windows of 16k or less shift to working 40% and episodic 10%. Unused share flows to the next layer.
- **Embeddings:** off by default. It's a Settings toggle (Memory → Settings). The hashed embedder is pure C++, ~0.1 ms per memory, and needs no download.
