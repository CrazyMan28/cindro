# Security execution audit

Audit base: `main` at `9302957c`, including merged device-provider PR #775.
Implementation and runtime verification remain tracked in [IMPLEMENTATION.md](IMPLEMENTATION.md).

## Existing architecture retained

Core's `PolicyEngine`, `PolicyStore`, `TrustPolicyStore`, `ConstitutionStore`,
`SecurityJudge`, signed `IntentEnvelope`, `ApprovalStore`, and durable `ActionStore`
already supply the decision, authorization, approval and execution primitives.
The change repairs those paths rather than introducing another permission engine.
Resource grants, lending, trust domains, OS isolation, vault protection, emergency
stops, signed approvals, provider-local consent and execution-time revalidation
remain distinct from the approval operating mode.

Relevant architectural constraints were checked against ADRs 0001–0006, existing
`ARCHITECTURE.md`, policy fixtures and smoke suites. Historical implementation
references include #758 (signed actions/continuations), #763 (isolated computers),
#770/#771 (device providers) and #775 (stateful tool discovery/remote execution).
Issues #550, #761, #762, #580, #585, #768 and #738 distinguish physical-device and
provider acceptance from fixtures. Conversational onboarding remains separate.

## Confirmed sources of excessive approval

| Existing behavior | Consequence | Repair |
| --- | --- | --- |
| Bot default stage `supervised` reaches `STAGE-SUPERVISED` before reviewer classification | A globally Auto bot still asks before mutations | New bots inherit; legacy restrictions remain visible and have an authenticated adoption path |
| `GRANT-ASK` mixes resource access with an explicit per-resource ask setting | Mode changes cannot explain an earlier ask | Keep deliberate Ask grants enforced and show their restriction reasons |
| Built-in `R-ask-device`/real-Chrome and other broad action patterns intercept eligible operations | Reviewer never receives independently authorized actions | Distinguish mandatory authority/consent operations from discretionary review; executors attest actual scope and consent enforcement |
| Desktop/worker/phone/remote gateway creates an approval while async classification is pending | Every first eligible action interrupts even if reviewer returns Allow | Wait for bounded actual reviewer completion before creating a human approval |
| Remote device executor always upgrades Allow to Ask; native `forceReview` repeats review after Allow | Global selection has no effect on those actions | Execute permitted actions through the existing signed Action Manager; preserve explicit asks and local device consent |
| Historical `permission_level` preamble tells models to call `ask_user` for risky actions | Model asks again outside the authoritative policy flow | Core owns approval; `ask_user` obtains missing task information. Preserve old explicit Cautious configuration as Ask when adopting the mode store |
| Judge profile configuration and connection readiness are distinct from shadow promotion | UI looks configured while reviewer cannot enforce Allow/Deny | Guided connection/evaluation/signed activation and truthful operational diagnostics |
| Intent resolution differs between action, reviewer and worker paths; steering updates context early | Missing or stale task scope produces repeated asks or unsafe reuse | Resolve signed current intent consistently, narrow delegation and update authoritative user intent at actual turn start |
| Command scanner can ask after an authoritative decision | Run Everything still has discretionary approvals | Use per-call Core mode metadata to bypass discretionary scans only; retain explicit restrictions |

`FAIL-CLOSED`, `classifierMayAllow`, replay protection, revocation, independent
authentication, mandatory local consent and emergency stops are required
boundaries. An unavailable reviewer cannot silently grant unrestricted execution.
An AI Allow cannot establish resource access that the executor did not verify.

## Packaging findings

The Core installer selected a new binary while copying helper files from its
checkout, allowing stale security/runtime scripts. Its forced `--update` check
also failed after successful extraction, and running services could retain the
old binary. Versioned, hash-validated support assets and a durable restart step
are part of the same release installation/upgrade path. Packaging tests and
actual artifact evidence are recorded separately from production deployment.

## Evidence scope

Source findings above are confirmed by reading the actual branches and callers.
They do not substitute for integrated runtime or packaged installation tests.
Each workstream adds regressions; final verification records commands and actual
outcomes without treating test fixtures as live vendor inference or hardware.
