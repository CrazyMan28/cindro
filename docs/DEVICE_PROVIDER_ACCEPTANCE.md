# Distributed device provider acceptance

The Windows audit covers `main` at `f3aa2cf`, after the shared computer-use and browser changes in #770. It counts **280** distinct source registrations, including **49** Windows-only additions and **two** overrides. The provider routes **105** distinct registrations from that baseline and includes 13 additional lease, scope, transfer and workspace tools. The real Windows environment has 56 desktop and 13 Office tools, and the enrolled Chrome environment has 40 browser operations before lease and target tools. Counts overlap where a registration supports more than one environment. Installed dependencies, per-bot grants and live lending decide what an individual session can call. [Complete per-tool disposition](WINDOWS_PROVIDER_TOOL_MATRIX.tsv)

The results below were collected before the PR was narrowed to the actual Windows desktop and Chrome. The scope change has no additional acceptance run in this report.

| Verification | Result |
| --- | --- |
| Real Core daemon and MCP gateway with synthetic provider | The existing permanent conversation received an SSE catalog notification and discovered tools after selection. Pairing alone granted nothing. Signed approval unlocked a typed result. Duplicate operation keys returned the original receipt, and conflicting arguments were rejected. |
| Connection and action fixtures | Disconnect withdrew tools and left the known device visible. Reconnect restored unchanged approved tools, completed a durable wait, and used a matching authenticated receipt to reconcile an uncertain action without executing again. |
| Core restart and API catalog | The disposable Core preserved the permanent conversation and selected offline target across restart. It withheld remote tools until the provider authenticated again. A local Anthropic API protocol fixture verified that a Core catalog invalidation refreshes tools during the same model turn. |
| Bot and dual-boot isolation | Two permanent bot conversations used independent grants and target selections. The second bot could not inspect the first bot's action result. Two enrolled OS identities sharing one physical device label retired the previous live generation without redirecting the selected Windows target. |
| Authorization and replay fixtures | Stale catalog approval and stale invocations failed. Schema drift quarantined the catalog. A forged invocation signature was refused and frame replay retired the connection. Cancellation required confirmation. Grant withdrawal removed the device from the bot catalog, emergency stop disconnected it, and revoked keys failed authentication. |
| Core C++ | All 73 Core and daemon CTests passed. The existing MCP gateway and Action Continuation smoke suites also passed. |
| Windows engine suite | 129 tests passed on Linux. Four native Win32 cases are reserved for hosted Windows. The Linux suite combines Win32 and Office fixtures with real Chrome for Testing integration. |
| Browser baselines | Real headless Chrome for Testing on Linux ran both existing unpacked extensions against fixture pages. 91 passed and four skipped. These runs were independent of the paired Windows provider. |
| Native Windows desktop | All six headful tests passed. The hosted runner displayed the lending banner, captured an actual PNG, verified tagged native input, and revoked the lease on a separate input source. It also launched installed Notepad, typed text, read its UI Automation tree and verified the visible text with Windows OCR. The CI harness supplied desktop consent. [Windows CI evidence](https://github.com/CrazyMan28/cindro/actions/runs/46967038980/job/143770782408) |
| Installer | The hosted Windows installer workflow produced a test artifact at `7f22c84`. It ran the bundled provider application probe and Windows DPAPI self-test. [Installer run](https://github.com/CrazyMan28/cindro/actions/runs/46957225118) |
| Paired Chrome profile | The headless provider tests enrolled a disposable Chrome profile through the paired extension and verified multipart upload bytes, rejection of changed upload digests, download contents and status, refusal of cross-origin redirects, and restricted document expressions. They also exercised real Win32 document handles. The browser tests use local consent fixtures. [Windows Chrome run](https://github.com/CrazyMan28/cindro/actions/runs/46967038980/job/143770783346) |
| Credential rotation | The compiled Core and provider fixture preserved approval and grants across key rotation, denied authentication with the old key, verified the new key during emergency stop without authorizing execution, and verified explicit return to the personal Core desktop. |
| Office workspace scope | Core withheld a synthetic workspace tool until the device's folder grant was set, then bound the approved path to the signed invocation. Windows-engine fixtures exercised exact document selection, OOXML and range validation, and exports that preserve competing destination files. COM calls against an installed Office application remain open. |
| Real Core, Outpost relay and Go agent | The same authenticated MCP conversation saw the authorized agent in device inventory, routed a signed command to it, refused an approval bound to the replaced connection, and retained the offline device until the fleet grant was removed. The Go tests passed on Linux and the Windows agent test binary cross-compiled. |

Run the gateway fixture with `env -u PYTHONPATH uv run --with pynacl --with 'websockets>=15' --with 'cryptography>=44' python scripts/device_provider_smoke.py --jarvisd build/daemon/jarvisd`. It starts a disposable Core. The provider and approval phone use real protocols. A fixture imitates the Codex app-server and there are no authenticated model calls.

## Open acceptance

- Full physical acceptance of real-screen consent, held-input hand-back, application launch, UI Automation, OCR, spreadsheet and Office COM outcomes. [#585](https://github.com/CrazyMan28/cindro/issues/585)
- Advanced browser operations still need per-tool Windows acceptance. The paired profile limits expression evaluation to documented document reads, and downloads to bounded credential-free fetches. [#513](https://github.com/CrazyMan28/cindro/issues/513)
- End-to-end acceptance on the physical dual-boot Victus, including upgrade, sign-in startup, sleep, OS changes, user takeover, and background operation recovery. The Linux workspace has no configured Windows test VM or physical Victus access.
- Authenticated permanent Codex, Claude and API-provider sessions. The existing SSE gateway emits catalog invalidations. The API tool round refreshes after selection. No live provider credentials were available for this verification.
- Legacy Outpost fleet execution uses its existing signed route and local opt-in. A scoped Windows terminal and durable background operations inside a lent workspace require a workspace-contained process runner. A native Android execution adapter remains future work under the shared provider contract.
- Desktop Studio has provider inventory, pins, grants and lending controls. Android Tool Studio uses the same live read-only inventory for enrolled providers and leaves desktop lending and catalog mutations under the existing Core administrator boundary. Android UI acceptance requires a run of the updated build.

## Security review follow-up

Two independent source reviews covered Core transport and policy, and the native Windows and Chrome lending boundary. The follow-up hardens exact-operation policy checks, persistent permission writes, recovery of interrupted enrollment, Windows window and app binding, scoped Office document handling, Chrome navigation and observation, and hand-back. It also keeps legacy Outpost shell and capture under operator control on Core. The execution results above refer to earlier revisions. The review follow-up has source and syntax checks only. Windows, Chrome, Office and permanent-provider acceptance of this revision remain open.


## Windows product integration follow-up

See [the PR #772 integration audit](WINDOWS_LENDING_INTEGRATION.md) for the one-pair Settings workflow, scoped security changes, current test evidence and remaining physical acceptance. Earlier verification above does not establish acceptance of this follow-up.
