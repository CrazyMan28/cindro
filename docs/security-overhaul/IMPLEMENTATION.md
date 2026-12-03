# Security and autonomy implementation tracker

Branch: `feat/security-autonomy-overhaul`, based on `main` at `9302957c` (includes device-provider fix #775).

The authoritative scope is [REQUIREMENTS.md](REQUIREMENTS.md) and [UI_REQUIREMENTS.md](UI_REQUIREMENTS.md). No production Core or personal device deployment is authorized. No merge is authorized.

Status: **audit and implementation in progress**. Unchecked items are outstanding, not verified.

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
- [ ] Record confirmed approval-spam root causes and reproduce through runtime paths.
- [ ] Implement authoritative global modes, inheritance, explicit overrides and safe migration.
- [ ] Separate resource authorization from approval behavior across supported execution paths.
- [ ] Implement natural-language rule management, safe precedence and truthful enforcement limitations.
- [ ] Repair reviewer invocation, independent tool-less review, configuration, evaluation and activation.
- [ ] Preserve original user authorization and provenance across turns, revisions, retries, restarts and bounded delegation.
- [ ] Consolidate desktop Security & Permissions, approval explanations, activity and diagnostics.
- [ ] Update applicable mobile/web/extension interfaces and protocol support.
- [ ] Verify actual rendered desktop UI, size/scaling, loading/error/empty/long-content states and working controls.
- [ ] Verify all acceptance scenarios in REQUIREMENTS §18–19 against real integrated execution where available.
- [ ] Run adversarial tests: injection, conflicts, escalation, replay, resource access, secrets, revocation and manipulated reviewer output.
- [ ] Run full relevant local builds, CTest, engine tests and runtime smokes; fix failures.
- [ ] Verify disposable packaged installation and upgrade, including preserved state and current support assets.
- [ ] Run independent architecture/implementation review of full diff; fix findings and follow up.
- [ ] Run independent security/authorization review of full diff; fix findings and follow up.
- [ ] Run independent product/acceptance review of full diff; fix findings and follow up.
- [ ] Run independent UI/UX review of rendered evidence and interactions; fix findings and repeat visual verification.
- [ ] Update user/admin architecture, migration and post-install instructions with exact evidence and limits.
- [ ] Commit meaningful milestones, push, open comprehensive PR targeting main, attach PR.
- [ ] Investigate relevant CI and automated review findings, fix and verify or record genuine external blockers.

## Evidence rules

Record commands, tested revision, actual results and artifact paths. Distinguish unit/fixture checks from real runtime, provider inference, packaged installation and physical-device acceptance. Never mark a check complete based only on source compilation or simulated UI data. External blockers must name the missing capability and the unavailable verification; continue all unaffected work.

## Audit and verification log

- Initial checkout: `2bdbf29a`; user requested latest main after #775 merged. Updated to `9302957c` before implementation edits.
- Read root AGENTS.md, README, ARCHITECTURE and Cloud Runtime repository/package/Docker guidance. Work uses disposable test environments.
- Default Cloud host lacks Qt/CMake; preparing Fedora 44 container matching the repository's Linux CI toolchain.

- Engine focused policy/scanner/phone regressions: 101 passed on host Python 3.12 (including per-call Run Everything metadata isolation).

- Full host engine baseline: 1170 passed, 79 skipped; Sway/grim and managed-host extension constraints are being tested separately in Fedora. Design/harness: 27 passed; traceability and generated catalogs current.
