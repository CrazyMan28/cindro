# Independent review and correction log

Status: **final independent source and runtime follow-ups are clean**. The final refreshed artifact passed; platform CI and PR delivery remain tracked in VERIFICATION.md.
All reviewers inspected the whole implementation relative to the main base, not
only the last commit. The UI reviewer was independent of UI implementation.

| Finding | Correction | Verification status |
| --- | --- | --- |
| Reviewer activation display and runtime enforcement could disagree | Shared activation-validity gate; reevaluation demotes; promotion persistence failures cannot enable authority | Passed integrated reviewer/activation and persistence regressions |
| Truncated request, rule or action tails could hide constraints | Signed bounded full user-turn history, explicit scope replacement, incomplete-context escalation before provider dispatch, full rule text | Passed adversarial unit and actual gateway scope regressions |
| Malformed policy/rule history could drop restrictions | Whole-store/schema/history validation, fail-closed corruption, duplicate checks, transactional rule/profile changes | Passed corruption/schema/persistence unit regressions |
| Stale one-time approvals could cross changed rules/tasks | Revision and authoritative intent binding at redemption; withdraw pending bound asks on policy change | Passed actual policy/task change, substitution and replay regressions |
| Unknown/read-shaped integration names bypassed Ask/Read-only | Unknown operations default to mutation; executor-only opaque-operation flag blocks metadata-based routine classification | Passed adversarial unit and actual gateway tests |
| Universal gateway routing removed local coder tools | Signed user-selected project binding and existing FileBroker/WorkspaceRecipe/Action path; visible Project picker | Passed three provider adapters plus actual offline build/tests |
| Standalone host control exposes Core's own authority identity | Remove provider-native host execution and fail closed on unisolated host computer tools; scoped local project tools remain; signed configuration proof is additional protection, not OS isolation | Passed actual namespace/Chromium confinement; unsupported host boundary remains documented |
| Host approval bypass via disable flag or nested event loop | Persistent exposure state; exact request/actor one-use continuation consumed before dispatch; safe result receipts | Passed exact proof, concurrent request, receipt and restart regression |
| Direct command, phone and scheduling paths bypassed scoped policy | Executable shortcuts return scoped chat requests; raw engine resource/effect calls retired in favor of conversation gateway; dedicated Proxmox adapters use shared asynchronous decisions and execution rechecks | Passed integrated gateway and Proxmox regression suites |
| Shared Engine bearer could impersonate a caller-selected conversation across legacy RPC families | Metadata-only explicit transport allowlist; supported model data/effects remain on the conversation-bound gateway; raw policy/approval consumption also retired | Passed broad forbidden-RPC and passive socket isolation checks |
| Routine intent extraction discarded later paragraphs, conditions and prior constraints | Closed grammar over the complete bounded request; no routine shortcut with retained user-turn history; full signed context remains available to review | Independent follow-up clean; actual multiline/prior-context gateway regressions and unit checks pass |
| Read-shaped opaque MCP names bypassed indirect natural-language restrictions | Executor-attested opaque operations require indirect review regardless of the provider's chosen name | Independent follow-up clean; ask/deny/Run Everything and truthful reviewer metadata checks pass |
| Ordinary edits could overwrite a corrupt PolicyStore with incomplete defaults | Refuse writes while corrupt; preserve original bytes and require explicit validated restoration | Passed damaged-byte preservation and known-good restoration checks |
| Old planning instructions referred to unavailable raw Engine tools | Scoped native planning/checklist tools and exact signed task/revision approval; inherited parent restrictions and duplicate requests handled | Passed real signed planning, deduplication, inherited worker write and stale-task checks |
| Reviewer keys could overwrite acting provider key pools | Dedicated endpoint-scoped reviewer credentials; explicit same-endpoint legacy compatibility | Passed actual credential isolation settings regression |
| Retained Plan task strategy was enforced but hidden in effective settings | Canonical bot effective modes and diagnostics report Plan plus recovery; task strategy UI language separated from approval modes | Passed actual effective-mode and recovery diagnostics regression |
| Historical approval requests presented as currently pending | Activity uses actual pending approval registry plus separate history labels | Production QML and actual compiled Core-connected UI passed |
| Missing folder access and local-project selection in normal UI | Shared folder management in Access and Project picker in conversation settings | Production QML and actual new-project/picker/task/resume flow passed |
| Conflict rendering used a different schema than Core | Render actual top-level rule_ids/reason conflict objects | Canonical-shape fixture test passed |
| Run Everything confirmation clipping and trapped keyboard focus | Correct dialog content sizing and explicit Tab navigation | Mouse/keyboard production-QML regression passed |
| iOS API credential drafts could cross endpoints | Clear drafts when provider/endpoint changes; API-only submission; show concrete proposed configuration in approvals | Secondary UI tests and source review; Xcode/hardware pending |
| Updates could retain stale helper files or Outpost process | Versioned complete support inventory, exact active-service restart, atomic source installation and truthful updater errors | 164 packaging tests and final 8160 AppImage/published-version upgrade/native checks pass; exact artifact hash and compact logs retained |

Final architecture, security, product and UI reviewers rechecked the corrected
source and executed evidence. No actionable findings remain in their reviewed
scope. Runtime findings also corrected worker completion losing its signed task,
actual bot-ID/legacy alias rule matching, and per-file publication Ask being
lost to an aggregate Allow. Their preserved regressions pass. Native images that
initially showed LockGate were replaced after normal PIN unlock and individually
viewed. Hardware/vendor and platform CI limits remain explicit in VERIFICATION.md;
independent subagent reviews are not human GitHub merge approval.
