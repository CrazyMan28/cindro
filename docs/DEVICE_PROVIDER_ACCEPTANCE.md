# Distributed device provider acceptance

Baseline `main` was `0bad3670` (#766). The Windows tool audit found **272** unique registrations, including **49** Windows-specific additions and **two** shared-tool overrides. **Two** Windows backend operations are wired through Core in this change. [Complete per-tool disposition](WINDOWS_PROVIDER_TOOL_MATRIX.tsv)

The independent parity branch in [#770](https://github.com/CrazyMan28/cindro/pull/770) reports 280 Windows source registrations with its eight added shared browser operations. It owns the common computer-use semantics and browser schemas. The Windows matrix here covers the audited main baseline.

| Verification | Result |
| --- | --- |
| Real Core daemon and MCP gateway with synthetic provider | The existing permanent conversation received an SSE catalog notification and discovered tools after selection. Pairing alone granted nothing. Signed approval unlocked a typed result. Duplicate operation keys returned the original receipt, and conflicting arguments were rejected. |
| Connection and action fixtures | Disconnect withdrew tools and left the known device visible. Reconnect restored unchanged approved tools, completed a durable wait, and used a matching authenticated receipt to reconcile an uncertain action without executing again. |
| Authorization and replay fixtures | Stale catalog approval and stale invocations failed. Schema drift quarantined the catalog. A forged invocation signature was refused and frame replay retired the connection. Cancellation required confirmation. Grant withdrawal removed the device from the bot catalog, emergency stop disconnected it, and revoked keys failed authentication. |
| Core C++ | All 73 Core and daemon CTests passed. The existing MCP gateway and Action Continuation smoke suites also passed. |
| Windows engine fixtures | 111 existing engine tests passed with mocked Windows prerequisites on Linux. The provider's app and Office backend calls were also exercised with mocks. |
| Browser baselines | Real headless Chrome for Testing on Linux ran the unpacked extensions against fixture pages. 82 passed and four skipped. Another 36 browser safety and HTTP tests passed. These runs were independent of the device provider and did not exercise Windows Chrome. |

Run the gateway fixture with `env -u PYTHONPATH uv run --with pynacl --with 'websockets>=15' --with 'cryptography>=44' python scripts/device_provider_smoke.py --jarvisd build/daemon/jarvisd`. It starts a disposable Core. The provider and approval phone use real protocols. A fixture imitates the Codex app-server and there are no authenticated model calls.

## Open acceptance

- Windows Sandbox provisioning as a provider, persistent isolated Windows application environments, real-screen consent and takeover, and actual input, UIA, OCR and Office outcomes. The local Sandbox has a different trust boundary and Office is intentionally unavailable inside it today. [#571](https://github.com/CrazyMan28/cindro/issues/571) and [#585](https://github.com/CrazyMan28/cindro/issues/585)
- Windows Chrome and extension execution with exact device, profile, window, tab, origin and document checks, vault protection, transfers and scoped browser authority. The gateway exposes zero Windows Chrome operations in this change. [#513](https://github.com/CrazyMan28/cindro/issues/513)
- End-to-end acceptance on the physical dual-boot Victus, including upgrade, sign-in startup, sleep, OS changes, user takeover, and background operation recovery. The Linux workspace has no configured Windows test VM or physical Victus access.
- Authenticated permanent Codex, Claude and API-provider sessions. The existing SSE gateway emits catalog invalidations. The API tool round refreshes after selection. No live provider credentials were available for this verification.
- Operator Outpost fleet execution and Android remain separate from the new provider adapters. Device credential replacement currently uses revocation and re-enrollment. Auto routine authorization is still gated on a verified device-local isolation and resource boundary.
- Desktop Studio has provider inventory, pins, grants and lending controls. Android Studio changes and hosted CI results require separate acceptance.
