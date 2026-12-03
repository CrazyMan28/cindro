# Security and autonomy implementation tracker

Branch: `feat/security-autonomy-overhaul`, based on `main` at `9302957c` (includes device-provider fix #775).

The authoritative scope is [REQUIREMENTS.md](REQUIREMENTS.md) and [UI_REQUIREMENTS.md](UI_REQUIREMENTS.md). No production Core or personal device deployment is authorized. No merge is authorized.

Status: **implementation, independent reviews and available local/packaged verification complete**. Platform delivery is tracked by [live PR checks](https://github.com/CrazyMan28/cindro/pull/776/checks), rather than a frozen CI-status checkbox. Running checks are not passes. Hardware/vendor limits and tested checkpoints are recorded in VERIFICATION.md.

## Work and ownership

| Workstream | Owner | Scope and acceptance |
| --- | --- | --- |
| Policy and inheritance | policy_modes | Existing PolicyEngine/PolicyStore/TrustPolicyStore, four global modes, explicit bot overrides, migrations, deterministic precedence, unit regressions |
| Rules and reviewer | reviewer_rules | Existing ConstitutionStore and SecurityJudge, natural-language CRUD/scopes/conflicts, deterministic/semantic enforcement, guided test/evaluate/activate, failure/cost controls |
| Execution and intent | provider_authorization | Actual action pipeline, Codex/Claude/API/gateway, authoritative intent across turns/steering/subagents, execution-time validation, integration regressions |
| Desktop UI/UX | ui_implementation | Unified security area, navigation/approval cards, runtime-backed controls, actual rendered interaction and size/scaling verification, screenshots |
| Other surfaces | mobile_surfaces | Android/iOS/extension/web consistency with the authoritative protocol, existing gates and secure approvals, builds/tests |
| Packaging and upgrades | packaging_installation | Linux/Core/Windows installer runtime assets, disposable upgrade/install tests, platform CI and delivery documentation |
| Integration and delivery | root | Whole-architecture audit, shared backend contracts, integrated builds and acceptance, independent reviews/fixes, PR and relevant CI |

## Ordered completion gates

- [x] Read both supplied requirement documents; preserve them in the repository.
- [x] Clone repository, inspect active PRs, update branch to latest main including merged #775.
- [x] Audit all security stores, ADRs, relevant historical PRs/issues, and actual policy-producing execution branches; findings in AUDIT.md.
- [x] Record confirmed approval-spam root causes and reproduce through runtime paths.
- [x] Implement authoritative global modes, inheritance, explicit overrides and safe migration.
- [x] Separate resource authorization from approval behavior across supported execution paths.
- [x] Implement natural-language rule management, safe precedence and truthful enforcement limitations.
- [x] Repair reviewer invocation, independent tool-less review, configuration, evaluation and activation.
- [x] Preserve original user authorization and provenance across turns, revisions, retries, restarts and bounded delegation.
- [x] Consolidate desktop Security & Permissions, approval explanations, activity and diagnostics.
- [x] Update applicable mobile/web/extension interfaces and protocol support.
- [x] Verify actual rendered desktop UI, size/scaling, loading/error/empty/long-content states and working controls.
- [x] Verify all acceptance scenarios in REQUIREMENTS §18–19 against real integrated execution where available.
- [x] Run adversarial tests: injection, conflicts, escalation, replay, resource access, secrets, revocation and manipulated reviewer output.
- [x] Run full relevant local builds, CTest, engine tests and runtime smokes; fix failures.
- [x] Verify disposable packaged installation and upgrade, including preserved state and current support assets.
- [x] Run independent architecture/implementation review of full diff; fix findings and follow up.
- [x] Run independent security/authorization review of full diff; fix findings and follow up.
- [x] Run independent product/acceptance review of full diff; fix findings and follow up.
- [x] Run independent UI/UX review of rendered evidence and interactions; fix findings and repeat visual verification.
- [x] Update user/admin architecture, migration and post-install instructions with exact evidence and limits.
- [x] Commit meaningful milestones, push, open comprehensive PR targeting main, attach PR: [#776](https://github.com/CrazyMan28/cindro/pull/776).

CI delivery: investigate all relevant failures and automated findings, fix and
verify them, and wait for relevant checks to pass or record genuine external
blockers. The [live PR checks](https://github.com/CrazyMan28/cindro/pull/776/checks)
are authoritative for this gate; [VERIFICATION.md](VERIFICATION.md) records the
actual completed checkpoints, corrections and platform limits.

## Evidence rules

Record commands, tested revision, actual results and artifact paths. Distinguish unit/fixture checks from real runtime, provider inference, packaged installation and physical-device acceptance. Never mark a check complete based only on source compilation or simulated UI data. External blockers must name the missing capability and the unavailable verification; continue all unaffected work.

## Audit and verification log

- Initial checkout: `2bdbf29a`; user requested latest main after #775 merged. Updated to `9302957c` before implementation edits.
- Read root AGENTS.md, README, ARCHITECTURE and Cloud Runtime repository/package/Docker guidance. Work uses disposable test environments.
- Default Cloud host lacked Qt/CMake; disposable Fedora 44 and Fedora 42 toolchains built and verified the product. Tests requiring namespaces ran unprivileged with the CI outer permissions.

- Engine focused policy/scanner/phone regressions: 102 passed on host Python 3.12 (including per-call Run Everything metadata isolation).

- Full host engine baseline: 1170 passed, 79 skipped; Sway/grim and managed-host extension constraints are being tested separately in Fedora. Design/harness: 27 passed; traceability and generated catalogs current.

- Final source/runtime evidence: 79 CTests, 50 QML checks, 15 runtime suites/412 assertions, real sandboxed three-adapter project work, real Core desktop relay, bundled-Qt/real-Codex packaged execution and published v0.12.168 migration. See VERIFICATION.md and linked detailed records for exact checkpoint/fixture/platform limits.
