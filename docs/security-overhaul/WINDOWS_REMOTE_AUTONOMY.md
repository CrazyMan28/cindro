# Windows remote approval inheritance regression

Two separate controls were visible in the reported failure. A saved per-bot
device grant with value `a` still requires a signed Core approval. Old releases
created that value as the sharing default, and the file did not record whether
the user later deliberately chose it. Existing records therefore remain
restricted and are labelled **saved Ask override**, with unknown provenance
shown as legacy. New sharing authorizations use `y`, which grants the selected
resource while inheriting global approval behavior.

Security & Permissions can change approval behavior for an already authorized
device through `grants.set_agent` with `approval_only: true`. Core refuses this
operation for absent or revoked grants. It cannot turn on sharing, enroll a
provider, enable another environment, or grant another bot access. New explicit
choices record `user` provenance; new sharing defaults record `sharing_default`.

A genuine Core-managed Codex turn also reproduced an independent blocker:
the legacy default tool policy `ask` intercepted `remote__real_desktop_begin`
even with global Run Everything, an inheriting bot, an inheriting device grant
and the production Windows executor's local-consent boundary. Run Everything
now supersedes that discretionary default only when the executor independently
attests existing resource authorization. Explicit tool/natural-language/device
Ask restrictions, default and explicit denies, Read-only, and resource checks
remain enforced. The desktop/browser/device built-ins still require their
executor-enforced local-consent boundary.

Signing Core approval does not approve Windows' local consent dialog. The
production Windows adapter now reports a small allowlist of public refusal
codes. Core maps those codes to fixed recovery guidance for declined consent,
expired requests, locked/unavailable desktops and missing task leases. It does
not display arbitrary provider exception text, which could contain secrets.

## Verification boundary

`scripts/windows_remote_autonomy_smoke.py` uses the genuine pinned Codex
app-server, launched and owned by Core for a new permanent bot's first human
turn. Core supplies its actual session MCP gateway and manages the full turn,
action and lease lifecycle. The production provider client verifies signed
invocations, and the production Windows desktop adapter creates/revokes leases
and invokes its actual MCP mouse-position handler.

Model inference, local consent interaction and OS primitives use controlled
fixtures. No physical desktop is controlled, no live inference credentials are
needed, and no production state changes. Setup/provider-discovery metadata is
deterministic; execution itself uses the genuine Codex process. The CI workflow
installs the publicly available `@openai/codex@0.172.0-alpha.2`, matching the local
binary, and runs the same suite after engine dependencies are installed.

The suite covers legacy default Ask with global Run Everything and both levels
of inheritance; actual local consent, mouse read and hand-back without phone
prompts; explicit tool/natural-language/device asks; global Ask/Read-only;
default and explicit denies; a signed phone approval followed by a separate
local consent prompt; and refusal to regrant withdrawn access through an
approval-only edit. Core unit tests separately cover unattested actions and
each built-in device/desktop/browser consent boundary.

The local integration run passed with Codex `0.172.0-alpha.2`: eight model
requests executed the three desktop operations to completion with zero
discretionary phone approvals. The explicit device-Ask case also completed
after signed Core approval and a fresh, separate local consent request.
[Machine-readable evidence](evidence/reviewer-followup/windows-remote-autonomy.json)
records those outcomes and the controlled-fixture boundaries. The same suite is
required by `linux-ci` and uploads its result as a CI artifact.
