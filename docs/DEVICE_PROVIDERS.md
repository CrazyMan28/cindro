# Paired device capability providers

Cindro Core exposes one authenticated MCP gateway per bot conversation. The provider channel is an outbound connection to the existing Contract C DeviceServer at `/device/ws`. It has a separate provider role and cannot use phone, approval, client or admin RPC. The existing DeviceRegistry owns enrollment and stores the last authenticated capability report. Existing lending settings, bot grants, policy decisions, the tool pin store and the Action Manager remain Core-owned. The legacy operator Outpost relay continues to serve its existing clients.

The same bot inventory includes eligible legacy Outpost fleet devices. It uses their existing fleet grants and trust domains and keeps authorized offline devices visible. Legacy fleet rows carry the `fleet__route` selector. On Core, legacy Outpost shell and capture remain available to the operator. Bot execution uses registered providers with signed invocations and device-local resource enforcement.

The Windows adapter offers installed application and Office dependency inventory, direct control of the user's Windows desktop, and a lent Chrome profile. The provider starts without an inbound MCP listener. [Windows availability matrix](WINDOWS_PROVIDER_TOOL_MATRIX.tsv) · [Acceptance report](DEVICE_PROVIDER_ACCEPTANCE.md)

## Set up Windows tools after an upgrade

The existing Windows app pairing keeps chat and settings connected to Core. Windows tool lending has its own enrolled identity and grants. An upgrade preserves the chat pairing and any prior provider enrollment. If the laptop only has the chat pairing, enroll Windows tools once.

1. On Core, open **Tools & MCP → Device providers** and select **Generate Windows tool code**. On a headless Core, use `sudo -u cindro /opt/cindro/bin/cindro-pair --provider`. Use the code privately before it expires.
2. On the already connected Windows app, open **Settings → This computer**. Enter the code and choose whether to allow requests to control your desktop. Enter the Chrome origins you want to lend, if any. Select **Enroll Windows tools**. The app uses the Core identity pinned by its existing pairing and starts the bundled provider.
3. In Core Tool Studio, review and approve the Windows provider catalog, grant the particular bot access, and select **Lend with approval** for `windows_inventory`, `windows_real`, or `windows_chrome` as appropriate. Turn on computer use in Core for real desktop or Chrome control.
4. Keep the Windows app running. The provider reconnects automatically. The bot can use `remote__list_devices` in its existing conversation. An empty result means the conversation currently has no devices under its grants. Core Tool Studio shows whether the provider is enrolled, online, and approved.

For a headless Core, `cindro-pair --provider-status` lists the latest provider catalog hash, available environments, and bot IDs. Review the inventory, then run `cindro-pair --lend-provider DEVICE --manifest HASH --bot BOT --lend windows_inventory windows_real windows_chrome` with only the environments you want to lend. Use the local Core administrator account as for pairing.

For installers with the command-line setup only, the Core administrator can call `devices.pair_start` with `{"role":"provider"}`. On Windows, run `engine\jarvis-engine.exe --device-provider --enroll` from the installed directory, then enter the Core `/device/ws` URL, full `provider_fingerprint`, label, and code. The provider key is protected with Windows DPAPI for the current user. Approve the catalog, grant the bot access, and enable the chosen environments. Use the Windows startup option to start the client and enrolled provider at sign-in. Use `--device-provider --pause` and `--device-provider --resume` for local lending control. Core revocation invalidates the enrollment. Use `--device-provider --forget` locally after revoking the old identity in Core.

Use `mcp.provider.group` with a provider device ID and a common `physical_id` to associate separate OS enrollments for a dual-boot laptop. Core admits one connected provider identity in that group at a time. Set or clear the association from the Core administrator.

Use **Rotate key** in Tool Studio, or call `mcp.provider.rotate_start` as the Core administrator with the enrolled `device_id`. Enter the one-time code with `engine\jarvis-engine.exe --device-provider --rotate` on Windows. Core keeps the device ID, grants and catalog pin, invalidates the old connection and checks the credential revision on subsequent actions. Windows stores the candidate key with DPAPI before sending the rotation. It can recover a lost acknowledgment by authenticating with that staged key.

A bot can call `remote__list_devices`, select the exact device and environment, then call tools under `remote__`. Inventory reflects the bot's policy, lending, catalog review and live availability. The personal Core computer uses `computer_use__`. To clear the selected device and return to the personal computer, call `remote__use_personal_core`. Core saves the selection on the conversation across turns and restarts. Every remote call carries the explicit device, environment and schema hash. The returned Action ID is available through `native__action_get`. Use a fresh `operation_key` for each new operation, including intentionally repeated arguments. Use the same key and arguments for a retry within that task while the receipt is retained.

## Lend the actual Windows desktop

