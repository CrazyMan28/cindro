# Independent review and correction log

Status: **preliminary reviews completed; final runtime-backed follow-up pending**.
All reviewers inspected the whole implementation relative to the main base, not
only the last commit. The UI reviewer was independent of UI implementation.

| Finding | Correction | Verification status |
| --- | --- | --- |
| Reviewer activation display and runtime enforcement could disagree | Shared activation-validity gate; reevaluation demotes; promotion persistence failures cannot enable authority | Source corrected; integrated regression pending |
| Truncated request, rule or action tails could hide constraints | Signed bounded full user-turn history, explicit scope replacement, incomplete-context escalation before provider dispatch, full rule text | Source and adversarial tests added; runtime pending |
| Malformed policy/rule history could drop restrictions | Whole-store/schema/history validation, fail-closed corruption, duplicate checks, transactional rule/profile changes | Adversarial unit regressions added; fresh build pending |
| Stale one-time approvals could cross changed rules/tasks | Revision and authoritative intent binding at redemption; withdraw pending bound asks on policy change | Runtime regressions added |
| Unknown/read-shaped integration names bypassed Ask/Read-only | Unknown operations default to mutation; executor-only opaque-operation flag blocks metadata-based routine classification | Adversarial unit regressions added |
| Universal gateway routing removed local coder tools | Signed user-selected project binding and existing FileBroker/WorkspaceRecipe/Action path; visible Project picker | Cross-adapter runtime test added |
| Standalone host control exposes Core's own authority identity | Remove provider-native host execution and fail closed on unisolated host computer tools; scoped local project tools remain; signed configuration proof is additional protection, not OS isolation | Boundary documented; runtime checks pending |
| Host approval bypass via disable flag or nested event loop | Persistent exposure state; exact request/actor one-use continuation consumed before dispatch; safe result receipts | Dedicated host-proof runtime regression added |
| Direct command, phone and scheduling paths bypassed scoped policy | Executable shortcuts return scoped chat requests; raw engine resource/effect calls retired in favor of conversation gateway; dedicated Proxmox adapters use shared asynchronous decisions and execution rechecks | Integrated regressions added |
| Historical approval requests presented as currently pending | Activity uses actual pending approval registry plus separate history labels | Production QML tests passed; native Core follow-up pending |
| Missing folder access and local-project selection in normal UI | Shared folder management in Access and Project picker in conversation settings | Production QML tests passed; native follow-up pending |
| Conflict rendering used a different schema than Core | Render actual top-level rule_ids/reason conflict objects | Canonical-shape fixture test passed |
| Run Everything confirmation clipping and trapped keyboard focus | Correct dialog content sizing and explicit Tab navigation | Mouse/keyboard production-QML regression passed |
| iOS API credential drafts could cross endpoints | Clear drafts when provider/endpoint changes; API-only submission; show concrete proposed configuration in approvals | Secondary UI tests and source review; Xcode/hardware pending |
| Updates could retain stale helper files or Outpost process | Versioned complete support inventory, exact active-service restart, atomic source installation and truthful updater errors | Disposable installer/source/PowerShell tests passed; final actual artifact pending |

The final review must recheck these corrections against the stable source,
integrated runtime output, native rendered UI, packaged installation/upgrade and
CI. A preliminary source correction is not recorded as end-to-end verification.
