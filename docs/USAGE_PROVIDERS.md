# What each provider reports vs what Cindro estimates (E14.10)

The usage ledger (`usage.db`, `usage.*` RPCs) labels every row:
- **reported:** the provider said it.
- **estimated:** Cindro computed it.
- **unavailable:** nothing usable was reported.

The admission controller trusts only reported rate limits. Estimates drive budgets, never hard stops on the user's own work.

| Provider (profile `provider`) | Tokens per turn | Rate limit / reset | Cost | Notes |
|---|---|---|---|---|
| `codex` (Codex CLI, `codex exec`) | **reported**: `turn.completed.usage` (input, cached input, output) | not in the exec stream | subscription: 0 (budget = tokens) | Effort: `model_reasoning_effort` |
| `chatgpt` (official `codex app-server`) | **reported**: `thread/tokenUsage/updated` (last + total, cached, reasoning) | **reported**: `account/rateLimits/updated` (primary/secondary window, `usedPercent`, `resetsAt`). Also `account/rateLimits/read` | subscription: 0 | A limit at 100 % defers background work until `resetsAt` |
| `server_claude` (pinned Claude Code 2.1.112 on cindro-core) | **reported**: `result.usage` | **reported**: `rate_limit_event` (`status`, `resetsAt`, `rateLimitType` five_hour / weekly) | subscription: 0 | Concurrency capped (`capacity.provider_caps.server_claude`, default 2) |
| `claude` (the laptop's current Claude Code) | **reported**: as above, when the laptop streams it | **reported**: as above | subscription: 0 | Models and sign-in come from the laptop's heartbeat (`claude_models`, `claude_auth`), never from server credentials |
| `api:anthropic` | **reported**: `usage` | HTTP 429 + `retry-after` only (no window) | **estimated**: list price per 1M tokens | Tool loop supported |
| `api:openai`, `api:mistral` | **reported**: `usage` (OpenAI-compatible) | 429 + headers only | **estimated** | Tool loop supported |
| `api:gemini` | **reported** when present | 429 only | **estimated** | Chat-only: needs `chat_only` |
| any brain that reports nothing | **estimated**: ~4 characters per token from the turn's text | **unavailable** | **estimated** | Shown as estimated in the Intelligence Resource Center |

## How limits apply (the AdmissionController)

- **Interactive** work (you typing) may use every slot. **Background** work (queue, schedules) may never take the last `reserved_interactive` slot.
- A **reported** rate limit defers background work for that provider only. Expired **auth** defers all of that provider's work and nothing else.
- **Budgets:** `capacity.agent_budgets[bot]` is tokens per day. Urgent and security work is exempt.
- **Fallbacks:** only the profile's explicit `fallback` list, profiles you created, is ever used. There is no automatic paid fallback, and the security judge never falls back (a judge failure means ask).

## Security judge connection

Open **Settings → Permissions → Advanced permissions → Security judge** and choose **Check connection**. Core sends a synthetic action to the configured provider and reports the result and time of the last response. Rules still apply during an outage and actions that need the judge require approval.

- For **Anthropic, OpenAI or Gemini**, add the provider key in Settings on the Core connection and choose a model available to that key.
- For **OpenAI-compatible**, use an HTTPS API base URL or a loopback HTTP endpoint on Core. Enter the endpoint's key in the judge form if it requires one. A key saved in this form is scoped to that endpoint.
- For **Codex CLI**, install Codex on Core, make it available on the service user's PATH and sign in as that user.
- For **Claude CLI**, install and sign in to Claude Code on a paired Windows or Linux desktop. Open Cindro on that desktop so it can handle requests.

New profiles start in shadow mode. Evaluate the selected profile with `scripts/judge_eval.py` before requesting promotion.
