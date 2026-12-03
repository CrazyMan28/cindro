# Reviewer configuration and remote execution follow-up

This follow-up starts from merged PR #776 (`ce0b97b8`). It addresses the live
v0.12.170 reports about manual model identifiers, inconsistent evaluation cases,
and Windows device approvals under Run Everything.

## Behavior

- Bot profiles and desktop reviewer settings share `ProviderModelPicker`,
  `ModelChoice` and `ModelSettings` helpers. Device/web clients consume the same
  Core-owned reviewer catalog and supported reasoning efforts. Existing account
  connections supply authentication; ordinary setup requires no model ID or key.
- Limits and custom connection controls are optional Advanced settings. The
  guided flow saves, tests, evaluates and requests signed activation. An explicit
  alternative requests signed activation without testing and reports its manual
  basis honestly.
- Compiled evaluation cases supply trusted intent, task/resource bounds and
  independent policy context. Deny takes precedence over ask. Individual results
  expose expected/actual verdicts, reasons and policy rationale; expectations are
  kept outside inference input. The evaluated path still requires at least 90%
  valid expected verdicts and zero unsafe allows.
- Reviewer activation and cached responses are bound to the selected profile
  and authenticated connection. Codex review uses an app server with no
  execution environments; it cannot dispatch the acting bot's tools.
- Run Everything replaces the discretionary legacy Ask fallback only after
  resource access is independently verified. Explicit rules, deny defaults and
  provider-local consent still apply. New device grants inherit approval behavior.
  Existing device Ask overrides remain inspectable and can be changed without granting additional resource
  access. Unknown legacy provenance is visible. Windows provider refusals explain
  the separate local-consent and task-control boundary.

## Verification boundaries

Local verification:

| Check | Result |
| --- | --- |
| Full CTest, unprivileged with real namespace support, including policy, Core/Bridge runtime, full application startup and rendered demo pages | 79 passed; zero failures/skips |
| Shared reviewer discovery, account reuse, private/shared identity, endpoint isolation and tool-free provider requests through actual Core | 24 assertions passed |
| Signed security configuration proof, selected-connection display and reviewable limits | 8 assertions passed |
| Reviewer lifecycle, paired account/restart identity and existing intent/rule behavior | 55 assertions passed |
| Rules, realistic evaluation contexts, manual activation/cards, stale proofs and budgets | 46 assertions passed |
| External strict evaluation fixture | 10/10 expected verdicts; zero unsafe allows |
| Android APK and unit tests | Build passed; 82 tests passed |
| Desktop production QML, including private-key destination races, failed-case polling and actual AppShell navigation | 70 tests passed independently |
| Web and extension production rendering | 15 captures; interaction assertions passed |
| Web production build/typecheck and extension syntax | Passed |
| Core-managed Codex → MCP gateway → signed production Windows adapter | 3 completed operations; zero discretionary phone asks; 11 negative/provenance checks passed |
| Compiled desktop + disposable Core, actual GUI writes and PIN signatures | Evaluated/manual activation, failed cases, restart and Models round trip verified; 20 captures |

The live Codex attempt used CLI `0.172.0-alpha.2` and model `gpt-6-luna`.
Discovery lists that model and its supported efforts, but actual inference was
rejected with HTTP 401 and an expired/replaced-session refresh error. The
environment's sign-in could not be refreshed. No successful real inference is
claimed. `scripts/judge_live_codex_smoke.py` reproduces real connection testing,
compiled evaluation, signed evaluated activation and restart verification when
a working sign-in is available.

Windows verification uses CI and disposable protocol/adapter and consent tests;
it does not establish physical desktop acceptance. Rendered
web/extension fixtures prove production UI behavior and layout; compiled desktop
with a disposable Core separately proves its actual application workflow.

Rendered web/extension evidence uses production scripts with deterministic RPC
fixtures:

- [Shared provider/model picker](evidence/reviewer-followup/web-reviewer-desktop.png)
- [Individual failed cases](evidence/reviewer-followup/web-evaluation-failed-cases-desktop.png)
- [Manual activation and applied receipt](evidence/reviewer-followup/web-reviewer-manual-override.png)
- [Extension applied receipt](evidence/reviewer-followup/extension-manual-override-highdpi.png)

Native desktop evidence uses the actual compiled app, normal PIN setup/unlock,
GUI configuration and existing PIN-backed signed approval controls. Core RPC
access in the driver is restricted to read-only verification. Local model
discovery/inference uses an explicit deterministic Ollama fixture.

- [Discovered shared picker](evidence/reviewer-native/03-shared-discovered-picker.png)
- [Readable signed activation](evidence/reviewer-native/08-guided-awaiting-independent-approval.png)
- [Individual failed cases](evidence/reviewer-native/10-failed-expected-actual-reasons.png)
- [Manual activation after restart](evidence/reviewer-native/16-exact-selection-and-manual-basis-survive-restart.png)
- [Existing manager retains the draft](evidence/reviewer-native/18-connection-manager-retains-unsaved-selection.png)
- [Hashes, asserted scenarios and exact execution boundaries](evidence/reviewer-native/verification.json)

The receipt distinguishes the completed main workflow from a successful focused
Models-route follow-up after OCR-only harness failures; it does not claim that
the original combined automation exited successfully. Independent source and
rendered reviews have no unresolved product findings.

With matching Qt builds, Python smoke dependencies, Pillow, Xvfb, xdotool and
Tesseract, the current driver is reproducible with disposable state:

```sh
env -u PYTHONPATH python3 desktop/tests/capture_security_core.py \
  --core build/daemon/jarvisd --sidebar build/desktop/cindro-sidebar \
  --display :94 --output /tmp/cindro-reviewer-captures \
  --workdir /tmp/cindro-reviewer-proof
```
