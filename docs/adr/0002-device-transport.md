# ADR 0002: Device and client transport — ws:// on the tailnet with pinned ed25519 identities

- **Status:** accepted (E43.07). Revisit if a device ever has to reach cindro-core off the tailnet.
- **Date:** 2026-11-30
- **Builds on:** [DECISIONS.md](../redesign/DECISIONS.md) (Tailscale between the R710 VM, the Victus laptop and the
  S25+), E43 (remote desktop clients), E04 (heartbeat, lending, dual boot), E05 (one event stream).

## Context

Every client that is not the server itself talks to cindro-core over one WebSocket: the phone (Contract C since
Wave 3), and now the Linux and Windows desktop apps (E43, role `client`). The question is how that socket is
protected, how a device says what it can do, and what happens when a device or the server is unreachable.

## Options

| Option | For | Against |
|---|---|---|
| **A. ws:// bound ONLY to the tailnet address (+ loopback), WireGuard does transport encryption, ed25519 device keys + pinned server fingerprint do authentication** | Tailscale already encrypts and authenticates every packet between the three machines; no certificate to issue, rotate or pin on a phone; the device and server identities are separate from the network identity, so a stolen tailnet node key alone gets nothing | Anyone ON the tailnet can open the socket (they still need a paired device key); no protection if the daemon were ever bound to a LAN/public interface |
| B. wss:// with a self-signed cert pinned on every client | Defence in depth if the tailnet were compromised | Certificate lifecycle on a phone and two OSes, for an attacker who already owns a tailnet node *and* a paired device key |
| C. wss:// via `tailscale serve` (Let's Encrypt cert for the ts.net name) | Real CA cert, no pinning code | Requires MagicDNS + HTTPS enabled on the tailnet; adds a proxy hop to every frame and every binary mirror frame |

## Decision

**Option A.** jarvisd binds the device channel to `127.0.0.1` and the tailnet (`tailscale0`) address only — never
`0.0.0.0`. Every connection proves possession of a paired ed25519 key (challenge/sign); the server's identity
fingerprint is pinned at pairing and checked on every reconnect by the phone and the desktop app (a changed
fingerprint refuses to connect). Roles are fixed by the pairing code the admin minted (`phone` or `client`), never
by what a device says at hello. Outpost pairing (`/pair/*`) is served only to tailnet/loopback peers or over https
(`tailscale serve`), see docs/OUTPOST.md.

Capability routing and offline reconciliation, decided together with the transport:

- **Capabilities:** a device advertises `kind`, `platform`, `machine_id` at hello and `caps` in
  `device.heartbeat`/`device.capabilities`; what it *lends* is the user's per-device lend setting on the server
  (pairing alone lends nothing). The `TaskRouter` places work from the task spec and the user's words only.
- **Liveness:** devices heartbeat every 30 s; three missed => offline, socket dropped, lent tools withdrawn. A
  laptop's returning heartbeat restores its tools and releases its queued work at once. Two OS identities with
  the same `machine_id` (dual boot) are never online together.
- **Offline reconciliation:** clients keep their cached view and an outbox of request_id-tagged actions; on
  reconnect they resubscribe with `since_seq` (exactly the missed events) and flush the outbox once (the server's
  request_id idempotency drops duplicates). Approvals are persisted and first-valid-wins; tasks keep their lease,
  checkpoint and session, so a reclaimed task resumes where it stopped.

## Consequences

- No TLS code in jarvisd, the desktop app or Android for the device channel.
- If cindro-core must ever be reachable off the tailnet, this ADR is reopened (option C is the next step, not B).
- The binary mirror stream keeps its zero-copy path.

## Verification

- `scripts/remote_client_smoke.py`: the device channel is not bound to a wildcard address; a client signs in with
  its own key and no token; a phone cannot make itself a client; the real desktop app connects with only its key.
- Server identity: a client sends a fresh `client_nonce` in its hello; the server answers the challenge with
  `server_sig` = ed25519(daemon key, "cindro-server-auth-v1" || nonce || challenge) and the desktop app verifies it
  against the server key it pinned at pairing BEFORE signing anything (an unpinned server is refused). This stops
  an impostor server. It does not stop a live relay by an attacker already inside the tailnet (no channel
  binding without TLS) — that is the WireGuard layer's job, and the reason this ADR keeps the device channel off
  every non-tailnet interface. `scripts/remote_client_smoke.py` verifies the proof on every client connect.
- `scripts/device_lending_smoke.py`, `scripts/revoke_live_socket.py`, `scripts/cross_device_stream.py`,
  `scripts/approval_store_smoke.py`: liveness, revoke, resume and approvals as described above.