1. On the laptop, run `engine\jarvis-engine.exe --device-provider --enable-real` as the signed-in Windows user who paired it.
2. Turn on computer use in Core. In Tool Studio, approve the provider catalog, grant the intended bot access and select **Lend with approval** for `windows_real`.
3. The bot selects `windows_real` and requests `real_desktop_begin`. Approve the action in Core and answer the prompt on the Windows laptop. The laptop displays its control banner throughout the lease.
4. Desktop, input, window, clipboard, UI Automation, OCR and spreadsheet tools use this real desktop under that lease. Core separately authorizes each operation. The laptop returns control on local keyboard or mouse input, the banner's **Stop** button, disconnect, permission withdrawal, lock or lease expiry. A new lease requires consent again.

Use `--device-provider --disable-real` for local withdrawal. `--device-provider --pause` pauses every environment and `--device-provider --resume` restores the configured lending switches. Cindro withholds results from interrupted operations whose outcome cannot be verified.

To lend Office COM automation, run `engine\jarvis-engine.exe --device-provider --enable-office "C:\Work"` and lend the matching absolute folder in Core Tool Studio. The folder list is shared by bots that have the device grant. Each Office action binds the exact authorized document and uses the overlap between Core's signed folders and the local folders. Open documents through the current lease before reading or editing them. The broker checks for macro-free Excel, Word and PowerPoint packages without embedded objects or external relationships. Exports require a new path in a lent folder.

## Lend Windows documents

Use `--device-provider --enable-files "C:\Work"`, approve that folder in Tool Studio and lend `windows_workspace` to the bot. It can inspect an exact document, read UTF-8 text or view a bounded image. Both the device and Core must grant the folder. Use the existing synchronized workspace tools for replicated edits and the Office tools to edit supported native documents. Operators can use the existing Outpost terminal controls. Bot terminal execution requires a signed provider with device-local command and resource enforcement.

## Lend a Chrome profile on Windows

1. Run `engine\jarvis-engine.exe --device-provider --enable-chrome https://example.com` on the laptop. Give it each origin you intend to lend. Website paths cannot be used as origins.
2. Open `chrome://extensions` in the Chrome profile you want to lend. Load the unpacked folder printed by the command and select **Connect this profile** from the extension toolbar menu. Keep Cindro running so the loopback bridge can connect.
3. In Core Tool Studio, approve the current catalog and lend `windows_chrome` for the intended bot. The bot selects that target and requests `browser_lend_begin`. The laptop asks for consent and displays an indicator.
4. The bot lists tabs on approved origins and uses `browser_bind_tab` to obtain the document scope before operating on a tab. A reconnect or document replacement invalidates old scopes. The broker excludes incognito tabs and rejects document reads or commands outside the configured origins.

Use `--device-provider --disable-chrome` to stop local Chrome lending. The broker checks the actual window, tab, origin and document before dispatch. Semantic element actions also check the target fingerprint and reject detected cross-origin links and form targets. Paired Chrome applies per-tab HTTP(S) document navigation rules before commands, including for new tabs and windows. Observation results are discarded if a document navigates during capture. Visual, accessibility and raw CDP observations pause when Chrome detects visible credential fields or cannot inspect every active frame on the approved origin. Paired console inspection returns event levels without message bodies. Websites retain normal network behavior for resources and requests outside document navigation. Chrome evaluation supports listed read-only document expressions. Reload an already installed unpacked extension from `chrome://extensions` after upgrading the Windows provider to pick up the new navigation permission.

- Enable uploads locally with `--device-provider --enable-chrome-uploads "C:\Work"`, then grant the same folder in Core. Use `browser_upload_file` to inspect the document digest and size, bind the actual file input with `browser_bind_tab`, then approve `browser_upload` with the exact bytes bound by that digest. The site may submit files as soon as they are selected.
- Enable downloads locally with `--device-provider --enable-chrome-downloads`. A signed `browser_download` fetches at most 4 MiB from the current document origin without browser credentials or redirects, and saves a supported text, image or PDF filename through Chrome in its configured Downloads directory under `Cindro`. `browser_downloads` checks receipts from the current lease. Hand-back cancels unfinished Chrome downloads.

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

## Windows and Chrome boundaries

The inventory environment probes Office installation. Document-level Office COM automation requires workspace-scoped authorization. Documents open read-only, and supported edits can be exported to a new approved path. Export never replaces a file at the destination. Real Windows control is tied to an active interactive Windows session and an exclusive task lease. The user consents to the visible desktop and clipboard. Bind the active window with `real_desktop_bind_window` before keyboard, pointer, spreadsheet and semantic UI operations. Pointer actions stay within that window, so use `window_activate` before switching apps. Resolve launch candidates with `app_list` and use the returned `app_ref`. Windows launches packaged apps or a direct executable under a machine installation directory. If Chrome disconnects during hand-back, native bot control stays paused until the enrolled profile reconnects and confirms quiescence. Desktop and browser actions require signed Core authorization and a current local lease.

The Windows installer ships the standalone extension and the paired Chrome extension. The paired extension uses a local authenticated loopback channel for profile selection and the existing encrypted outbound provider connection for Core dispatch.
