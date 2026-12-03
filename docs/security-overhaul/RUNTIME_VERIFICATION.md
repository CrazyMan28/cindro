# Integrated runtime verification

The latest passing runs cover **15 real-Core runtime suites and 412 passing assertions**. [Machine-readable results](evidence/runtime/results.json) include exact commands, condensed assertion logs and SHA-256 hashes of the full disposable-workspace logs. These checks ran at coherent implementation checkpoints; the selected-file publication restriction was rerun against its final C++ fix. The results do not claim every suite ran against that last binary hash.

Core, its stores, signed intent, gateway, approval registry, device authentication and execution continuations are real. Model replies, independent-reviewer responses and the remote Windows operating system are deterministic protocol fixtures. Local desktop rendering, private Sway capture/input and Office files use actual applications. No production Core, personal computer or phone was changed, and these runs do not establish live vendor inference or physical Windows/phone consent.

## Core and client suites

All commands use `env -u PYTHONPATH` in the disposable Fedora 44 `cindro-isolation` environment, Qt 6.11, and `--jarvisd build/daemon/jarvisd --keep`. The two GUI suites also use the compiled `build/desktop/cindro-sidebar`.

| Suite | Passing scope |
| --- | --- |
| [Connector actions](evidence/runtime/connector_actions.txt) | Signed calendar writes, account/credential changes, bound workspace receipts, draft publication, negative and quoted requests, task replacement, repository/base/file restrictions, replay and revocation |
| [Action continuations](evidence/runtime/action_continuation.txt) | Signed wait/notify/silent actions, Core process loss, independent conversations, grouped outcomes, cancellation, real reminder delivery, standing permission lifecycle and paired-phone activity |
| [Native capabilities](evidence/runtime/native_capabilities.txt) | Session-scoped catalog, native memory/team/workspace/account tools, grant revocation and restart-safe signed actions |
| [MCP gateway](evidence/runtime/mcp_gateway.txt) | Session audiences, bearer isolation, redaction, explicit Ask/Deny, exact-once effect, schema quarantine, notifications and stdio confinement |
| [Device provider](evidence/runtime/device_provider.txt) | Actual enrollment and signed provider transport, SDK discovery, pinned schemas, lending/grants, remote effects, restart/reconnect, key rotation, revocation and emergency stop; the OS and local-consent inputs are fixtures |
| [Reminders](evidence/runtime/reminder.txt) | Core time zone, signed deadline anchoring, actual due delivery to phone/laptop protocol clients, reconnect and late approval |
| [Chat widgets](evidence/runtime/chat_widgets.txt) | Scoped model presentation, actual Core data, authenticated media, signed proposals, state/revision persistence and transient live patches |
| [Phone setup](evidence/runtime/phone_setup.txt) | Actual paired protocol, recovery PIN rules, phone lending, capability boundaries and executive setup lifecycle |
| [Onboarding](evidence/runtime/onboarding.txt) | App-server protocol, context across turns, scoped native cards, persistent setup and model/fallback behavior |
| [Onboarding pairing](evidence/runtime/onboarding_pair.txt) | A real QR and paired protocol client, same executive conversation, compiled desktop rendering of both specialist and pairing cards, no setup QML errors |
| [Workspace conflicts](evidence/runtime/workspace_conflict.txt) | Actual broker revisions and conflict-preserving client behavior |
| [Workspace retention](evidence/runtime/workspace_retention.txt) | Actual deletion/retention and authorized-root boundaries |
| [Workspace runtime](evidence/runtime/workspace_runtime.txt) | Production desktop sync in both directions over a signed device WebSocket, credentials excluded, conflict preservation and repeated launches |
| [Video review migration](evidence/runtime/video_review.txt) | Actual bundled skill/commands, raw Engine rejection, migration of historical SQLite proposals with user-authored content preserved |
| [Desktop relay](evidence/runtime/desktop_relay.txt) | Actual private Core Sway desktops and decoded JPEG streams, phone compatibility, thumbnail/live caps, repeated subscriptions, two authenticated desktop clients with separate watch ownership, distinct bot gateway audiences and capacity protection |

