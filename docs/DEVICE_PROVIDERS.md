# Paired device capability providers

Cindro Core exposes one authenticated MCP gateway per bot conversation. The provider channel is an outbound connection to the existing Contract C DeviceServer at `/device/ws`. It has a separate provider role and cannot use phone, approval, client or admin RPC. The existing DeviceRegistry owns enrollment and stores the last authenticated capability report. Existing lending settings, bot grants, policy decisions, the tool pin store and the Action Manager remain Core-owned. The legacy operator Outpost relay continues to serve its existing clients.

The same bot inventory includes eligible legacy Outpost fleet devices. It uses their existing fleet grants and trust domains and keeps authorized offline devices visible. Legacy fleet rows carry the `fleet__route` selector. Their signed actions still use the existing Outpost tools and active connection generation.

The Windows adapter offers installed application and Office dependency inventory, a real-desktop environment and an optional isolated Sandbox. The provider starts without an inbound MCP listener. [Windows availability matrix](WINDOWS_PROVIDER_TOOL_MATRIX.tsv) · [Acceptance report](DEVICE_PROVIDER_ACCEPTANCE.md)

## Enroll and lend the Windows inventory

1. On Core, issue `devices.pair_start` with `{"role":"provider"}` using a local administrator session. The pairing response includes the endpoint in its payload and the full `provider_fingerprint`. Keep the one-time code private.
2. On the Windows host, run `engine\jarvis-engine.exe --device-provider --enroll` in the installed directory. Enter the Core `ws://` or `wss://` URL ending in `/device/ws`, fingerprint, label and one-time code. The provider key is protected with Windows DPAPI for the current user. The enrollment is separate from the desktop pairing used for conversations and settings.
3. In Core Tool Studio, open **Device providers**, review the catalog and approve its current manifest hash. Grant the intended companion access and lend the `windows_inventory` environment. These are separate controls. The corresponding Core RPCs are `mcp.provider.approve`, `grants.set_agent` with group `device.<device_id>`, and `devices.lend.set` with `{"patch":{"provider_environments":{"windows_inventory":"ask"}}}` plus the device ID.
4. Windows starts the enrolled provider in thin-client mode and reconnects automatically while it is running. The existing Windows startup option determines whether the client and provider start at sign-in. `--device-provider --pause` and `--device-provider --resume` control lending on the Windows side. Core device revocation invalidates the enrollment. Use `--device-provider --forget` locally after revoking the old identity in Core. A new device key and approval are required after revocation.

Use `mcp.provider.group` with a provider device ID and a common `physical_id` to associate separate OS enrollments for a dual-boot laptop. Core admits one connected provider identity in that group at a time. Set or clear the association from the Core administrator.

Use **Rotate key** in Tool Studio, or call `mcp.provider.rotate_start` as the Core administrator with the enrolled `device_id`. Enter the one-time code with `engine\jarvis-engine.exe --device-provider --rotate` on Windows. Core keeps the device ID, grants and catalog pin, invalidates the old connection and checks the credential revision on subsequent actions. Windows stores the candidate key with DPAPI before sending the rotation. It can recover a lost acknowledgment by authenticating with that staged key.

A bot can call `remote__list_devices`, select the exact device and environment, then call tools under `remote__`. Inventory reflects the bot's policy, lending, catalog review and live availability. The personal Core computer uses `computer_use__`. To clear the selected device and return to the personal computer, call `remote__use_personal_core`. The selection stays in the live gateway session across turns and provider reconnections. Every remote call carries the explicit device, environment and schema hash. The returned Action ID is available through `native__action_get`. Use a fresh `operation_key` for each new operation, including intentionally repeated arguments. Use the same key and arguments for a retry within that task while the receipt is retained.

## Lend the actual Windows desktop

1. On the laptop, run `engine\jarvis-engine.exe --device-provider --enable-real` as the signed-in Windows user who paired it.
2. Turn on computer use in Core. In Tool Studio, approve the provider catalog, grant the intended bot access and select **Lend with approval** for `windows_real`.
3. The bot selects `windows_real` and requests `real_desktop_begin`. Approve the action in Core and answer the prompt on the Windows laptop. The laptop displays its control banner throughout the lease.
4. Desktop, input, window, clipboard, UI Automation, OCR and spreadsheet tools use this real desktop under that lease. Core separately authorizes each operation. The laptop returns control on local keyboard or mouse input, the banner's **Stop** button, disconnect, permission withdrawal, lock or lease expiry. A new lease requires consent again.

