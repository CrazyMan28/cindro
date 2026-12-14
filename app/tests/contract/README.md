# Contract tests (live jarvisd)

`*.contract.test.ts` files here are live tests: they run in the Vitest `contract` project against
a real jarvisd started by the harness in `harness/jarvisd.ts` (built in F04, extended by F07 with a
mock brain and cassettes). `JARVISD` must point at a built daemon (`build/daemon/jarvisd` is the
default); `bun run test:contract` fails when it is missing. CI's `app-contract` job builds jarvisd
from the same commit and runs them, together with the Rust twin `src-tauri/tests/contract.rs`
(`cargo test --features contract --test contract`).

The shared helpers live here too: `link-conformance.ts` (the suite every CoreLink passes),
`fakeDaemon.ts` (a FakeCore behind a real WebSocket, plus an older-Core refuser) and
`fakeTauri.ts` (a FakeCore behind a fake Tauri IPC); the unit tests use them without a daemon.

## F07 harness pieces

- `harness/jarvisd.ts`: `startJarvisd({bin?, mockBrain?, env?, logDir?})` gives `{url, pid, adminToken, …, log(), kill(), restart(), stop({failed?})}`;
  `withJarvisd(opts, fn)` stops it after `fn` and keeps the log when `fn` throws. The daemon gets an
  allowlisted env and stub `claude`/`codex` first on PATH (no real model, no runner secrets), runs in
  its own process group, and is checked to be the listener on its port (new ports if not). A daemon
  that dies at start fails at once with its exit code and log. `kill()` ends Core and its process
  group at once (as a crash would) and keeps its HOME, ports and keys; `restart()` starts the same
  Core again on them, with the same env and inert PATH, and waits until it listens and answers our
  ping (`pid` is then the new one; a failed restart keeps HOME for the post-mortem). `stop()` ends
  the process group and removes HOME. Each launch's log handle is closed in the test process.
  Shared values: `../vectors/harness.json` (the Rust starter reads it too).
- `harness/failures.ts`: `trackFailures()` for suites that start jarvisd in `beforeAll`, so
  `stop({failed})` keeps the log in `app/test-results/jarvisd` (CI uploads it).
- `harness/mockBrain.ts`: `startMockBrain(steps)`, a scripted OpenAI-compatible model. Point jarvisd
  at it with `startJarvisd({mockBrain})` (Core reads `JARVIS_API_BASE_URL`, loopback only).
- `harness/session.ts`: `apiChat` (the Cindro talker chat on the api brain), `history`,
  `untilEvents`, `untilEvent` (each event handed out once), `untilCalled`, `allowWithPin`.
- `turn.contract.test.ts`: one full scripted turn (ask_user → answer → start_job → order_propose
  approval allowed with the PIN → order active → reply).
- `../fake-daemon/`: `recorder.ts` (a recording proxy, frames tagged by connection), `cassette.ts`
  (format and redaction), `server.ts` (replays a cassette per connection, matching each call by
  method and params and re-addressing replies to the client's ids; Core's frames go out in recorded
  order, so independent calls may come in another order but a reply waits for the call it follows;
  it refuses anything it never saw, and a reply stalled behind a recorded call that never comes is
  reported and closed with 1011 after `stallMs`), `record.ts` and `drift.ts`.
  Record with `JARVISD=… bun run cassettes:record [name]`; check for drift with
  `JARVISD=… bun run cassettes:drift [name]`; serve one with
  `bun run fake-daemon --cassette <name>.json [--port N]`.
- The harness's own tests run without jarvisd, against a stand-in daemon:
  `../unit/harness/` (env, lifecycle, ports, logs, mock brain, session) and `../unit/fake-daemon/`.

## F06 outbox and resume

- `outbox.contract.test.ts` (live): three sends while jarvisd is killed arrive exactly once each
  after `restart()`; a socket cut mid-turn through the proxy and kept down until `session.history`
  (read over a second link) shows `final` is healed on reconnect, with `session.replayed` counting
  the missed events and the live seqs equal to the stored ones.
- `outbox-conformance.ts`: the outbox-and-resume suite every CoreLink passes (FakeLink and WsLink
  in TS; TauriLink over `fakeTauri`, which runs the TS engine the way Rust does). The Rust link has
  its own twin in `src-tauri/tests/link_outbox.rs`.
- `harness/proxy.ts`: `startProxy(port)` puts a TCP proxy in front of jarvisd: `cut()` drops every
  open connection, `down()` also refuses new ones until `up()`.
- `harness/mockBrain.ts`: a step's `delayMs` paces its streamed chunks, so a turn lasts long enough
  to be cut in the middle.

Everything live in one go, from the repo root:

```bash
scripts/app_live_smoke.py --jarvisd build/daemon/jarvisd
```
