# E23 personal computer acceptance

## Cross-platform capability follow-up

The audit baseline is `0bad3670` on `main`, which includes #758 and #763–#766.
The generated matrix records each registration, implementation, execution target,
policy disposition and functional acceptance check. Matching tool signatures
document model compatibility. Live evidence below records the behavior exercised.
[Capability and acceptance matrix](COMPUTER_USE_CAPABILITY_MATRIX.md)

| Catalog | Baseline | Follow-up |
| --- | ---: | ---: |
| Linux engine with managed browser | 226 | 283 |
| Linux standalone engine | 223 | 280 |
| Windows standalone registration | 272 | 280 |
| Windows-only logical names with Linux counterparts | 0 of 49 | 49 of 49 |
| Core personal computer schemas before per-bot and dependency filtering | 68 | 125 |
| Core personal computer schemas with phone service | 73 | 130 |
| Typed native Core registry, Linux / Windows | 55 / 54 | 55 / 54 |

| Live test layer | Evidence |
| --- | --- |
| Core MCP and visible Chromium | The 11-check parity workflow passed. Core bound actual DOM and AX reads, changed a web control with a signed OCR click, produced `Aé漢🙂` through held and paced native input, and returned an exact 160,603-byte clipboard PNG. The full desktop OCR query took 952 ms including Core, MCP and capture. [Core parity smoke](../scripts/personal_desktop_smoke.py) |
| Sway and GTK4 | Actual modifier double-click, held Shift, separate mouse down/move/up, horizontal scroll, paced Unicode, and TSV, HTML and PNG round-trips. Signed MCP release fenced an old task. The native test suite passed five consecutive runs. [Input tests](../computer-use/tests/test_advanced_input.py) |
| Sway, GTK3 and Tesseract | Signed MCP exercised 15 screen and AT-SPI operations across two private desktop owners. OCR click changed a real control. AT-SPI wrote, toggled, expanded and selected controls, rejected a stale target and withheld observation during human takeover. [Observation smoke](../scripts/linux_desktop_observation_smoke.py) |
| LibreOffice on Wayland | Signed MCP exercised 13 Office and seven Calc interaction tools on Debian and Fedora 44. The smoke verified XLSX, ODS, DOCX, ODT, PPTX, ODP and PDF outputs and reopened the Office formats. Separate user, PID and network namespaces hid the engine endpoint and configuration from the document process. [Office smoke](../scripts/office_uno_smoke.py) |
| Sandboxed Chrome for Testing | 58 passed and four managed-only cases skipped in the side-panel extension parameterization. Both extensions exercised window and tab operations, DOM, AX, selectors, history and dialog handoff. Signed requests rejected stale dialogs and cross-origin history traversal. [Browser tests](../computer-use/tests/test_browser_vm_chromium.py) |
| Outpost Go and FastAPI | 22 assertions with a real 640×480 Xvfb PNG, capability changes, stale enrollment and client disconnect. Four Core-to-device tests exercised signed approvals, including a one-use PNG response that remained out of the approval record. Local authority withdrawal stopped the process group in 0.36 s in the final relay sample. Windows Go binaries cross-compiled for amd64 and 386. [Outpost](OUTPOST.md) [Fleet gateway smoke](../scripts/outpost_fleet_gateway_smoke.py) |
| Installed Windows or Fedora laptop | Pending #585 and #571. The current transport can lend scoped commands and observation when locally enabled. Core explicitly reports unavailable GUI routes. |

The Core parity lab discovered 105 computer schemas for the executive before
and after wake. LibreOffice was unavailable on that Core host, so its twenty
tools were hidden. A separate signed lab exercised those tools against installed
LibreOffice. With the global computer setting off, the live gateway advertised
104 computer schemas each for seven sleeping identities and withheld the
inline-share wrapper. Total discovery was 153 for the executive and 143 for
each specialist. Cold executive wake took 2.04 s. The active desktop cap was
two. All 73 Core and daemon CTests passed in the Debian build.

