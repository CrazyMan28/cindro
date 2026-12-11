# Paired device capability providers

Cindro Core exposes one authenticated MCP gateway per bot conversation. The provider channel is an outbound connection to the existing Contract C DeviceServer at `/device/ws`. It has a separate provider role and cannot use phone, approval, client or admin RPC. The existing DeviceRegistry owns enrollment and stores the last authenticated capability report. Existing lending settings, bot grants, policy decisions, the tool pin store and the Action Manager remain Core-owned. The legacy operator Outpost relay continues to serve its existing clients.

The same bot inventory includes eligible legacy Outpost fleet devices. It uses their existing fleet grants and trust domains and keeps authorized offline devices visible. Legacy fleet rows carry the `fleet__route` selector. On Core, legacy Outpost shell and capture remain available to the operator. Bot execution uses registered providers with signed invocations and device-local resource enforcement.

The Windows adapter offers installed application and Office dependency inventory, direct control of the user's Windows desktop, a lent Chrome profile, and an optional structured terminal (`windows_terminal`). The provider starts without an inbound MCP listener. [Windows availability matrix](WINDOWS_PROVIDER_TOOL_MATRIX.tsv) · [Acceptance report](DEVICE_PROVIDER_ACCEPTANCE.md)

## Share a Windows computer (new installs and upgrades)

Install the Windows app and pair with Core once using the normal desktop pairing flow. The next step offers the same **Share this computer** controls available under **Settings → This computer** for existing paired installations, including upgrades from v0.12.167.

1. Enable sharing, choose capability categories, and select the bots allowed to use them. Pick exact local folders for files, Office documents or Chrome uploads. Enter the Chrome origins you want to share. No category or bot is selected implicitly for a new enrollment.
2. Select **Save sharing**. Cindro creates a separate DPAPI-protected provider key internally, proves ownership through the already authenticated paired app, registers the complete installed catalog, saves exactly those grants, and starts the provider. There is no second code, catalog-approval screen, credential entry or provider command to run.
3. Continue your existing conversation. The bot discovers authorized online and offline computers with `remote__list_devices`, selects the required device/environment, and discovers its current schemas with `remote__list_tools`. The stable `remote__execute_tool` entry point invokes any discovered operation even when a backend retains an older callable catalog. Desktop and Chrome consent initiation and release tools are also present before a lease exists. Local desktop/Chrome consent and the existing signed action approval policy still apply.

Core negotiates an opaque `Mcp-Session-Id` for each MCP HTTP transport, bound to the conversation's authenticated bearer. Standard MCP clients use this negotiation to open the catalog notification stream; merely advertising `listChanged` does not subscribe them. Reconnecting streams receive an initial invalidation. DELETE terminates only that transport. API caches invalidate immediately, while the persistent Codex adapter also reloads MCP before its next turn without replacing the provider thread. Claude reconnects its strict MCP configuration on each CLI turn. The stable discovery/execution entry points support catalog changes within a turn across all backends.

Selecting a different environment or returning to the personal Core computer revokes the previous remote leases and in-flight calls and cancels outstanding remote approvals. Re-selecting the same target is idempotent. New tasks release old remote authority; a wait continuation retains its original task. Core also hands back a remote lease when the model finishes with no outstanding continuation work, even if it omitted the explicit end tool. Each dispatch still checks the selected target, schema pin, grants, policy, signed exact action and the provider's local lease. Neither target selection nor verbal consent grants a desktop lease: the bot must invoke consent initiation and await its actual completed Action before operating.

Settings shows the connection state, ready-tool count, Chrome connection, selected bots and folders. **Stop sharing** withdraws local execution immediately and saves the withdrawal on Core; **Save sharing** also applies bot removals. **Retry connection** recovers partial setup with the same staged identity. **Reset sharing** withdraws the app-owned enrollment and clears its local credential so damaged or revoked state can be configured again through the UI. A disconnected Core leaves changes pending for the app's next authenticated reconnect. Retry never recreates a provider revoked by the administrator or restores a later revoked grant merely because an earlier setup acknowledgment was lost.

