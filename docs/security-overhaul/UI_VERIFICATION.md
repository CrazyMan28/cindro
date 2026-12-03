# Security & Permissions UI verification

The desktop implementation uses the same production QML on Linux and Windows.
Security & Permissions contains Overview, Rules, Access, Activity and Advanced.
The Core remains the source of truth for operating modes, effective bot settings,
rules, resource access, reviewer health and decisions.

## What changed

- Overview shows the global operating mode, actual reviewer lifecycle and bot
  inheritance. It explains degraded Auto-review rather than labeling a saved
  profile active. Core diagnostics identify restrictions and recovery actions.
- Rules are written in natural language, grouped into Always ask, Allow without
  asking and Never allow. Creation and editing require a Core interpretation
  preview. Original text, bot scope, enablement, conflicts and enforcement are
  visible; unsupported contextual rules block Run Everything activation.
- Access uses real bot IDs and effective mode/override data. Existing orphaned
  grant identities remain explicitly labeled legacy access. Accounts, device
  sharing, shared-folder permissions and MCP managers are embedded and use their existing authoritative
  APIs. A resource grant never changes global approval mode.
- Activity displays actual recorded decisions and reviewer calls. It explicitly
  identifies its bounded latest-200 window; bot, decision, task/tool/resource and
  time filters apply to that window. Live pending approvals are shown separately
  from historical actions sent for approval; answered or expired requests are
  never labeled currently awaiting approval.
- Advanced retains existing exact restrictions, the legacy tool/application
  store, task authorizations, stop switches and integrity checks. The old Server
  setup permission editor and duplicated model classifier controls were removed
  from their old locations. Personal notification modes are labeled Focus &
  quiet hours to distinguish them from action approval.
- Reviewer configuration follows Configure → Test connection → Run safety
  evaluation → Review and activate. Timeout, concurrency, request/token limits
  and an explicitly estimated cost budget map to persisted backend fields.
  API keys are masked, never read back, and unsaved credentials are cleared when
  changing provider or endpoint.
- Approval-method setup is in the same Overview, with a direct action from reviewer
  activation. The recovery PIN manager requires 6–12 digits, confirmation and
  the current PIN for changes. Fields clear on submission/disconnection. Real
  phone enrollment and lockout determine availability; revoking a lost approval
  phone requires an explicit confirmation. The same authoritative PIN supports
  desktop unlock; both obsolete Settings PIN editors were removed. A pending independently signed PIN change is never called saved.
- The chat composer provides an explicit next-message **Start a new task** option.
  It tells the user to restate their complete request, binds the replacement to
  the exact queued message and clears the toggle on session changes. Eligible
  standalone coding chats also expose a native **Project…** folder picker. On Linux,
  Archive has **New project chat**, and local coder rows resume Chat while their
  explicit Replay action remains available. New project chats open project selection
  before a task is sent; remote
  Core conversations use the registered workspace manager instead.
- Approvals always show the reason for interruption plus available task, mode,
  reviewer and rule context. Reusable permissions require a scope confirmation.
  Independent configuration proofs are rendered inline, including phone/PIN
  recovery. A pending proof is never reported as a completed settings write.

## Rendered and functional checks

`desktop/tests/test_security_permissions.py` loads the **production QML** in Qt
Quick. Its RPC Bridge is an explicit fixture, not a real Core. These tests prove
layout, keyboard/focus behavior, dialogs, validation, controls' RPC payloads and
truthful UI handling of lifecycle/pending/error responses. They do not prove
model inference, OS access, device consent or backend authorization; those need
the live Core suites documented in VERIFICATION.md.

The viewport matrix covers 320×600, 460×720, 960×800 and 1440×900 across all five
sections. Checks include scrolling, non-elided text bounds, long rule text and
lists, empty activity, embedded account/device/MCP panes, error retention,
preview-before-save, async safety evaluation, signed activation, mode changes
and independent authorization. Additional runs use Qt scale factors 1.5 and 2. Conflict tests consume the actual
Core RPC shape (`rule_ids`, `possible`, `reason`), not invented per-row fields.

Reproduce with PySide6 and pytest installed:

```sh
env -u PYTHONPATH python -m pytest desktop/tests/test_security_permissions.py -q
QT_SCALE_FACTOR=1.5 env -u PYTHONPATH python -m pytest desktop/tests/test_security_permissions.py -q -k 'initial_render or rule_preview'
QT_SCALE_FACTOR=2 env -u PYTHONPATH python -m pytest desktop/tests/test_security_permissions.py -q -k 'initial_render or rule_preview'
```

Set `CINDRO_QML_CAPTURE_DIR` to retain renderer captures. The representative
images below use the test Bridge's labeled fixture state. They are visual
evidence only, not claims that a production reviewer is connected. The before
captures load the original main-branch PolicyPage with equivalent fixture data.