The component measurements are from a disposable Debian Cloud machine.
At idle the measured Core desktop process trees used 182.58 MiB RSS and a
median 0.01 CPU cores over ten seconds.
Observed OCR latency was 271–422 ms on a cache miss and 47–90 ms on a cache
hit. Three miss samples used 259–337 ms CPU and two hit samples used 42–56 ms
CPU. The 12-node AT-SPI fixture took 49–103 ms. Chromium bridge startup took
1.65 s. Across 30 warm calls per operation, median/p95 was 6.60/35.13 ms for
click, 3.45/14.08 ms for selector wait, 8.17/32.77 ms for DOM snapshot and
5.77/18.28 ms for AX snapshot. Cold Calc startup took 2.48 s. First Writer
and Impress operations took 1.53 s and 1.36 s, with most warm UNO calls at
106–350 ms. LibreOffice used 538.8 MiB RSS and 1.0% of one CPU in a one-second
idle sample with the three applications and several documents open.

In the Fedora 44 container, the packaged LibreOffice Calc desktop entry
opened a verified document in 2.21 s. Office status took 69 ms before launch
and 188 ms after opening the three applications. LibreOffice used 543.8 MiB
RSS and 2.0% of one CPU in a one-second idle sample with open documents.

The full Core workflow also passed 37 checks, including two simultaneous
bot desktops, paired-client streaming, actual Action Manager cancellation,
human takeover and handback, and persistence across Core restart. The first
thumbnail frames took 164 ms and 133 ms. A suspended desktop resumed with
its existing browser in 571 ms. The following medians came from separate
ten-second Linux process-tree samples.

| Core lab workload | PSS, MiB | CPU cores |
| --- | ---: | ---: |
| Idle desktop | 149.96 | 0.01 |
| Idle visible Chromium | 634.78 | 0.05 |
| Active browser tools | 639.95 | 0.17 |
| Two active desktops | 1,018.17 | 0.16 |
| Two thumbnail streams | 1,018.95 | 0.15 |
| One 960 px live stream at 4 fps | 994.04 | 0.34 |
| Two active desktops with a third suspended | 1,121.33 | 0.05 |

The lab used the repository's explicit unmanaged-resource setting and retained
the operating-system isolation boundary. Production cgroup and streaming
capacity measurements remain part of #561 and #645.