Use `--device-provider --disable-real` for local withdrawal. `--device-provider --pause` pauses every environment and `--device-provider --resume` restores the configured lending switches. Cindro withholds results from interrupted operations whose outcome cannot be verified.

To lend Office COM automation, run `engine\jarvis-engine.exe --device-provider --enable-office "C:\Work"` and lend the matching absolute folder in Core Tool Studio. The folder list is shared by bots that have the device grant. Each Office action binds the exact authorized document and uses the overlap between Core's signed folders and the local folders. Open documents through the current lease before reading or editing them. The broker checks for macro-free Excel, Word and PowerPoint packages without embedded objects or external relationships. Exports require a new path in a lent folder.

The optional `windows_sandbox` is a distinct execution target. It needs the Windows 11 24H2 Sandbox CLI, an installed engine, its own lending setting, and a dedicated result volume such as `S:\\` of at most 512 MiB. Configure it with `--device-provider --enable-sandbox S:\\` and choose **Lend with approval** for that environment in Tool Studio. The model starts the Sandbox through its own authorized action. The guest disables networking and host clipboard, device and printer redirection.

**Enable Sandbox Auto** sets the isolated environment's lending mode, and **Permit Sandbox Auto** enables it for a specific bot. In Core Auto mode, the signed Sandbox start can then authorize listed routine UI operations for the same bot, task, connection and permission revisions for up to 15 minutes. Hand-back ends that scope. Real desktop, browser and resource transfers still require explicit approval.

## Lend Windows documents

Use `--device-provider --enable-files "C:\Work"`, approve that folder in Tool Studio and lend `windows_workspace` to the bot. It can inspect an exact document, read UTF-8 text or view a bounded image. Both the device and Core must grant the folder. Use the existing synchronized workspace tools for replicated edits and the Office tools to edit supported native documents. Use the existing Outpost fleet gateway for separately enrolled and authorized terminal execution.

## Lend a Chrome profile on Windows

1. Run `engine\jarvis-engine.exe --device-provider --enable-chrome https://example.com` on the laptop. Give it each origin you intend to lend. Website paths cannot be used as origins.
2. Open `chrome://extensions` in the Chrome profile you want to lend. Load the unpacked folder printed by the command and select **Connect this profile** from the extension toolbar menu. Keep Cindro running so the loopback bridge can connect.
3. In Core Tool Studio, approve the current catalog and lend `windows_chrome` for the intended bot. The bot selects that target and requests `browser_lend_begin`. The laptop asks for consent and displays an indicator.
4. The bot lists tabs on approved origins and uses `browser_bind_tab` to obtain the document scope before operating on a tab. A reconnect or document replacement invalidates old scopes. The broker excludes incognito tabs and rejects document reads or commands outside the configured origins.

Use `--device-provider --disable-chrome` to stop local Chrome lending. The broker checks the actual window, tab, origin and document before dispatch. Semantic element actions also check the target fingerprint and reject detected cross-origin links and form targets. The origin list limits direct tab access and explicit navigation. Websites retain their normal Chrome network behavior. Chrome evaluation supports listed read-only document expressions.

- Enable uploads locally with `--device-provider --enable-chrome-uploads "C:\Work"`, then grant the same folder in Core. Use `browser_upload_file` to inspect the document digest and size, bind the actual file input with `browser_bind_tab`, then approve `browser_upload` with the exact bytes bound by that digest. The site may submit files as soon as they are selected.
- Enable downloads locally with `--device-provider --enable-chrome-downloads`. A signed `browser_download` fetches at most 4 MiB from the current document origin without browser credentials or redirects, and saves through Chrome in its configured Downloads directory under `Cindro`. `browser_downloads` checks receipts from the current lease. Hand-back cancels unfinished Chrome downloads.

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

The inventory environment probes Office installation. Document-level Office COM automation requires workspace-scoped authorization. Sandbox instances are single-owner, disposable and network-disabled. Real Windows control is tied to an active interactive Windows session and an exclusive task lease.

The Windows installer ships the standalone extension and the paired Chrome extension. The paired extension uses a local authenticated loopback channel for profile selection and the existing encrypted outbound provider connection for Core dispatch.
