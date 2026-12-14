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
