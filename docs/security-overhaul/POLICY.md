# Approval modes and inheritance

Core remains the authority for security decisions. `PolicyEngine::decide` is the
shared decision pipeline; operating mode does not grant access to a repository,
connector, folder, browser, device or desktop. Executors establish that access
independently and revalidate it when dispatching the signed action.

## Four operating modes

| Mode | Behavior within existing access |
| --- | --- |
| Auto-review | Allows deterministic, routine authorized operations. Sends eligible ambiguous operations to the independent reviewer. The reviewer may allow, deny or escalate. Inactive, unavailable or invalid review never silently authorizes execution. |
| Run Everything | Skips discretionary reviewer calls and default batch/hourly approval thresholds. Executes only where the executor has established resource authority. Requires no security model. |
| Ask | Requests approval for state-changing operations. Inspection remains eligible for automatic execution. |
| Read-only | Rejects state-changing operations and permits inspection within existing access. |

`Auto` remains the wire/storage value for Auto-review; `Auto-review` is accepted
as an input alias. Legacy `Plan` remains supported as a task restriction, and
existing custom profiles retain their tool-group restrictions. Plan/Read-only
restrictions cannot be relaxed by a less restrictive session mode.

All modes preserve authentication, explicit deny rules, revocation, emergency
stops, trust-domain isolation, approved folder boundaries, vault protections,
delegated resource scope and required consent. Explicit Always ask rules and
explicit per-resource `a` (ask) grants remain effective in Run Everything.
Observe/supervised bot restrictions also remain enforceable until the user
changes them. Run Everything cannot authorize an agent to change its own mode,
rules, grants or reviewer configuration.

Contextual natural-language rules need a reviewer. Activation of Run Everything
is refused while such rules are active. Runtime policy also fails closed if a
contextual rule becomes applicable while Run Everything is selected; the UI
must not claim that semantic protections are enforced without review.

## Decision precedence

1. Verify identity, gateway use, emergency stops and policy availability.
2. Enforce hard denials, explicit Never allow rules, resource grants, delegated
   scope, trust domains, revocation, path/vault boundaries and Read-only/Plan.
3. Enforce explicit Always ask rules, legacy default/tool asks, deliberate
   supervised restrictions, authorization for unattended work and independently
   required consent/authority changes.
4. Apply Ask mode to state changes.
5. Apply Run Everything inside executor-verified resource authority; otherwise
   resolve narrow grants/allow rules and routine authorized operations.
6. In Auto-review, invoke the reviewer for eligible ambiguous actions, including
   ordinary operations to which a contextual rule applies.
7. Fail closed when an eligible action has no enforceable allow decision.

Risk-based built-ins such as sending mail, calendar changes and service
restarts no longer automatically intercept an executor-authorized action ahead
of the reviewer in Auto-review. Their resource authorization still must be
established. Device/real-browser operations also require an attestation that
the pinned executor enforces local consent at dispatch; that attestation does
not assert that consent has already been granted. Device-local consent is
checked independently by the provider and cannot be granted by the reviewer.

`CanonicalAction::classifierMayAllow`, `localConsentEnforced` and other executor
attestations are not deserialized from RPC actions. A caller cannot gain access
by supplying one of these flags in JSON. Decisions and approvals expose the
effective mode, bot/task identity, decision layer, matched rules and reviewer
verdict/use. Reviewer caches and signed approvals remain bound to policy
revision, action and task context; an allow is not a reusable resource grant.

## Global defaults and bot overrides

New bots use `stage=inherit` and `stage_source=global`. They use the current
global mode immediately, including when created after a mode change. An
optional authenticated per-bot override selects a different mode without
changing the bot's actual resources. Removing that override restores current
global inheritance. No restart or new conversation is required.

Workers use their permanent parent's current approval mode and intersect its
current restrictions with their delegated scope. Workers cannot receive a
separate mode override. Missing or cyclic bot ancestry fails closed rather
than falling back to a more permissive global setting.

`policy.mode.get` returns `mode`, `global_mode`, `bot_overrides` and `bots`.
Each bot includes `approval_mode`, `effective_mode`, `inherits_global`,
`override`, `stage`, `stage_source` and `restriction_reason`. The saved approval
preference and an effective stricter restriction are shown separately.

Authenticated configuration calls:

```json
{"method":"policy.mode.set","params":{"mode":"Auto"}}
{"method":"policy.mode.set","params":{"bot_id":"b_example","mode":"Ask"}}
{"method":"policy.mode.set","params":{"bot_id":"b_example","mode":"inherit"}}
```

These calls use the existing independently authenticated administration
channel. Model/engine callers cannot invoke them. Conversational setup must
use that same authorization boundary rather than a second settings store.

## Safe legacy migration

Old TeamStore rows do not record whether `supervised` was a hidden default or a
deliberate user restriction. Schema v4 adds `stage_source=legacy` to those rows
and preserves the restriction. The unified UI explains its effect and offers
the authenticated user **Use global settings**. That action uses:

```json
{"method":"policy.mode.set","params":{"bot_id":"b_example","mode":"inherit","adopt_global":true}}
```

It clears the override and supervised restriction, marks the bot as globally
inheriting, advances policy revision and invalidates outstanding authorization.
It refuses to erase Observe; raising an Observe restriction still goes through
the explicit bot-stage approval flow. Existing bots, histories, resource
grants, device identities and other settings are retained.

Legacy trust rules remain in `trust_policies.json`, enforced by the same Core
pipeline. A legacy default ask/deny applies only when no legacy tool/app rule
matches; an unrelated v2 or natural-language allow cannot suppress it.
Matching ask/allow rules retain the most-specific pattern and earliest tie
semantics, including case-insensitive app matching. **Any explicit deny wins
over a conflicting allow or ask**, even a more specific allow. This deliberate
strengthening is shared by Core and the Python compatibility evaluator.
Review conflicting old tool rules in Advanced when upgrading.