Already paired apps keep their client identity, conversations, histories, bot configurations and unrelated settings. Existing provider keys are retained when the user explicitly saves their choices. Upgrades and restarts refresh the installed catalog without changing Core grants. The existing startup-at-sign-in preference starts the app and enrolled provider; automatic outbound reconnect handles Core restarts and network interruptions. A single-instance lock prevents duplicate provider processes, and the running app supervises recovery of an unexpectedly exited provider. Scheduled 90-day key rotation and **Rotate sharing key** use both the current and candidate private keys through the paired app, retain the stable provider ID and grants, and recover a lost response from the staged candidate.

**Chrome access:** choose **Specific sites** (only the listed origins; leave the list empty to keep Chrome off), **Full browser access** (any HTTP(S) origin, trusted clicks, form submit, arbitrary page scripts and the AI browser's CDP methods plus network inspection) or **Read-only** (open, navigate, read and capture pages; no clicks, typing, scripts, CDP input or file transfers). Every level still requires the local `browser_lend_begin` consent lease, Core's policy and signed approvals, the credential-field pause and the incognito exclusion; uploads and downloads keep their own switches. Changing the level changes the Chrome catalog, so Core asks for re-approval.

**Chrome setup:** the **Connect Chrome** card stages the **Cindro — Personal Browser** extension and walks through it: **Open Chrome** (Chrome ignores `chrome://` URLs on its command line, so the app copies `chrome://extensions` for the address bar), turn on Developer mode and leave it on (Chrome disables unpacked extensions, including after a reload, without it), **Load unpacked** with **Copy path**, then the toolbar icon's **Connect this profile**. The card polls the provider every 2 seconds and shows the extension's verified local connection separately from availability to bots and the reason when it is not available. One profile is pinned; **Reset profile** lets the next profile that connects replace it, and the extension popup's **Disconnect this profile** releases it from Chrome's side. After a Cindro upgrade the provider rejects the old extension code (close code 4426) and the extension reloads itself once from the updated files; a different profile is refused with 4401 `profile_mismatch`.

Core's own desktop switch does not have to be enabled to share a different computer. The per-device `provider_computer` lending flag records the explicit selection on that computer; emergency stops, bot grants, catalog pins, local permission revisions and operation policies remain enforced.

Administrator-issued provider codes and the headless `cindro-pair` operations remain supported for adapters managed independently of the Windows app. They are not part of normal Windows setup. The administrator can inspect providers and revoke access in Tool Studio; app-owned catalog refreshes cannot override grant revocations. Revoking the paired Windows app also revokes its dependent providers.

Use `mcp.provider.group` with a provider device ID and a common `physical_id` to associate separate OS enrollments for a dual-boot laptop. Core admits one connected provider identity in that group at a time. Set or clear the association from the Core administrator.

For administrator-enrolled adapters, Tool Studio's **Rotate key** still issues the existing internal rotation code. Windows app users rotate from **This computer** without a code. Both routes retain exact credential revisions and invalidate the old connection.

A bot can call `remote__list_devices`, select the exact device and environment, then call tools under `remote__`. Inventory reflects the bot's policy, lending, catalog review and live availability. The personal Core computer uses `computer_use__`. To clear the selected device and return to the personal computer, call `remote__use_personal_core`. Core saves the selection on the conversation across turns and restarts. Every remote call carries the explicit device, environment and schema hash. The returned Action ID is available through `native__action_get`. Use a fresh `operation_key` for each new operation, including intentionally repeated arguments. Use the same key and arguments for a retry within that task while the receipt is retained.

## Lend the actual Windows desktop

1. In Windows **Settings → This computer**, select desktop control and authorize the bots that may request it. Save sharing.
2. The app saves this device’s catalog, lending and selected bot grants through its existing pairing; Core’s own desktop remains separate.
3. The bot selects `windows_real` and requests `real_desktop_begin`. Approve the action in Core and answer the prompt on the Windows laptop. The laptop displays its control banner throughout the lease.
4. Desktop, input, window, clipboard, UI Automation, OCR and spreadsheet tools use this real desktop under that lease. Core separately authorizes each operation. The laptop returns control on local keyboard or mouse input, the banner's **Stop** button, disconnect, permission withdrawal, lock or lease expiry. A new lease requires consent again.

Use **This computer** to deselect desktop control or **Stop sharing** to withdraw every environment. Cindro withholds results from interrupted operations whose outcome cannot be verified.

To lend Office COM automation, select **Excel, Word and PowerPoint** and choose the document folders in **This computer**. Save sharing. The folder list is shared by bots that have the device grant. Each Office action binds the exact authorized document and uses the overlap between Core's signed folders and the local folders. Open documents through the current lease before reading or editing them. The broker checks for macro-free Excel, Word and PowerPoint packages without embedded objects or external relationships. Exports require a new path in a lent folder.

## Lend Windows documents

Select **Read files**, choose the folders and authorize the bots in **This computer**. It can inspect an exact document, read UTF-8 text or view a bounded image. Both the device and Core must grant the folder. Use the existing synchronized workspace tools for replicated edits and the Office tools to edit supported native documents. Operators can use the existing Outpost terminal controls. Bot shell execution on Windows uses the separate `windows_terminal` environment below.

## Lend a Windows terminal

`windows_terminal` is a native environment for PowerShell/CMD/Git Bash/WSL on the user's physical Windows PC. It is off until the user selects **Terminal — PowerShell, CMD and installed shells** in **This computer** (or runs `jarvis-engine --device-provider --enable-terminal`) and saves sharing; `--disable-terminal`, deselecting it, **Stop sharing** and pausing all withdraw it. An older Windows app that does not send the terminal fields keeps the saved choice, and Core treats the environment as optional, so older apps still register their four required environments.

| Tool | Behavior |
| --- | --- |
| `shell_list` | Installed shells (`powershell` 5.1, `pwsh` 7, `cmd`, Git Bash as `bash` — never WSL's System32 launcher — and `wsl` when a distribution is installed) and the calling bot's jobs. |
| `shell_run` | One command, waiting 1–900 s (default 120). Returns `exit_code`, `stdout`/`stderr` tails (64 KiB each, with truncation flags), `duration_ms`, `timed_out`, `shell`, `cwd` and `job_id`. A timeout ends the whole process tree and reports `exit_code: null`. |
| `shell_start` | A background command, or with `interactive: true` a persistent shell session that reads `shell_input`. Returns `job_id` and `pid`. |
| `shell_status` | `running`, `exited`, `cancelled` or `interrupted`, the exit code and runtime; optionally waits up to 60 s. |
| `shell_logs` | Combined output from an absolute byte `offset` (≤ 64 KiB per read) with `next_offset` and `eof`, for incremental streaming. |
| `shell_input` | Writes UTF-8 text to a running job's standard input and can close it. |
| `shell_cancel` | Ends the job's whole process tree and confirms it is gone. |

Each process is created suspended, assigned to a kill-on-close Windows Job Object and only then resumed, so a timeout, cancellation, Core cancellation of an in-flight `shell_run`, lending withdrawal, session revocation and provider exit all end descendants; `taskkill /T /F` is the fallback if a job cannot be assigned. When a shell exits by itself, programs it deliberately left running (for example a launched app) are released rather than killed. Commands are limited to 32 KiB, `cwd` must be an existing absolute directory (default: the user profile), `env` takes at most 32 string variables, and at most 8 jobs run at once; the last 50 finished jobs are kept. Background output is written to `%LOCALAPPDATA%\Cindro\device-provider\terminal\<job_id>.log` (capped at 8 MiB, keeping the tail) with a `jobs.json` index. PowerShell runs with `-NoProfile -NonInteractive -ExecutionPolicy Bypass` and UTF-8 output; CMD with `/d /s /c`; Git Bash and WSL with `bash -lc`. Jobs are visible only to the bot that started them.

After a provider restart, a job recorded as running whose process no longer exists becomes `interrupted` with `exit_code: null` and the note "provider restarted; outcome unknown — inspect before retrying". Nothing is ever re-run automatically.

Policy classifies `shell.list`, `shell.status` and `shell.logs` as routine reads; `shell.run`, `shell.start`, `shell.input` and `shell.cancel` are high-risk terminal operations that require the normal signed Action approval. Administrator commands (`elevated: true`) additionally require the local **Allow administrator (UAC) requests** opt-in and a real Windows UAC prompt that the user approves on that PC; the provider never runs elevated itself and never bypasses UAC. A declined prompt fails with `local_consent_denied`. Elevated commands take no standard input, are limited to 8 KiB and write one combined output stream.

## Lend a Chrome profile on Windows

1. Enter the Chrome origins to share in **This computer**. Website paths cannot be used as origins. Save sharing and follow **Connect Chrome**.
2. Open `chrome://extensions` in the Chrome profile you want to lend. Load the unpacked folder copied by **Connect Chrome** and select **Connect this profile** from the extension toolbar menu. Keep Cindro running so the loopback bridge can connect.
3. The app has already saved the catalog and selected bot grants. The bot selects `windows_chrome` and requests `browser_lend_begin`. The laptop asks for consent and displays an indicator.
4. The bot lists tabs on approved origins and uses `browser_bind_tab` to obtain the document scope before operating on a tab. A reconnect or document replacement invalidates old scopes. The broker excludes incognito tabs and rejects document reads or commands outside the configured origins.

Clear the Chrome origins and save sharing to stop local Chrome lending. The broker checks the actual window, tab, origin and document before dispatch. Semantic element actions also check the target fingerprint and reject detected cross-origin links and form targets. Paired Chrome applies per-tab HTTP(S) document navigation rules before commands, including for new tabs and windows. Observation results are discarded if a document navigates during capture. Visual, accessibility and raw CDP observations pause when Chrome detects visible credential fields or cannot inspect every active frame on the approved origin. Paired console inspection returns event levels without message bodies. Websites retain normal network behavior for resources and requests outside document navigation. Chrome evaluation supports listed read-only document expressions. Reload an already installed unpacked extension from `chrome://extensions` after upgrading the Windows provider to pick up the new navigation permission.

- Enable Chrome uploads and choose the exact source folders in **This computer**. Use `browser_upload_file` to inspect the document digest and size, bind the actual file input with `browser_bind_tab`, then approve `browser_upload` with the exact bytes bound by that digest. The site may submit files as soon as they are selected.
- Enable Chrome downloads in **This computer**. A signed `browser_download` fetches at most 4 MiB from the current document origin without browser credentials or redirects, and saves a supported text, image or PDF filename through Chrome in its configured Downloads directory under `Cindro`. `browser_downloads` checks receipts from the current lease. Hand-back cancels unfinished Chrome downloads.

[Current tool list](WINDOWS_PROVIDER_TOOL_MATRIX.tsv)

## Implement an adapter

Use the `Provider` protocol in `computer_use_mcp.device_provider` or implement the following wire contract. `scripts/device_provider_smoke.py` contains a working reference provider exercised against the real gateway. A phone, server or VM can run the outbound client independently of a desktop engine. Core policy and local execution constraints still apply.

| Adapter method | Behavior |
| --- | --- |
| `report()` | Return provider ID, provider version, and environments. Each environment includes an ID, type (`native`, `isolated` or `real`), an optional monotonic local `permission_revision` and a tool list. |
| `invoke(authorization, progress)` | Revalidate local lending, environment and exact arguments at dispatch. Call the named local backend. Return a bounded JSON object. Use the progress callback for bounded status data. |
| `cancel(authorization)` | Return true only when the adapter can verify that execution stopped. Use native cancellation, a process lease or another backend guarantee. |

Each tool has a unique lowercase name, description, integer `schemaVersion`, JSON object `inputSchema`, optional `outputSchema`, and boolean `available`. `dependencies`, `permissions` and `constraints` are optional arrays of strings. Reject unsupported resource scopes locally. Core combines its own resource and policy mapping with signed Action approval for each operation. Real environments require their own Core lending switch and a local user consent boundary.

The `workspace.files` permission requires the device's existing Core file-lending grant and approved folders. Core adds those folders to the signed invocation. Adapters must intersect that scope with their local grants, resolve the actual resource and reject paths that escape the resulting scope.

## Protocol version 1

- The hello carries the provider protocol version, device Ed25519 public key, client nonce and ephemeral X25519 public key. Core signs the exact transcript, including its ephemeral key. The client pins Core's fingerprint and proves its own enrolled Ed25519 identity. First enrollment sends the provider-specific pairing code only inside the authenticated encrypted frame. Existing provider connections prove the full enrolled key. The proof-only key recovery mode can verify the current key during a stop without opening an execution connection.
- After the hello, frames use direction-specific ChaCha20-Poly1305 keys derived from the ephemeral secret and signed transcript. A separate monotonically increasing counter per direction is included in the nonce. A stale, repeated or altered frame fails authentication. Core issues a new generation on every connection and accepts reports and results only on the current connection.
- The manifest pin covers tool names, descriptions, versions, schemas and descriptive constraints. Live availability and local lending revisions are separate. An unexpected manifest change withdraws its tools until Core approves the exact current manifest. Gateway calls recheck schema and permission even when a model caches a catalog.
- A Core invocation contains a signed Action ID, bot, session, task, device, generation, exact tool and arguments, policy and lending revisions, schema pin and expiry. The device locally validates the signature and its current report. The Python SDK journals the operation before calling the adapter and refuses to execute a duplicate Action ID.
- The Action Manager keeps work queued while the device is offline or busy. Once sent, work interrupted by a lost connection becomes uncertain. Reconnection sends authenticated journal receipts for recently completed operations. Core reconciles a receipt only if it matches the original dispatch digest, device and generation and access is still valid. The journal does not retain private result bodies. Unconfirmed operations stay uncertain.

## Protocol version 1.1: provider events (additive)

- Core's `accepted` frame carries `features: ["events"]`. Only then may a provider send
  unsolicited `{"type":"event","event":{...}}` frames; an older Core closes the connection on an
  unknown frame type, so the SDK (`serve_connection`) only enables them when advertised.
- A provider opts in by implementing `attach(emit)` / `detach()`. `emit(event)` is thread-safe;
  the SDK queues at most 512 events (dropping the oldest) and paces them.
- Core accepts events only on the current generation of a provider whose report has an
  environment that defines events (today: `coding`, see [CODING_WORKERS.md](CODING_WORKERS.md)),
  drops frames over 16 KB or beyond 50 per second, and treats every field as untrusted data.

## Windows and Chrome boundaries

The inventory environment probes Office installation. Document-level Office COM automation requires workspace-scoped authorization. Documents open read-only, and supported edits can be exported to a new approved path. Export never replaces a file at the destination. Real Windows control is tied to an active interactive Windows session and an exclusive task lease. The user consents to the visible desktop and clipboard. Bind the active window with `real_desktop_bind_window` before keyboard, pointer, spreadsheet and semantic UI operations. Pointer actions stay within that window, so use `window_activate` before switching apps. Resolve launch candidates with `app_list` and use the returned `app_ref`. Windows launches packaged apps or a direct executable under a machine installation directory. If Chrome disconnects during hand-back, native bot control stays paused until the enrolled profile reconnects and confirms quiescence. Desktop and browser actions require signed Core authorization and a current local lease.

The Windows installer ships the standalone extension and the paired Chrome extension. The paired extension uses a local authenticated loopback channel for profile selection and the existing encrypted outbound provider connection for Core dispatch.
