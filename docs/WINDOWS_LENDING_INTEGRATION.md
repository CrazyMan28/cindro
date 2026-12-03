# Windows lending integration audit — PR #772

This report covers the follow-up to #771 and the original #772 branch, including the v0.12.167 upgrade failure. Runtime evidence below is deliberately separated from remaining physical-device acceptance.

## What was disconnected

| Layer | Existing implementation | Integration failure and correction |
| --- | --- | --- |
| Normal client pairing | DeviceServer authenticates the user's client key and pins Core's server identity. Existing sessions and user settings remain Core-owned. | Windows lending used another enrollment code. The paired app now configures only its own provider through `mcp.provider.self.*`; no administrator token or client private key enters the provider subprocess. |
| Provider identity | Separate Ed25519 credentials, DPAPI protection, staged enrollment/rotation, encrypted outbound Contract C channel. | Setup was CLI-led and rotation still required another code. Settings stages/reuses the key, proves local ownership, handles acknowledgment recovery and rotates using both old and new private keys. |
| Catalog and bot grants | Exact manifest pins, per-device environments, per-bot grants and signed operations already existed. | Enrolled tools remained quarantined or inaccessible until unrelated Core screens were used. Explicit Windows sharing choices now save the installed catalog and only the selected bots/environments in one scoped operation. |
| Full Windows catalog | Native real desktop, screenshots, input, UIA, OCR, spreadsheet adapters, scoped Office/files, and paired Chrome. | The old Settings panel exposed only desktop and origin input; files, Office and transfers remained manual. The new shared panel exposes all supported categories and folder selection. Catalog tests compare all 118 unique tool names and their environments with the independent per-tool matrix (120 environment descriptors including duplicates). |
| Conversation discovery | Per-conversation Core gateway, `remote__list_devices`, explicit environment selection, SSE catalog notifications, API cache invalidation and persisted targets. | Initial user grants were missing, so the existing conversation received an empty inventory. The new setup completes those grants; the existing gateway refresh mechanism is retained. No new conversation or Core restart is used to attach tools. |
| Lifecycle | Outbound reconnect, connection generations, receipts, single-instance lock and Windows sign-in launcher. | The launcher could start only a separately enrolled provider. The app now enrolls/starts it, supervises unexpected exits, resumes pending setup and refreshes its installed catalog after authenticated reconnect. |
| User controls | Tool Studio provided technical inventory and operator controls. | One reusable Windows sharing panel now serves both normal pairing and Settings → This computer, including stop, reset, retry, key rotation, Chrome help and current bot grants. |
| Acceptance | Backend fixtures and earlier native labs existed. | Earlier packaging smoke prewrote enrollment and performed administrator-only setup calls. The replacement uses the app's real engine setup contract after normal pairing; an additional packaged UI lane invokes actual Settings controls. |

Fresh Windows installs default to connecting to Core; previously selected installation modes are retained by Inno Setup. Duplicate installer lending checkboxes were removed so authenticated in-app choices are the only source of new sharing permissions.

The work retains the existing gateway, Action Manager, cryptographic transport, provider adapters, bot permission store and launchers. Independent administrator-managed adapters keep their existing enrollment and rotation path.

## Security review

- Creating or claiming an enrollment requires a paired Windows client and a signature from the provider key for that specific client and stable device ID. A different paired client cannot claim it. Providers, phones and engine callers do not gain this authority.
- The scoped operation accepts only the known Windows environments and active selected bots. It does not promote the client to administrator, turn on Core's own desktop or globally trust provider reports.
- The owner app approves the catalog emitted by its locally installed engine. Catalog-only refresh cannot change lending or restore remotely revoked bot grants. Provider-supplied reports alone cannot approve a new manifest.
- Setup quarantines tools before changing durable stores. An interrupted write remains withheld. Persisted setup revisions and revocation records stop a lost acknowledgment from restoring a later revoked grant/enrollment. Restored local state can advance its setup revision without changing the local execution permission revision or credential age.
- Credential rotation needs both keys, retires the old connection and preserves the stable provider ID. Candidate keys stay DPAPI-protected and are recoverable after a lost response.
- Revoking a paired client withdraws dependent providers. The parent's device stop also prevents provider use. Reset can withdraw only the authenticated app's providers; a legacy enrollment additionally requires possession of its provider key.
- Every invocation still passes exact operation policy, Action Manager authorization, bot/device/environment grants, current schema and permission revisions, credential revision, expiry and connection-generation checks. The existing signed per-action approvals and local desktop/Chrome consent remain required.
- Files and Office use the intersection of exact Core and local folders. Chrome keeps profile, origin, tab/document, restricted observation, upload/download and hand-back boundaries. No platform permission is bypassed.

