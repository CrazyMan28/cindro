# ADR 0003 — Approvals reach the phone without Firebase; no degraded path below API 30

Status: accepted (M2, E10.13) · Validation on the Galaxy S25+ is E10.16 (open)

## Context

Every approval is now a signature from a hardware-backed key on the user's phone
(E10.01–E10.03): a P-256 Keystore key behind a class-3 fingerprint (`bio`), and a
device-PIN key (`cred`) the app offers only after the fingerprint can't be used.
The phone has to *see* the approval to sign it, including when the app is in the
background and the phone is dozing. Firebase is not a dependency of Cindro (no
Google account in the loop, private install), so the delivery path is the
authenticated device WebSocket that `JarvisConnectionService` already holds.

## Decision

1. **Delivery = the device WebSocket**, held by `JarvisConnectionService`
   (foreground service, type `remoteMessaging`, already declared with
   `FOREGROUND_SERVICE_REMOTE_MESSAGING`). The daemon pushes
   `approval.requested` (with the challenge to sign) to every authed phone; the
   service posts ONE actionable heads-up per approval (Approve → lock-screen
   `ApprovalActivity`, Deny → broadcast, no fingerprint). FCM, when configured,
   stays a wake-up hint only — never the approval channel.
2. **Reconnect = exactly once.** On authentication the daemon sends
   `approval.pending` with every still-pending approval; the app de-duplicates by
   `approval_id`, so a phone that was offline gets each approval once.
   `approval.resolved` (from any device) cancels the notification everywhere.
3. **Battery exemption** is requested at pairing (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`,
   already declared) so Doze does not cut the socket; the service reconnects
   with backoff when it is cut anyway.
4. **minSdk 30.** `setUserAuthenticationParameters` (per-use auth, biometric vs
   device-credential keys) needs API 30. There is no degraded approval path for
   older phones: an approval the phone can't sign doesn't happen. The desktop
   never approves by itself (it forwards to the phone); with no phone enrolled the
   only way is the Argon2id recovery PIN (3 tries / 30 min, persisted).

## Measurements

| Path | Where | Result |
|---|---|---|
| `approval.request` → `approval.requested` frame on the phone socket | container, loopback, 30 runs (`scratchpad lat.py`, same code path as `scripts/approval_proof_check.py`) | median 41.5 ms, p95 42.9 ms, max 49 ms |
| Same, phone screen off / Doze, battery-exempt | Galaxy S25+ (One UI) | **to be recorded in E10.16** (needs the phone) |
| Same, phone in Doze, NOT exempt | Galaxy S25+ | **to be recorded in E10.16** — expected: delayed to the next maintenance window; this is why the exemption is requested |

## Consequences

- An approval needs the phone to be reachable; when it isn't, the desktop shows
  "waiting for your phone" with Resend, and LockGate fails closed to the recovery PIN.
- Android 14/15 limit some foreground-service types; `remoteMessaging` is the
  justified type for a long-lived socket that delivers user-visible messages.
- No setting can relax fingerprint-for-every-approval (E10.10,
  `scripts/approval_proof_check.py` asserts it).
