# Contract tests (live jarvisd)

`*.contract.test.ts` files here run in the Vitest `contract` project against a real
`build/daemon/jarvisd` started by the harness (`harness/jarvisd.ts`, unit F07).
The layer is empty until F04/F07; `bun run test:contract` passes with no tests.