Remaining acceptance includes browser spreadsheet adapters with cell read-back
(#769), protected Vaultwarden browsing (#768), authorized laptop GUI end-to-end,
physical Windows native and Fedora installed application checks, authenticated
providers, and the R710's managed cgroups, concurrent workloads and streaming
measurements. The authenticated Codex attempt opened the disposable Core desktop,
but Codex could not refresh its access token, so no model tool calls completed.
The legacy vault fill shares a writable profile and local DevTools endpoint with
its browser session. A protected broker-owned profile is required before Core
can offer vault fill to a standing bot that also has terminal, screenshots,
OCR or browser script access. Native window capture reads visible compositor
pixels and can include an overlapping window. A spreadsheet on the Linux
computer can be edited directly through Calc. Browser spreadsheet ranges still
require provider-specific validation or independent visual verification.

## Evidence from #763–#766

This report separates real cloud execution from authenticated-provider and
installed-device acceptance. The baseline was main `cadd3d4`, including the
Action Manager from #758. Initial implementation landed in #763; #764 repairs
the packaged Fedora smoke's obsolete synchronous diagnostic. Follow-up acceptance fixes address native input, window targeting, durable
revocation and application access to engine endpoints.

## Implemented boundary and tools

[ADR 0006](adr/0006-personal-desktop-isolation.md) records the selected rootless
bubblewrap architecture: private user, mount, PID, network, IPC and UTS
namespaces; curated readonly runtime; persistent bot/domain home, profile,
downloads and app state; private authorized workspace working copies; exact
public host/port egress; signed per-call engine grants. Core/provider files,
Core signing authority, management sockets and other bot roots are absent.
Chromium's sandbox stays enabled. No privileged container service or per-bot VM
is required. [Tool inventory](NATIVE_TOOL_INVENTORY.md) lists the exact operations.

| Capability | Baseline | Current |
| --- | ---: | ---: |
| All Python engine registrations | 223 | 226 |
| Personal desktop engine capabilities exposed by Core | 4 observation operations | 61 |
| Desktop / DOM-CDP browser / visual browser / background / LSP | restricted subset | 22 / 18 / 13 / 6 / 2 |
| Core worker adapters / wake and inline-share wrappers | 0 / 1 | 5 / 2 |
| Personal computer family without phone service | restricted subset | 68 |
| Personal computer family with existing phone adapters | conditional | 73 |
| Typed native registry, Linux / Windows Core | 55 / 54 | 55 / 54 |

Actual tools/list results from seven disposable standing identities, before and
after wake, were stable: executive 117 total (68 computer, 42 native-prefixed,
seven other Core tools); each of six specialists 107 (68 computer,
37 native-prefixed, two other Core tools). The 68 comprise 31 browser,
six background, five worker and 26 other computer/helper schemas. These are
measured fixture permissions, not a promise that every installed bot receives
every permission. Revocation and live execution checks still apply to cached
schemas. The phone service was absent in this run.

## Real execution evidence

`personal_desktop_smoke.py` runs disposable Core instances, real Sway, visible
Chromium with its actual bridge extension, actual authenticated MCP requests
and paired protocol clients. Its provider is explicitly a protocol fixture.
There is no simulated desktop or mocked browser in these checks.

| Check | Evidence |
| --- | --- |
| Asleep to ready, permanent conversation | Cold wakes 1.842 s and 1.614 s; RPCs remain responsive |
| Actual browser DOM and visual input | Real form read-back, native pointer focus and trusted keyboard input |
| Transfers and applications | HTTPS download verified as 577 actual bytes; foot opens; terminal inspects the downloaded file and writes a persistent marker |
| Durable background actions | Action stays executing until actual process exit; human takeover freezes its counter; hand-back resumes it; cancellation stops the namespace and counter |
| Inline screenshots | Actual nonblank screenshot pixels, durable inline attachment and history after restart |
| Two independent bots | Different visible page colours, compositor/browser identity and selected streams |
| Live relay | First frames 163 ms and 116 ms; bot switching and disconnected paired clients exercised |
| Core restart persistence | Browser cookie, downloads, private working files and screenshot history survive |
| Seven standing identities | Same catalogs asleep/awake; active pool remains two |
| Suspension and wake | Three identities with two active; authorized wake in 491 ms retains browser DOM state |
| Worker borrowing | Second worker queues; parent cannot compete; former worker loses access; parent resumes after hand-back |
| Ephemeral workers | Separate computer; out-of-task terminal denied; cancellation removes access and processes |
| Failed worker startup | Provider failure before computer admission preserves the parent's browser |
| Worker task intersection | Old worker cannot automatically inherit a later parent task's domains |
| Workspace views | Secrets, symlinks and Unix sockets absent; private edit survives restart without publishing; stale host revision refused; fresh native CAS publication succeeds |
| Adversarial OS attempts | Actual MCP checks deny Core config/database, another bot's file, host fixture, management socket and host loopback |
| Permission revocation | Running commands stop; model tools are denied; old queued desktop-worker approvals cannot revive after off/on; Studio explains the restriction |
| Engine endpoint integrity | Actual GUI applications and terminal commands cannot unlink or replace engine sockets or configuration |
| Malicious webpage | Core withholds actual injected page instructions; this is boundary verification, not a claim of model prompt-injection immunity |

The full workflow completed 33 checks. Separate workers, workspace, pool and
security modes exercise the additional rows above. Separate component samples measured Sway/supervisor at 48.520 MiB PSS,
engine/supervisor at 104.947 MiB PSS and Chromium at 356.768 MiB PSS.
The resource measurements and their accounting limitations are in [ADR 0005](adr/0005-bot-desktop-footprint.md).
The lab's public proxy CA was imported only into disposable browser trust stores;
TLS verification and Chromium sandboxing were not disabled.

## Regression verification

- Full core/daemon CTest: 73/73 passed. Final cancellation and pre-onboarding
  MCP diagnostic regressions also passed.
- Full hosted Fedora engine suite after the final atomic window-resize fix:
  1,200 passed, 26 optional tool/network or laptop-extension skips. The real
  Chromium/extension lab remained required. A separate unprivileged run passed
  all 60 real Sway capture, input, workspace and window-control checks.
- Strict real Chromium/extension suite in the actual namespace boundary:
  50 passed, four intentional laptop-extension skips; sandbox enabled. Final
  window/geometry changes also passed focused real Sway/Chromium checks.
- Namespace packaging/security checks: 55 passed; final complete packaging
  run with real namespaces/Chromium enabled: 121 passed, 11 skips because
  the Cloud host lacks age/age-keygen and ShellCheck.
- Real Sway window regression verifies activation, movement, resize,
  fullscreen/restore, close and stale-ID refusal. Real pointer regression
  verifies focus goes to the clicked application. Floating, resize and move
  use one Sway transaction: separate IPC requests could overwrite the resize
  with the application's initial size. The regression requires the requested
  640-pixel width to remain settled and rejects any failed subcommand.
- Android APK and 73 unit tests passed; Qt desktop build and six offscreen
  page checks passed. Hosted Android tag build passed after one transient
  dependency-resolution retry.
- Actual pinned Codex CLI acceptance passed with native file/image/shell tools
  absent from every Core role, MCP screenshot pixels retained, and the existing
  exec thread resumed through the MCP-only app-server with the same ID/history.
  The endpoint was a disposable protocol fixture, not a remote model.
  A separate actual pinned-CLI probe confirmed project-local foreign MCP
  configuration stays disabled with Core's isolated, untrusted configuration.
- The final worker run passed all seven checks on a fresh sequential retry
  after one disposable engine readiness timeout. Earlier worker acceptance
  against the same isolation fixes also passed; the timeout is retained in
  the test evidence rather than counted as a pass.
- Actual daemon MCP/SSE smoke passed live catalog revocation/rediscovery,
  signed actions, schema quarantine and audit checks.
- Static acceptance/trace/design checks passed. The broad redesign suite
  still has pending hardware and other-epic criteria; those are not silently
  marked complete by this report.

## Remaining acceptance and limits

The available Codex login returned HTTP 401 both through Core and in an
independent direct CLI check, before any model tool call. The user declined
reauthentication and requested all other tests continue. No authenticated
Codex model workflow is claimed. The packaged release smoke uses the real
Codex CLI with a disposable protocol endpoint, not a real remote model.
Claude's generated gateway configuration is covered by code/tests; an actual
authenticated Claude conversation remains unverified.

Physical Windows/Linux/Android desktop viewing, touch/MFA hand-back and
installed-device reconnect remain required. Native builds, emulator checks
and protocol clients do not substitute for those physical tests.

The cloud lab explicitly enabled unmanaged resource mode while retaining OS
isolation. Installed Fedora cgroup quota/OOM/freezer enforcement, nested
namespace quota protection and R710 chat/scheduler headroom measurements remain
required. Seven identities were tested; seven active desktops were not.

Private working copies publish UTF-8 text through existing revision-checked
workspace tools. Binary/whole-directory automatic publication is not provided.
Non-HTTP protocols and private/LAN destinations need separately scoped brokers.
There is no per-bot persistent-disk quota; CPU/RAM/task limits do not imply one.
Explicitly authorized JavaScript, CDP and terminal code can access the bot's own
authorized session data. OS isolation protects Core's authority; it does not
prove arbitrary approved code cannot read its own site's credentials. Strong
cancellation may cold-stop the entire owner computer; persistent files remain,
but unsaved application state is not guaranteed after cancellation or OOM.

Keep #550, #561, #572, #645 and #761 open for their outstanding installed or
physical acceptance. Broader #580/#582 work is not closed by these E23-specific
changes. Close other issues only after their corresponding fixes have landed
and their actual criteria are verified.