Corrupt or unreadable security stores are visible failures, never empty allow
policies. Bot overrides cannot relax that policy-down state. Ordinary mode,
rule, grant or reviewer edits cannot overwrite an unreadable policy and erase
unknown prior restrictions. Restore a known-good `policy_v2.json` from the
installation's backup through administrator troubleshooting, preserve the damaged
file as evidence, and restart Core to validate the restored state. Failed mode/legacy
rule persistence does not silently enable a less restricted runtime mode.

## Verification

- `policy_engine_test`: mode/resource/deny/ask precedence, semantic-rule review,
  local-consent attestation, policy metadata, overrides and persistence.
- `trust_policy_test` and `computer-use/tests/test_policy.py`: shared legacy
  precedence vectors, stronger denies, app glob parity and corruption handling.
- `scripts/security_modes_smoke.py`: real disposable Core, existing/new bot
  inheritance, live model-facing decisions, overrides, engine mutation refusal,
  explicit restrictions, persisted settings and actual TeamStore v3→v4 upgrade.
- `scripts/team_smoke.py`: new hires inherit; deliberately supervised/Observe
  restrictions and signed stage changes remain enforced.

Protocol fixtures and disposable-Core tests do not establish live vendor-model
inference, physical device consent, or production installation. Those results
must be reported separately in the verification tracker.

## Conversation authority and legacy Engine compatibility

The shared `control_token` identifies an Engine process, not the bot or task
named in its JSON. Its transport now permits only `ping`, ordinary status
counters, cached model discovery and emergency status. It cannot read private
conversations, memory, credentials, user configuration or approval state, and
cannot execute, schedule or configure actions. Supplying another session ID
does not establish authority. Custom integrations using the old self-management
RPCs must upgrade to the conversation-bound gateway; substituting the user's
administrative token is not a supported migration.

Supported model providers use Core's existing native/MCP gateway. Core supplies
the actual conversation identity and intersects current task, resource, bot and
policy scope. Isolated desktop tools receive exact signed execution grants.
User interfaces retain independently authenticated administration. The raw
Engine transport is never a fallback when the gateway refuses an operation.

Routine task shortcuts use a closed grammar over the complete bounded user
request. Unrecognized conditions, quoted material, multiline text, long requests
and retained prior-turn constraints proceed through ordinary review with the
full signed context. A recognized opening sentence cannot grant authority while
silently dropping a later restriction. Use **Start a new task** to replace an
old scope explicitly and restate the complete request.

Planning tools use that same conversation gateway. A model may enter and leave
its own research restriction, but lifting user-selected Plan mode requires a
signed approval for the exact presented plan, current task and policy revision.
A new task, changed policy or stop invalidates that approval. Planning does not
grant folders, accounts or tools that the bot does not already possess.

## Local coding conversations

Provider-native host filesystem and shell tools are disabled for local
conversations as well as Core companions. A local coding conversation uses the
same policy-controlled project operations: list folders, read/write text files,
and build/test fixed Make/CMake recipes in an offline snapshot. It does not get
a second shell or an administrative bearer.

The authenticated desktop user selects a project through the conversation's
project picker. The existing `session.create.cwd` and explicitly configured
default project remain supported for authenticated desktop callers. An empty
working directory, the fallback `$HOME`, an engine-selected directory, and a
paired device's arbitrary server path never establish project authority.
Home, credential directories and Cindro state cannot become local projects.

The resource grant is the intersection of the existing WorkspaceRegistry access
and an Ed25519-signed session binding in `local_workspaces.json`. That binding
pins the chosen canonical directory's device and inode. The broker checks the
identity of the descriptor it actually opens; replacing or symlinking a project
directory cannot reuse its old authorization. A selected subfolder receives
only that subfolder, even when the registry already contains its parent.

`session.workspace.get {session_id}` returns the current supported/available
state, project name, exact directory and root ID to the administrative desktop.
`session.workspace.set {session_id,cwd}` applies an authenticated selection to an
existing local coder conversation. After changing projects, the previous task
and pending authority are cancelled; the user sends a fresh task. Host-exposed
installations retain independent approval for resource-authority changes.

Bindings persist across Core restarts. Old conversations without an
authenticated binding must select a project before filesystem work; they do
not silently inherit host-home access. Ordinary local project writes retain
action records, policy revision and task binding. Recipe snapshots use the
same pinned broker and are revalidated during execution and result retrieval.
The existing descriptor broker requires a Unix Core and fixed offline recipes
require the Linux sandbox dependencies. Unsupported hosts report this state;
Windows desktop clients can use the typed tools on their Linux Core.
Snapshot capture also evaluates current file restrictions. A contextual file
restriction that cannot be safely resolved during capture blocks the snapshot
with an explanation; it does not copy the restricted file into a build process.
Standalone Windows Core currently has no safe local project broker, so local
project editing and offline builds are unavailable there. Retiring ungated
provider-native host tools creates a standalone Windows coding regression;
connecting the Windows desktop to Linux Core provides the supported project
workflow. This limitation is not cross-platform local-coding parity and must
remain visible in release and verification notes.

`scripts/local_coding_policy_smoke.py` exercises the real Core with deterministic
Codex app-server, Claude CLI and API provider fixtures. Each receives the actual
scoped catalog and performs a real project read/write. It covers traversal,
protected files, unsigned engine-selected directories, scope changes, pending
authority withdrawal, binding replay/tampering, restart and directory replacement.
It runs the real offline recipe only where its existing sandbox is available.
