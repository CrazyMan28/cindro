# Companion architecture handoff

This branch is a **work in progress** against `main`. Development stopped at the owner's request; the original companion specification is not fully implemented. See [REQUEST.md](REQUEST.md) for the request and [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the detailed design, decisions, test history and remaining checklist.

## Implemented so far

- Bounded, tool-free concurrent conversation sidecars for supported Codex, Claude and direct API configurations, with durable request/reply records, limited scoped memory, cancellation and interrupted-reply recovery. Narrow progress questions can receive a Core-authored status without changing the active task.
- Durable task-context revisions and guarded live Codex steering, including exact-turn acknowledgement, revocation checks, holds, uncertain outcomes and restart recovery. Unsupported providers use a guarded fallback rather than claiming a live correction was delivered.
- Exact owner-scoped natural-language stop, pause and resume for named tasks, explicit global stop, durable queued-turn retirement and reconciliation, and task-change notifications for connected clients.
- A narrow explicit separate-task conversation route, with retry deduplication, signed request/author/owner binding, device-revocation checks and a separate worker session. This does not handle general contextual task classification.
- Per-bot companion preferences, including conversation while working and minimal worker progress delivery. Desktop and Android include Simple-mode activity and task-status improvements.
- Authenticated and deduplicated GitHub event signals, wake limits, scoped issue/check evidence reads, signed event/task authority, and bounded event-investigation task records. A completed investigation requires a successful scoped evidence read and a recorded reply; this does not independently verify the model's conclusion.
- Added Core and real-daemon fixture coverage for the above, with fake providers/devices and local connector endpoints.

## Remaining work

- Complete natural message routing, task-specific preference changes, ambiguity handling, priorities and general independent multi-task execution. The explicit task route handles only narrow wording; ordinary queued workers do not yet have the full scoped workspace or connector capabilities needed for arbitrary tasks.
- Complete independent worker authority and resource isolation, including task-bound workspace/connector grants, leases, waits, recovery and revalidation across every execution and continuation boundary. The in-progress queue-worker clock slice is limited to policy-checked time reads; it is not general task capability.
- Independent review identified that the queue-worker clock check still consults the standing parent's current intent. That intent may belong to unrelated work, so its effect on the queued task must be separated from standing policy and covered by a parent-intent-change test. Proactive wake admission also defers while any owned task, worker or continuation is open, which can starve investigations behind unrelated waiting work.
- Independent review also identified a task-control retry race: a named stop/pause/resume mutates the resolved task before the conversation receipt is saved, so a crash or failed transcript write can make a retry resolve a different task. Persist an idempotent operation bound to the exact owner, action and task before mutation, and test a changed target after a failed write. Progress answers currently depend on the main provider being busy and may miss worker-only activity or approval waits. The Simple working indicators can likewise miss independent worker activity, and routine assistant narration can still appear in Simple mode. These findings remain unresolved in this draft.
- Expand proactivity beyond the bounded GitHub investigation slice, make event tasks resumable without escaping their signed scope, complete controls for all requested preferences and budgets, and preserve mandatory blockers and approvals.
- Complete the communication/event model and cross-device reconciliation, and verify Simple/Detail behavior across Linux, Windows and Android. Retired emergency-stop raw turn records still need a bounded retention/review design.
- Run the original acceptance scenarios A–G, including 20 actual tool calls, real authenticated providers, active mode switching, resource contention, physical Android/Windows and measurable wake/turn budgets. The local tests do not substitute for those scenarios. Pairing timestamps are not a cryptographic generation counter, and the signed-event design does not prevent a complete rollback to a prior valid event.
- Address findings from the final independent review before treating this PR as ready to merge. Do not interpret this handoff as approval to merge or deploy.

## Verification recorded locally

- Core: 71/71 tests passed before the final queue-worker clock slice; the updated signed-intent unit test also passed. The daemon and the local queue-worker fixture passed with that slice, including clock policy denial and revocation checks. The review concern above remains unresolved.
- Computer-use: 1,172 passed, 79 skipped, 3 warnings after installing the declared `evdev` test dependency. Skips include unavailable platform/network coverage.
- Android unit tests and debug APK, QML compilation/projection checks, generated catalog checks, and numerous local fake-provider/device daemon fixtures passed at the checkpoints recorded in the implementation plan. Android version was advanced to 99 / 0.27.7.
- Further final review findings should be checked in the PR description. Full desktop packaging was not verified because the available LayerShellQt was older than required. Authenticated model inference and physical-device or Windows validation were not available.
