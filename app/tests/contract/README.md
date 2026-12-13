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

- `harness/jarvisd.ts`: `startJarvisd({bin?, mockBrain?, env?})` gives `{url, pid, adminToken, …, log(), kill(), restart(), stop()}`.
  It waits for the key files and the listening port; a daemon that dies at start fails at once with
  its exit code and log. `kill()` ends Core at once (as a crash would) and keeps its HOME, ports and
  keys; `restart()` starts the same Core again on them and waits until it listens (a failed restart
  keeps HOME for the post-mortem). `stop()` ends the process and removes its HOME. Signals go to the
  daemon's whole process group, and each launch's log handle is closed in the test process.
- `harness/mockBrain.ts`: `startMockBrain(steps)`, a scripted OpenAI-compatible model. Point jarvisd
  at it with `startJarvisd({mockBrain})` (Core reads `JARVIS_API_BASE_URL`, loopback only).
- `harness/session.ts`: `apiChat` (the Cindro talker chat on the api brain), `history`,
  `untilEvents`, `untilEvent`, `untilCalled`, `allowWithPin`.
- `turn.contract.test.ts`: one full scripted turn (ask_user → answer → start_job → order_propose
  approval allowed with the PIN → order active → reply).
- `../fake-daemon/`: `recorder.ts` (a recording proxy), `cassette.ts` (format and redaction),
  `server.ts` (replays a cassette, matching each request by method and params and re-addressing replies to the client's ids, so order-tolerant and not byte for byte; it refuses anything it never saw, and a reply stalled behind a recorded request that never comes is reported and closed with 1011 after `stallMs`) and `record.ts`.
  Record with `JARVISD=… bun run cassettes:record [name]`; serve one with
  `bun run fake-daemon --cassette <name>.json [--port N]`.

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
