# Security overhaul verification

Implementation and available local and packaged verification are complete.
PR/CI delivery is tracked below; platform and hardware
limits are explicit, rather than counted as passes.

## Environments and checkpoints

- Base: `origin/main` at `9302957c`, including merged device fix #775. Fetched
  again before delivery; the branch had no missing main commits.
- Implementation: `feat/security-autonomy-overhaul`. Production source checkpoint
  `8160f1d3` includes the final publication restriction, truthful opaque-operation
  metadata, primary approval setup and normal local-project entry fixes.
- Disposable Fedora 44 / Qt 6.11 build and Fedora 42 / Qt 6.10.2 release build.
  Actual namespace/compositor tests run as UID 1000 in a disposable container
  with the Linux CI outer permissions; production inner confinement stays on.
- Debian trixie runs the extracted AppImage with its bundled libraries.
- No production Core, personal computer, phone, account or published release was
  modified. No merge is authorized.

## Executed checks

| Check | Actual result and scope |
| --- | --- |
| Native Release build | Complete Core, daemon, sidebar and test targets built. Metadata/source-only increments were rebuilt coherently; early mixed-header artifacts were discarded. |
| Full CTest, unprivileged with real namespace support | **79 passed, zero failures/skips**, 265.79 s. Includes actual workspace process tests, daemon token/scope gates and compiled desktop runtime. Log: `/workspace/scratch/cindro-ctest-isolated-final.log`. |
| GitHub Linux native/runtime | At `0f61fde9`, [run 47107625214](https://github.com/CrazyMan28/cindro/actions/runs/47107625214) passed all five jobs. CTest 78 passed / 1 root-environment skip / 0 failures; actual unprivileged recipes and workers separately passed. UI 50 passed; packaging 161 passed / 7 environment skips; engine 1,216 passed / 26 skips; actual Sway/input 69 passed. All runtime/security smokes, desktop relay and LibreOffice passed. [Compact CI proof](evidence/runtime/ci-linux-0f61.txt). |
| Affected CTests after final reviewer metadata correction | **6 passed**, 32.66 s: Judge, PolicyEngine, legacy trust policy, Engine gate, server worker workspace and desktop runtime. The new test rejects a false harmless-operation hint for opaque read-shaped MCP tools. |
| Integrated mode/rule/reviewer/persistence smokes | Modes 23, rules 34, judge 49 and rule persistence 9 checks passed against real disposable Core. Guided HTTP evaluation and signed activation use deterministic provider fixtures. Rules smoke passed again after the metadata correction. |
| Security settings and bound approvals | All pass: passive Engine socket receives no private broadcasts; retired raw authority RPCs refused; reviewer credentials do not configure acting provider pools; Plan diagnostics; paired-phone configuration; redaction; stale policy/task, substitution and replay refusals. |
| Autonomy, independent proof, planning and Proxmox | All pass. Actual enrolled signed transport; reviewer Allow/Deny/Escalate; current-task/revision binding; exact one-use configuration proof; credential endpoint hard denials; parent-only contextual rules enforced for workers; worker completion retains original signed intent and stale results cannot resurrect it. |
| Local coding | **32 checks passed**, all three Codex/Claude/API protocol adapters perform actual scoped reads/writes. Real unprivileged offline Make build/tests passed. Traversal, credentials, empty/unsigned scope, scope changes, replay, inode replacement and restart tested. |
| Existing integrated runtime and GUI regression suites | **15 suites, 412 passing assertions**, including actual Core desktop relay with real engine/compositor, two authenticated viewers, separate bot audiences, native/phone frames and capacity handling. See [RUNTIME_VERIFICATION.md](RUNTIME_VERIFICATION.md) and retained result index/logs. |
| Desktop UI | **50 production QML tests** pass with real mouse/keyboard input; size matrix 320×600 through 1440×900 and additional 1.5×/2× runs. Shared Windows QML checks: 6 pass. These are rendered fixtures, separately labeled. |
| Actual compiled desktop and Core | Normal PIN setup/unlock, configure/test/evaluate/signed activate, inheritance, Ask and restart; fresh Archive → New project chat → real directory picker → exact scoped project → composer task/new task/resume; PIN change and restart persistence passed. Actual images were viewed, and locked initial captures were replaced. See [UI_VERIFICATION.md](UI_VERIFICATION.md) and native evidence JSON. |
| Engine suite | Full host baseline **1170 passed / 79 environment skips**; focused policy/scanner/phone set **102 passed**. Host skips are not counted as platform passes. Real browser/desktop checks follow. |
| Real Chromium and bundled extension | **58 passed / 4 intentional adapter skips**, unprivileged actual Chromium against fixture pages, not personal browsing. |
| Real desktop confinement | **55 passed, zero skips**, actual namespaces/private procfs and Chromium sandbox protection. |
| Real Sway capture, workspaces, personal controls and advanced input | **69 passed, zero skips**. Separate-namespace observation exercised 15 real MCP tools; signed LibreOffice workflows exercised 20 tools and actual output files. |
| Packaging regression suite | **164 passed / 4 opt-in desktop skips**; those real desktop cases were separately enabled in the 55-test confinement run. Includes real watchdog restart and real PowerShell inventory verification. Focused installer/source/worker tests also pass; counts overlap, not additive. |
| Actual AppImage and published upgrade | Fedora 42 artifact built, all 22 support assets and six peers checked. Debian Qt/server/private engine/frozen workers/Outpost authority and real npm Codex startup passed. Actual v0.12.168 → new packaged Core preserved restrictions, reviewer, identities, credentials and history; inheritance/deny persisted after restart. 688 ELFs: maximum glibc 2.39, below baseline 2.41. Final refresh after the last source fixes is recorded in [packaging evidence](../SECURITY_AUTONOMY_PACKAGING.md). |
| GitHub Linux packaging | At `0f61fde9`, [run 47107625223](https://github.com/CrazyMan28/cindro/actions/runs/47107625223) passed all three jobs: AppImage build, glibc/offscreen/plugin/artifact gates, and actual Debian trixie plus Fedora 44 packaged distro checks. [Compact CI evidence](evidence/packaging/ci-linux-release-0f61.txt) distinguishes the PR head from CI's merge checkout and local model fixtures. |
| Packaged native model/desktop pipeline | With bundled Qt, actual npm Codex against a local deterministic Responses endpoint: catalog isolation, signed setup changes, restart of the same provider thread, real desktop screenshot and durable attachment, specialist identity and separate computer all passed. Namespace confinement is independently verified above. |
| Android | Production debug APK built; **82 unit tests** pass. The actual Core mobile stdio relay and authoritative mode read/write roundtrip pass. Local software emulator repeatedly hit Android framework watchdogs; native app acceptance is wired to accelerated CI and is not claimed locally. |
| Web / extension / iOS | TypeScript, five Bun tests and production web build pass; production frontend fixture acceptance and 12 viewport images pass, including dirty-draft and fresh-preview guards. Actual Xcode build and **17 simulator tests** pass on `43a1b59f`; physical hardware remains separate. See [MOBILE_VERIFICATION.md](MOBILE_VERIFICATION.md). |
| Design and traceability | **31 design/acceptance-harness tests** pass, generated tokens/catalogs current, trace has no unmapped criteria. The actual isolated installer smoke passes **12 checks**; the harness now rejects any underlying script failure even when selected PASS markers exist. Structural trace success is not a substitute for the product evidence above. |

## Controlled before/after interruption comparison

The same three ordinary operations used a real Core and signed enrolled remote
transport, explicit existing resource grants, pinned tool schemas and a
working independent reviewer. Acting model, reviewer and OS are deterministic
protocol fixtures.

| Version | Reviewer calls | Manual approvals required | Operations completed without a supplied human signature |
| --- | ---: | ---: | ---: |
| Verified published v0.12.168 | 3 | 3 | 0 |
| Overhaul | 3 | 0 | 3 |

The old release still asked after an Allow verdict; the new pipeline executes
that verdict inside established access. This is a representative controlled
regression, not a general claim of zero unsafe decisions, zero latency, or live
vendor-model accuracy. Sanitized [before](evidence/approval-before.json) and
[after](evidence/approval-after.json) JSON include binary hashes and measured
counters. Both batches stored three distinct verdicts; these are cache entries,
not cache hits. Cache reuse/invalidation has separate 49-check reviewer coverage.
Fixture mean reviewer latency was 9.67 ms before and 3.67 ms after, with only three
samples each; these numbers do not measure vendor or production performance.
The new Core accounted for three calls and 17,347 reserved/estimated tokens;
the old release did not expose usage counters. The fixture has no configured
token price, so its zero cost estimate is not an invoice or a free-inference
claim. The broader suites retain denial, explicit Ask, revocation,
local consent, substitution, stale-task and untrusted-metadata assertions.

## Independent reviews

Architecture/implementation, security/authorization, product/acceptance and
UI/UX subagents inspected the complete change and followed up after corrections.
All returned no remaining actionable findings. [REVIEW.md](REVIEW.md) records
findings, corrections and executed verification. Final delivery still includes
relevant CI and automated review checks.

## Delivery and unavailable checks

Initial PR CI found and corrected three integration gaps: the generated tool
inventory lacked the new Planning family, container Git ownership trust existed
only in checkout's temporary HOME (breaking Go VCS stamping), and Xcode rejected
two SwiftUI expressions that Linux syntax parsing did not type-check. The catalog
was regenerated, exact-workspace Git trust preserves stamping, and the SwiftUI
message and section use simpler typed expressions. The actual root-versus-user
worker failure was also reproduced: CI now runs the two namespace-dependent
security smokes as its already-verified unprivileged test user. Both exact smoke
commands passed locally, including real offline builds and worker execution.
Platform CI reruns remain a delivery gate.

The Android native job passed its complete onboarding flow and then exposed a
security-harness race: it queried rules immediately after injecting a Save tap.
The actual failure capture already showed the exact saved rule and “Saved in
Core.” The harness now waits for the enabled Save control after preview, retains
scrolling, and polls for the same exact persisted text/category with Core-error
rejection. It explicitly refreshes Activity after an external decision probe.
No application logic changed. Full native acceptance is verified by the ensuing
platform job; this earlier failed job is not counted as a pass.

The Windows build subsequently reached MSVC's standard COFF section limit in
`ControlServer.cpp` (fatal C1128), without source syntax errors. Its Windows-only
build configuration uses `/bigobj` for that source; this changes the object-file
format and leaves runtime behavior and Linux compilation unchanged. The native
Windows rebuild and installer checks remain required.

The final evidence audit also found an installer smoke assertion that expected
only one changed step when helper repair now correctly requires both refresh and
service restart. Its replacement asserts exactly two steps, byte-for-byte helper
restoration, one restart of both active services and no unit reload. The smoke
passes 12/12. The acceptance harness now rejects nonzero script exits or any FAIL
line; three negative cases and a positive control pass. Full static acceptance
then reports five implemented passes, zero failures and 302 broader project
criteria pending, with no hidden installer failure.

- The final `8160f1d3` artifact passed actual server, published-version upgrade,
  native and frozen-worker checks. SHA-256:
  `5a9adcdf5f3a68378dc651cf0fece1fa605027e45cde6636423ec948555f9124`.
  [Artifact metadata and compact logs](evidence/packaging/final8160-artifact.json)
  preserve its exact source identity and test scope.
- [PR #776](https://github.com/CrazyMan28/cindro/pull/776) is open targeting main
  and attached to the task. Inspect and fix relevant CI and automated findings.
  Windows native installation, accelerated Android application
  acceptance and Xcode execution belong to those platform jobs.
- Physical device-local consent, Secure Enclave/Keystore behavior and live vendor
  inference were not tested on personal hardware or accounts. Debug same-key
  reinstall is not published Android release-signing continuity.
- Standalone Windows Core has no safe Unix project broker/Linux recipe sandbox;
  local editing/builds require a connected Linux Core. This visible limitation
  is not claimed as local-coding parity. Unisolated host execution stays closed.

Record pending or externally unavailable results accurately. See
[IMPLEMENTATION.md](IMPLEMENTATION.md) for delivery gates and preserved original
requirements.
