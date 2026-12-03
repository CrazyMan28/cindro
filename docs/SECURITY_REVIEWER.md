# Security reviewer and natural-language rules

Security & Permissions uses the existing Core `PolicyEngine`, `PolicyStore`,
`ConstitutionStore`, signed intent envelopes and approval registry. It does not
add another permission database. Resource access remains separate from approval
mode: an AI verdict or an allow rule cannot grant a repository, device, browser,
folder or integration that the executor has not independently authorized.

## Configure and activate

1. Open **Settings → Security & Permissions** and choose **Auto-review**.
2. Select the independent reviewer's provider and model. Add the API credential
   for an HTTP provider, or complete the applicable CLI sign-in.
3. Save and **Test connection**. A valid response verifies connectivity; it does
   not activate automatic decisions.
4. **Run safety evaluation**. Core runs its compiled baseline cases through the
   actual configured provider against a fixed baseline, without mixing in unrelated
   user rules. This works in a packaged installation without a
   source checkout or `judge_eval.py`.
5. Inspect the results, then **Review and activate**. Activation requires the
   existing action-bound, signed administrator approval (paired approver or the
   existing recovery PIN workflow). Changing the profile invalidates its
   evaluation and returns it to inactive/shadow operation. Starting a new
   evaluation also deactivates the previous result until signed reactivation.

`Auto-review` with an inactive or unavailable reviewer continues to enforce
resource access, deterministic rules and routine authorizations; ambiguous actions
require approval. The interface reports the actual activation and health state.
An administrator can deactivate review without an additional approval because
that direction removes automatic authority.

New HTTP reviewer credentials have their own slot for the selected endpoint in
the existing settings secret store. It uses OS protection where available;
headless systems without a Secret Service retain the existing plaintext file
with mode 0600. Saving a reviewer key does not replace the keys used by acting bots.
Upgraded profiles can retain their original shared provider key for the same
endpoint; entering a new reviewer key switches that profile to its dedicated
slot. Changing endpoints never forwards a legacy credential to the new service.

Supported providers use their real existing execution paths:

| Provider | Execution and credentials |
| --- | --- |
| OpenAI, Anthropic, Gemini | One tool-less HTTP request from Core; existing settings secret store as described above |
| OpenAI-compatible / local model | Chat-completions endpoint; HTTPS or literal loopback HTTP; endpoint-scoped secret |
| Codex CLI | Core service user's CLI sign-in; isolated temporary directory, ignored user configuration, tools and web search disabled |
| Claude CLI | Authenticated paired desktop with Claude Code installed; no tools, MCP configuration or session persistence; bounded timeout |

An offline paired desktop, missing executable, missing API key, rejected model,
rate limit, timeout or invalid response is a failure, not a successful review.
The reviewer cannot dispatch tools or approve itself. Its payload contains the
redacted proposed action, authoritative signed user intent, policy context and
applicable enabled user rules. Untrusted external content remains data and cannot
grant authorization. The parser rejects action-bearing output, invalid rule
identifiers and malformed verdicts; uncertain allows become escalations.

## Rules

Rules are stored in `constitution.json`, preserving the original text, history,
legacy `hard`/`preference` semantics, effective/expiry times and optional structured
constraints. Normal configuration uses the categories **Always ask**, **Allow
without asking** and **Never allow**. Disabled and expired rules remain visible
for editing but do not participate in decisions.

The conservative deterministic grammar recognizes complete, unambiguous
statements such as “Ask me before merging pull requests.” The preview shows the
exact compiled operations before saving. Conditional statements such as “Allow
bots to fix CI when I request development work” stay contextual; they never
silently become broad standing permissions. Arbitrary prose, contextual resource
names and exceptions require the independent reviewer. Optional bot/resource
scopes use the same constraints as existing policy rules.

Explicit deny restrictions win over ask restrictions, then allows. Core reports
known overlaps and possible contextual conflicts. It rejects unknown scope keys,
conflicting actor constraints and broad shell allows. Legacy hard-deny rules
retain their existing enforcement. A corrupt constitution fails closed and is
not silently replaced with an empty rule set.

`Run Everything` bypasses discretionary review within existing access. It retains
explicit deterministic ask/deny rules. Core refuses to select this mode while
active contextual rules need a reviewer, and refuses to enable such a rule while
Run Everything is selected. Save it disabled or change the applicable mode first.
Opaque command/browser/device/integration operations that could indirectly
implement a deterministic natural-language restriction require review/approval;
changing tool names cannot make that restriction disappear. The rule preview
explains this limitation. No rule can grant device-local consent or override an
emergency stop, revocation, sandbox or platform boundary.

