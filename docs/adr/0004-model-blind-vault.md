# ADR 0004 — A model-blind vault: the daemon logs bots in, bots never see passwords

Status: accepted (M2, E12)

## Context

Bots need to log in to sites (shops, school portals, dashboards). A password that
reaches a model can leak through its output, a tool call, a screenshot or a
prompt-injected page. The user also keeps a self-hosted Vaultwarden and wants
Cindro to see only a dedicated "Cindro" collection.

## Decision

1. **Storage (E12.01).** `VaultStore` — libsodium `crypto_secretbox` (XSalsa20-
   Poly1305) per entry, a random 32-byte vault key in `vault/vault.key`, wrapped by
   `SecretCipher` (Secret Service on Linux, DPAPI on Windows). With no keyring
   (headless server) the key file falls back to raw-in-0600, exactly like
   `secrets.json`. Only metadata (origin, username, profile, trust domain, mode)
   is ever listed.
2. **Recovery.** `vault.recovery.export` (needs the recovery PIN) wraps the vault
   key with Argon2id(PIN) + secretbox; `vault.recovery.restore` unwraps it after a
   lost keyring / new machine. Tested by deleting the key file and restoring
   (`core/tests/vault_store_test.cpp`, `scripts/vault_smoke.py`).
3. **The fill (E12.02).** The agent calls `vault_login(origin)`; the **daemon**
   decrypts the entry and fills the page itself over the vault-bound profile's
   DevTools port (values passed as JSON literals, input events dispatched), only
   into a page whose origin equals the entry's origin. The agent gets `ok`/`not ok`.
   The engine never holds the password, so a model with a shell that reads the
   engine token still cannot retrieve one (`vault.login` returns no secret).
4. **Vault-bound profiles (E12.02/E12.05).** Logins happen only in a
   `BrowserProfileStore` profile marked vault-bound, owned by one bot + trust
   domain (shareable), locked to one session. On it the policy denies
   `browser.eval`, `browser.cdp`, `browser.snapshot`, devtools/console tools, and
   every screen / frame / clipboard capture for 15 s after a fill.
5. **Asks (E12.06).** The first login to an origin asks; entries set to "ask me
   each time" ask every time — both as bound approvals answered with the phone's
   fingerprint proof (E10). "Log in by itself" fills without asking once the site
   is known.
6. **Redaction (E12.03).** Every decrypted secret is registered with the
   daemon's `Redactor` (audit, logs, gateway output) and the engine redacts
   credential-shaped strings from every tool result before the model sees it.
7. **Vaultwarden (E12.08).** A *service* account that is a member of only the
   "Cindro" collection; its client id / secret / master password live in the
   daemon's encrypted secrets. `vault.vaultwarden.sync` (user-only) runs the `bw`
   CLI in an isolated app-data dir, imports items of that collection only
   (double-checked per item), takes the per-item mode from a `cindro_mode`
   custom field, and removes entries that left the collection.

## Consequences

- The page's own JavaScript can read a filled field (inherent to any autofill);
  origin binding + new-domain asks limit which pages get it.
- Without the recovery blob, a lost keyring is a lost vault (by design).
- The `bw` CLI must be installed on cindro-core for Vaultwarden; it is not a
  build dependency.