Gitleaks found no secrets in the PR commit range. Semgrep's default rules found pre-existing mutable GitHub action tags plus loopback/test WebSocket URLs and the WebSocket test handshake's mandated SHA-1; these were triaged rather than suppressed. No new execution-path finding was reported. The resolved local test-dependency environment passed pip-audit after removing unrelated authoring tools; runtime dependency declarations were not changed. This is not a claim that every transitive package in a released installer has been audited.

## Verification record

- Native Windows engine suite: **130 passed, 5 skipped** locally. Headful desktop/Notepad probes require the disposable CI desktop; Chrome for Testing was also tested separately.
- Both real Chrome extension browser labs locally: **91 passed, 4 intentional scope skips**. The paired Chrome provider tests: **2 passed** against Chrome for Testing with its own temporary profile.
- Native Windows installed-application inventory, Office installation detection, local withdrawal, full environment registration and Chrome staging passed through the Windows backends. No user's Office document or existing Chrome profile was opened.
- The new setup regression tests cover no second code, exact catalog breadth, retained chat/provider identity, pending enrollment recovery, invalid choices, same-key retries, bot withdrawal, manual/scheduled key rotation, missing folders, another Core, damaged state and restored setup revisions.
- The real-Core smoke covers normal paired-client enrollment, scoped ownership rejection, idempotency, signed execution in an existing conversation, key rotation and revocation. It uses a fixture executor and approval phone; its run on the latest revision is pending CI.
- The packaged Windows lane installs the actual Inno Setup executable, upgrades an already paired installation, and covers DPAPI setup, automatic startup, restart/reconnect, native screenshot after the real local consent dialog, and actual Settings controls for enable, bot selection, restart, revocation, stop and reset. The model executor and approval signer are fixtures. Latest-build execution is pending CI.
- Python/JavaScript syntax, QML parsing, generated-catalog checks and Git whitespace checks passed. Current C++ builds and complete CI status must be checked at the exact final commit.

## CI failures corrected during this work

The original branch failed before product acceptance because the packaged setup probe created a directory that the fixture then recreated without `exist_ok`; shared extension page handlers diverged; and the generated capability inventory did not describe `sensitiveSurface`. After those were fixed, the browser lab exposed a shared handler referencing paired-only globals in the standalone extension. The native Notepad test also used `name` as its dispatch helper parameter while forwarding an application's `name` argument. The installer consent fixture accidentally used the runner's actual CPU count, so two-core runners failed before the intended R710 consent test. Each correction preserves the original assertions and production security gates.

## Physical acceptance still required

The user's actual Victus configuration, installed Chrome profile, real Office COM applications/documents, Windows sign-in/reboot preferences, sleep/lock/user takeover and authenticated Codex/Claude/API conversations need acceptance on that environment. Disposable CI and browser profiles do not prove those user-specific outcomes. Unsupported shell/background jobs and browser spreadsheet range adapters remain outside the previously supported Windows provider catalog; this change does not expose them as working tools.

After the PR is approved and released, update **Core and Windows Cindro** to the matching build. Keep the existing pairing. In Windows **Settings → This computer**, choose sharing categories, folders/origins and authorized bots, then **Save sharing**. Follow **Connect Chrome** only if sharing Chrome; confirm its legitimate extension permissions. Continue the existing conversation and approve desktop/Chrome consent or actions when the existing policy requires them. No terminal, second code, provider process management, manual catalog approval, new conversation or restart for discovery is required.