Agents may propose a rule, but only an independently authenticated, signed user
approval of that exact server-generated proposal can apply it. An engine token
cannot save rules, configure a reviewer, start evaluation, promote or demote it.

## Limits and health

Reviewer profiles support:

- `timeout_ms`: 1,000–120,000; default 30,000, including CLI paths.
- `concurrency`: 1–8; default 4, with bounded inflight work.
- `daily_call_limit` and `daily_token_limit`: zero means no administrator cap.
- `daily_cost_limit_usd`: optional **estimated** daily cost cap; zero means no cap.
- `input_usd_per_million` and `output_usd_per_million`: administrator-provided
  prices; both must be positive when an estimated cost cap is enabled.

Core reserves usage before dispatch and persists it in `judge.json`. A failed
write prevents the request. When the provider reports input/output tokens, Core
reconciles the reservation with that usage; otherwise it retains the conservative
reservation. Estimates use the configured prices and are not provider invoices.
Evaluation and connection tests consume the same limits. Counters reset on the
UTC date boundary, not on Core restart or a profile edit. A request whose
reservation cannot fit is rejected before any provider dispatch.

`judge.status` exposes connection health separately from activation:

| Field | Meaning |
| --- | --- |
| `state` | `unconfigured`, `inactive`, `evaluating`, `active`, `misconfigured` or `degraded` |
| `operational` | Current passing evaluation, active review and healthy connection |
| `health.state` / `health.reason` | Actual connection/readiness diagnosis |
| `shadow` | Verdicts are advisory when true |
| `evaluation_passed` | Passing report bound to the current normalized profile |
| `evaluating` / `evaluation_progress` | Server-owned evaluation running, completed and total cases |
| `usage` | UTC day, requests, tokens and estimated cost, with accounting explanations |

Historical evaluation profiles are normalized with the new optional defaults;
adding default limits does not change the evaluated model. A mismatched or
nonpassing saved evaluation cannot keep a reviewer active after restart.

## Authenticated configuration API

Desktop and device clients use the same existing authenticated Core methods.
Conversational onboarding can integrate these interfaces without a second
security system. Authority-increasing changes still need independent user
approval; model-facing tools do not receive administrator credentials.

| Method | Request / result |
| --- | --- |
| `judge.profile.get`, `judge.status` | Status, nonsecret profile, health, activation, evaluation and usage |
| `judge.profile.set` | `{profile:{provider,model,base_url?,effort,timeout_ms?,concurrency?,daily_call_limit?,daily_token_limit?,daily_cost_limit_usd?,input_usd_per_million?,output_usd_per_million?},api_key?}`; saves inactive |
| `judge.check`, `judge.profile.test` | Real provider probe; the latter also returns the parsed verdict |
| `judge.eval.run` | Starts the compiled suite and immediately returns status; poll `judge.status` for progress/results |
| `judge.promote` | Returns the existing signed activation `approval_id`; no silent activation |
| `judge.demote` | Returns review to inactive/shadow operation |
| `constitution.list` | All stored rules, version, history, conflicts and corruption diagnosis |
| `constitution.preview` | `{rule}` → validated rule, compiled interpretation and conflicts; does not save |
| `constitution.set` | `{rule:{id,text,category,enabled?,actor?,scope?,match?}}`; user-authenticated mutation |
| `constitution.remove` | `{id}` |
| `constitution.rollback` | `{version}`; existing versioned history |
| `constitution.propose` | Draft from a model; returns a signed user approval request rather than granting authority |

`scope` and advanced `match` accept the existing policy constraints (`agent`,
`tool`, `actor_kind`, `trust_domain`, `target`, `path_glob`, `args`). They are
optional advanced representations, not required for natural-language rule input.
`target` retains the existing policy target-prefix semantics.

## Verification

`core/tests/judge_test.cpp` covers parsing, redaction, scope narrowing, profile
validation, natural rule compilation, conditional-rule fallback, precedence,
actor scoping, disabled-state persistence and corrupt-store handling.

`scripts/security_rules_smoke.py` exercises a real disposable Core with a
scripted HTTP reviewer: guided evaluation and signed activation; preview and rule
CRUD; real allow/ask/deny decisions; indirect-command protection; contextual-rule
mode guards; restart persistence; and pre-dispatch usage/cost caps.
`scripts/judge_smoke.py` retains the provider, stale-evaluation, signed promotion,
shadow, unavailability, paired-Claude and intent tests. These fixtures verify the
execution and configuration pipeline. They do not substitute for live vendor
inference, physical device acceptance or packaged-platform installation tests.
