# Secondary security surfaces

Android's primary Settings → Security & Permissions route replaces the former
read-only Auto mode screen. The legacy server settings screen links to the same
route; the prompt-only permission dial and separate raw rule editor are removed
from its normal flow. iOS Settings, the web settings page and the extension panel
use the same Core configuration and activity APIs.

The clients distinguish Core's global operational status from reviewer health,
show runtime diagnostic issues and recovery destinations, preserve explicit bot
restrictions, and display canonical task/bot/effective-mode decision context with
legacy fallbacks. Rules keep their original text and offer Core interpretation
previews. Contextual and indirect-rule limitations remain visible in Run
Everything. Reviewer setup includes secure credentials, timeout, concurrency,
call/token limits and estimated cost controls. Changing a provider or endpoint
clears the credential draft. Pending protected changes are described as awaiting
independent approval and do not change the displayed effective configuration.
Signed-approval resolution and configuration-change events reload the actual
Core snapshot. Saved conflict groups identify their original rule text; safety
evaluation reports show case totals, unsafe allows, invalid replies and each
case's expected and received verdict.
An unsaved reviewer draft disables testing, evaluation and activation until it
matches the saved profile. Rule edits require a successful interpretation preview;
changing the text or bot scope invalidates that preview.

Chat's **Start a new task** option binds an explicit scope replacement to the
next message. Android's offline outbox retains that flag with the same request
ID. The extension sends the user's actual words separately from untrusted
browser title/URL metadata; browser content is not promoted into the signed user
request.

## Local checks

- Android: `assembleDebug testDebugUnitTest -PincludeEmulatorAbi` built the
  production APK and passed 82 unit tests. The APK reports package
  `com.cindro.app.debug`, version `0.27.2` (86), minimum API 30 and target API 36.
  Android Build Tools verified its debug signature. This establishes neither
  published-release signing continuity nor a physical device installation.
- Web: TypeScript checking, the existing five Bun tests and the production Vite
  build passed. `scripts/security_surface_ui_smoke.py` exercised actual web and
  extension scripts with explicit RPC fixtures and mocked Chrome APIs. It
  checked server-bound mode/rule/reviewer changes, canonical diagnostics and
  activity fields, pending approvals, credential-draft clearing, rule rejection,
  saved conflict associations, failed evaluation results and successful retry,
  configuration refresh after independent approval,
  saved-profile workflow guards and mandatory fresh rule previews,
  safe rendering of untrusted rule text, extension request provenance, error
  recovery, keyboard dialog dismissal, narrow/wide layouts and 2× display scale.
  Representative screenshots and the machine-readable fixture report are in
  [evidence/mobile-web](evidence/mobile-web/).
- Swift: the 47 source/test files parse without syntax errors. Canonical approval
  bytes, stale/foreign challenges, scope escalation, integer validation, default
  activation state and canonical decision-context tests are included for Xcode.
  Linux parsing is not a substitute for an Xcode build or Apple hardware tests.

## Actual Xcode CI

[Run 47105148844](https://github.com/CrazyMan28/cindro/actions/runs/47105148844)
at `43a1b59f` built the app and test bundle for the unsigned iOS Simulator and
passed **17 XCTest tests, zero failures**: three CryptoTests, eight ProtocolTests
and six SecurityConfigurationTests (4.696 s). Coverage includes canonical
approval bytes, action/revision/scope binding, stale or foreign rejection,
authoritative decision and reviewer fields, conflicts, safety evaluation and
effective restrictions/activation. CI found and corrected the long SwiftUI
alert expression and Section initializer that Linux syntax parsing could not
type-check. The simulator run verifies neither physical Face ID/Secure Enclave
prompts nor native UI screenshots. Tagged archive/IPA/signing steps did not run.

## Native verification

`scripts/android_security_ui_smoke.py` installs the production APK and drives the
real application against a disposable Core. It supports an existing Core build
container through a loopback-only stdio relay; it does not widen Core's bind
address or publish a port. Its checks cover actual mode writes, natural-language
rule persistence, real decision history, restart persistence, pairing retention
after a same-key debug reinstall, and small-window/large-text rendering.

Example, after building Core and booting a disposable Android emulator:

```sh
env -u PYTHONPATH python scripts/android_security_ui_smoke.py \
  --jarvisd /workspace/cindro/build/daemon/jarvisd \
  --container cindro-build \
  --apk /workspace/cindro/android/app/build/outputs/apk/debug/app-debug.apk \
  --adb /workspace/toolchains/android-sdk/platform-tools/adb
```

Native execution is recorded separately from the frontend fixture report. The
local Cloud computer has no KVM device. Forced software emulation was attempted
with API 36, then API 30, including warm boots, one and two virtual CPUs and a
reduced display. API 30 reached PackageManager and rendered its real starting
screen, but its system-server watchdog restarted Android repeatedly, including
a third cycle without installation pressure, before a stable APK
installation. Installation attempts failed in the emulator's PackageManager
with an unavailable internal service or broken pipe as that process died. The
native application acceptance suite has **not passed locally**; these framework
failures are not reported as an app installation or UI pass. Local evidence and
the test report distinguish this from the 82 passing JVM tests and frontend
fixture verification.
The frozen real Core did pass a separate isolated integration check through the
same loopback docker-stdio relay: authenticated overview, an actual global-mode
write, and a fresh authoritative overview confirmed the changed mode. This
validates the test transport; it does not establish a native application pass.

No physical phone or personal device is modified. The acceptance script rejects
physical-device serials and only targets a named disposable emulator. The
existing Android release-signing work in PR #767 is separate; debug builds do
not prove an upgrade over an APK signed with another key.
The existing accelerated Android CI emulator job runs this security acceptance
after onboarding and uploads its captures under `security/`. Only that
disposable debug app's data is cleared between the two initial pairing flows.

iOS signed approvals use per-use authenticated, non-exportable Secure Enclave
P-256 keys, with an independently authenticated device-passcode key offered only
after unavailable biometrics. Core verifies the same action/revision/expiry/scope
binding as Android. Simulator has no software signing fallback. Xcode CI and a
physical Secure Enclave device must verify the native key lifecycle and prompts.