| Before | After |
| --- | --- |
| ![Previous permissions page](evidence/ui-overview-before.png) | ![Unified overview](evidence/ui-overview-after.png) |
| ![Previous technical advanced controls](evidence/ui-advanced-before.png) | ![Progressively disclosed advanced controls](evidence/ui-advanced-narrow.png) |

| Rules | Effective bot access |
| --- | --- |
| ![Natural-language rules](evidence/ui-rules-narrow.png) | ![Bot inheritance and restrictions](evidence/ui-access-narrow.png) |

![Core interpretation preview](evidence/ui-rule-preview.png)

![Independent configuration authorization remains pending until applied](evidence/ui-independent-authorization.png)

## Compiled desktop and real Core

The compiled Linux desktop was launched against disposable real Core instances.
The app lock remained enabled; every capture app was unlocked through its actual
recovery PIN UI, including after Core restart. The capture driver exercised real
reviewer configuration, connection check, server-owned evaluation, signed
activation, global mode, fresh bot inheritance, natural-rule interpretation and
persistence. Its independent reviewer is an explicitly deterministic HTTP fixture;
these results verify the execution path, not the judgment of a production model.

A separate fresh Core had **no conversation seeded**. Actual native interactions
completed PIN setup/unlock, Archive → New project chat → Project modal → directory
picker → Use project. Core verified that the writable scope exactly matched the
selected disposable folder. A real composer send completed through the deterministic
Codex app-server fixture and returned `reply 1`; this is transport/UI evidence,
not a claim of production inference or file editing. The primary Security PIN
manager also changed the PIN through the actual GUI, cleared its fields and
reported the real successful Core response. Core verified the new PIN. The final
Core and GUI snapshots restored the selected project and changed PIN across restart;
normal UI unlock and automatic archive refresh on return also passed.

Metadata and individually inspected screenshots are in
[`evidence/native-desktop`](evidence/native-desktop), with binary/source hashes and
explicit fixture boundaries. No production Core, account, personal device or file
was changed. Android and iOS have separate build/UI evidence.

The reviewer/mode/restart capture is reproducible with matching native Qt builds,
Python smoke dependencies, Xvfb and xdotool:

```sh
Xvfb :97 -screen 0 1440x900x24 -nolisten tcp &
env -u PYTHONPATH python desktop/tests/capture_security_core.py \
  --core build/daemon/jarvisd --sidebar build/desktop/cindro-sidebar --display :97
```

![Compiled desktop, signed active reviewer](evidence/native-desktop/native-overview-active.png)

![Global mode and reviewer survive Core restart](evidence/native-desktop/native-overview-after-restart.png)

![Fresh local project conversation and explicit task scope](evidence/native-desktop/native-project-selected.png)

![Real composer completion through the explicit model fixture](evidence/native-desktop/native-project-task-complete.png)

![Primary Security PIN manager saved through Core](evidence/native-desktop/native-security-pin-saved.png)

## Independent UI review corrections

- Dialog height now includes actual header, padding and spacing; a real mouse
  regression test verifies that Run Everything confirmation remains clickable.
- The natural-language rule field lets Tab/Shift+Tab leave the editor. A real
  keyboard traversal reaches Preview and triggers the RPC with Return.
- Shared folders are manageable inside Access using the existing signed
  workspace APIs. Local folder-sync controls wrap at narrow widths.
- Saved and previewed rule conflicts show the backend's possible/confirmed
  distinction, explanation and the other rule's original language.
- History filters prefer canonical bot identity. Live pending approvals and
  historical escalation decisions have distinct labels and data sources.

Latest complete desktop production-QML run: **50 passed**. The targeted proof
update rerun also passed after approval IDs were added to configuration result
signals. Shared Windows-sharing QML regression: **6 passed**. Both scale-factor
runs passed their overview/rule-preview checks. These results do not replace the
compiled Bridge/native Core checks below.

![Recovery PIN setup in primary Security](evidence/ui-recovery-pin-setup.png)

![Live pending approval section](evidence/ui-activity-pending.png)

![Folder permissions in the same security area](evidence/ui-shared-folders.png)

![Conflicts using Core's actual response shape](evidence/ui-conflict-preview.png)

![Approval scope and reason](evidence/ui-approval.png)

![Run Everything explicit-rule limitation disclosure](evidence/ui-run-mode-disclosure.png)

The native `desktop_runtime_test` additionally exercises the real C++ Bridge over
WebSocket fixtures: a proof-gated session start waits for its exact initiating
approval, keeps the queued message/images/task-scope flag, ignores another
client's result, cancels adoption after rejection or navigation, and recovers an
applied-but-undelivered result from the safe ApprovalStore receipt after a real
socket reconnect. The rebuilt test passed in the final **79-test CTest run
(100% passed)** and again in the six-test check after the final metadata correction
(100% passed); desktop runtime completed in 17.97s and 18.6s respectively.