The final connector rerun used daemon SHA-256 `100b89e9a3b23517e7a106942a9129232b41471b4c56c079e2899de818501ff3`. It reproduces the previously failing **selected-file Ask rule under an allowing active reviewer** and now observes `mandatory_ask` plus a pending signed approval. Its original assertion remains intact. Automatic publication, different destinations, stale receipts, changed remote files and mid-publication revocation are checked alongside it.

The device-provider SDK catalog assertion failed once at an earlier implementation checkpoint. Three subsequent complete runs passed, including two consecutive runs against the publication-fix binary. The test retains the original assertion and captures SDK, same-transport raw and fresh-transport raw catalog diagnostics if this recurs. These results establish the successful reruns, without claiming a separately isolated cause for that initial miss.

## Fixture and lifecycle corrections

- The shared Codex fixture now speaks the actual app-server JSONL protocol: initialization, thread start/resume, streamed messages, usage, delay/cancellation and persistent turn counters. Legacy exec fixtures and explicit custom-server hooks remain available. A subprocess contract check verified both transports and cancellation without a late answer.
- Setup by itself does not authorize a later account mutation. Connector checks now send an actual authenticated user request before requesting effects.
- Auto execution checks configure, evaluate and P-256-sign promotion of a real reviewer connection. The fixture permits only exact tool/target pairs under compiled routine scope or explicitly listed complete trusted requests with no retained history/truncation. Unknown, negative, conditional and quoted publishing requests retain conservative review behavior.
- Independent publication scenarios explicitly start new tasks. The notify test performs unrelated work in another conversation, preserving the original pending action's signed task. A new task in the same conversation must invalidate old authority.
- Arbitrary third-party tool names do not establish read-only semantics. The known MCP fixture read has an explicit operator Allow rule; native ACLs and the other Ask/Deny checks remain active.
- Desktop relay uses canonical standing bots and the normal explicit viewing path. Its shared-view test uses two independently authenticated desktop clients, rather than granting model authority to an unsupported ordinary conversation. A prepared Fedora source/runtime tree supplies its actual `.venv` through optional `--engine-dir`; the CI default still uses the repository engine tree.

## Actual Linux isolation and application checks

The environment uses the repository's Linux CI outer-container namespace permissions. Inner bubblewrap/private procfs, no-new-privileges, network boundaries and Chromium's namespace/PID/network/seccomp sandboxes remain enabled. Required missing CI dependencies were installed; assertions were retained.

| Check | Result |
| --- | --- |
| Unprivileged `bwrap --unshare-all` private-procfs preflight | Passed |
| `CINDRO_TEST_REAL_DESKTOP_SANDBOX=1`, full desktop-sandbox pytest module | **55 passed**, zero skips; actual host-authority confinement, endpoint protection, descendant termination and sandboxed Chromium |
| Required real Sway video/workspace/personal-window/advanced-input suite | **69 passed**, zero skips; actual compositor, GTK and capture/input |
| `linux_desktop_observation_smoke.py --separate-namespace` | **15 real MCP tools**, two isolated desktops, OCR/accessibility and takeover-cancelled wait; first OCR 878.9 ms, cached 107.0 ms |
| `office_uno_smoke.py` | **20 signed Office/Calc tools**, target rejection and actual Writer/Calc/Impress output files; three open apps idle at 510.9 MiB RSS and 0% of one CPU |

Desktop relay uses the explicit unmanaged lab switch because this Cloud container does not supply production cgroup delegation. It verifies actual private desktops, streams and ownership/capacity logic; it does not establish production cgroup CPU/RAM enforcement. The observation and Office harnesses use disposable signing fixtures and actual applications, separately from the real-Core relay pipeline. Packaged installation, native-platform builds, full CTest and final independent reviews are recorded by their respective verification workstreams.
