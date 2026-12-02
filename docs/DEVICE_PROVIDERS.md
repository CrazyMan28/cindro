# Paired device capability providers

Cindro Core exposes one authenticated MCP gateway per bot conversation. The provider channel is an outbound connection to the existing Contract C DeviceServer at `/device/ws`. It has a separate provider role and cannot use phone, approval, client or admin RPC. The existing DeviceRegistry owns enrollment and stores the last authenticated capability report. Existing lending settings, bot grants, policy decisions, the tool pin store and the Action Manager remain Core-owned. The legacy operator Outpost relay continues to serve its existing clients.

The first Windows adapter lends installed application and Office automation dependency metadata. The provider mode starts without an MCP listener. See [the Windows availability matrix](WINDOWS_PROVIDER_TOOL_MATRIX.tsv) for the rest of the engine inventory and [the acceptance report](DEVICE_PROVIDER_ACCEPTANCE.md) for verification and remaining work.

## Enroll and lend the Windows inventory

1. On Core, issue `devices.pair_start` with `{"role":"provider"}` using a local administrator session. The pairing response includes the endpoint in its payload and the full `provider_fingerprint`. Keep the one-time code private.
2. On the Windows host, run `engine\jarvis-engine.exe --device-provider --enroll` in the installed directory. Enter the Core `ws://` or `wss://` URL ending in `/device/ws`, fingerprint, label and one-time code. The provider key is protected with Windows DPAPI for the current user. The enrollment is separate from the desktop pairing used for conversations and settings.
3. In Core Tool Studio, open **Device providers**, review the catalog and approve its current manifest hash. Grant the intended companion access and lend the `windows_inventory` environment. These are separate controls. The corresponding Core RPCs are `mcp.provider.approve`, `grants.set_agent` with group `device.<device_id>`, and `devices.lend.set` with `{"patch":{"provider_environments":{"windows_inventory":"ask"}}}` plus the device ID.
4. Windows starts the enrolled provider in thin-client mode and reconnects automatically while it is running. The existing Windows startup option determines whether the client and provider start at sign-in. `--device-provider --pause` and `--device-provider --resume` control lending on the Windows side. Core device revocation invalidates the enrollment. Use `--device-provider --forget` locally after revoking the old identity in Core. A new device key and approval are required after revocation.

Use `mcp.provider.group` with a provider device ID and a common `physical_id` to associate separate OS enrollments for a dual-boot laptop. Core admits one connected provider identity in that group at a time. Set or clear the association from the Core administrator.

A bot can call `remote__list_devices`, select the exact device and environment, then call tools under `remote__`. The personal Core computer uses `computer_use__`. The selection stays in the live gateway session across turns and provider reconnections. Every remote call carries the explicit device, environment and schema hash. The returned Action ID is available through `native__action_get`. Use a fresh `operation_key` for each new operation, including intentionally repeated arguments. Use the same key and arguments for a retry within that task while the receipt is retained.

## Implement an adapter

Use the `Provider` protocol in `computer_use_mcp.device_provider` or implement the following wire contract. `scripts/device_provider_smoke.py` contains a working reference provider exercised against the real gateway. A phone, server or VM can run the outbound client independently of a desktop engine. Core policy and local execution constraints still apply.

| Adapter method | Behavior |
| --- | --- |
| `report()` | Return provider ID, provider version, and environments. Each environment includes an ID, type (`native`, `isolated` or `real`), an optional monotonic local `permission_revision` and a tool list. |
| `invoke(authorization, progress)` | Revalidate local lending, environment and exact arguments at dispatch. Call the named local backend. Return a bounded JSON object. Use the progress callback for bounded status data. |
| `cancel(authorization)` | Return true only when the adapter can verify that execution stopped. Use native cancellation, a process lease or another backend guarantee. |

Each tool has a unique lowercase name, description, integer `schemaVersion`, JSON object `inputSchema`, optional `outputSchema`, and boolean `available`. `dependencies`, `permissions` and `constraints` are optional strings arrays. Reject unsupported resource scopes locally. Do not make provider-controlled tool names or annotations a source of permissions. V1 requires the existing signed Action approval on each operation, and Core only admits native and isolated environments. A new executor for sensitive capabilities needs a Core-owned resource and policy mapping before it is enabled.

## Protocol version 1

- The hello carries the provider protocol version, device Ed25519 public key, client nonce and ephemeral X25519 public key. Core signs the exact transcript, including its ephemeral key. The client pins Core's fingerprint and proves its own enrolled Ed25519 identity. First enrollment sends the provider-specific pairing code only inside the authenticated encrypted frame. Existing provider connections prove the full enrolled key.
- After the hello, frames use direction-specific ChaCha20-Poly1305 keys derived from the ephemeral secret and signed transcript. A separate monotonically increasing counter per direction is included in the nonce. A stale, repeated or altered frame fails authentication. Core issues a new generation on every connection and accepts reports and results only on the current connection.
- The manifest pin covers tool names, descriptions, versions, schemas and descriptive constraints. Live availability and local lending revisions are separate. An unexpected manifest change withdraws its tools until Core approves the exact current manifest. Gateway calls recheck schema and permission even when a model caches a catalog.
- A Core invocation contains a signed Action ID, bot, session, task, device, generation, exact tool and arguments, policy and lending revisions, schema pin and expiry. The device locally validates the signature and its current report. The Python SDK journals the operation before calling the adapter and refuses to execute a duplicate Action ID.
- The Action Manager keeps work queued while the device is offline or busy. Once sent, work interrupted by a lost connection becomes uncertain. Reconnection sends authenticated journal receipts for recently completed operations. Core reconciles a receipt only if it matches the original dispatch digest, device and generation and access is still valid. The journal does not retain private result bodies. Unconfirmed operations stay uncertain.

## Windows and Chrome boundaries

The Windows adapter available here is scoped to `app_list` and `office_status`. The Office probe checks installation through the existing backend, without attaching to running documents. The Windows Sandbox path needs a device-local lease and verified input release, restricted network and redirection, and a broker that prevents host fallback. It is single-instance and the current Office COM implementation explicitly declines to run inside that Sandbox.

The Windows installer currently ships the top-level `extension/` version. It has 22 inbound operations and supports 28 engine browser schemas. The private Core bridge in `computer-use/extension/` uses different target and transfer machinery, including profile and tab/origin controls and cancellation. Windows Chrome access depends on a Windows-specific trusted profile and origin boundary before the gateway can authorize it.
