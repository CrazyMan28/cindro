# Backup pull contract (cindro-core → phone)

The server half of DECISIONS.md **E00.17**: cindro-core makes one encrypted backup every night
(`packaging/cindro-backup`, E07.04); the phone's Termux package (`cindro-backup` for Termux,
**E41.10**) pulls it over Tailscale, verifies it and keeps several versions. This page is the
contract between the two. Anything not written here is not part of it.

## 1. What the server produces

```
<backup dir>/                         default ~/.local/share/jarvis/backups (CINDRO_BACKUP_DIR), 0700
  index.json                          all backups, newest first (below)
  LATEST                              name of the newest backup + "\n"
  cindro-20261130T031702Z/            one directory per backup; name = cindro-<UTC>Z[-N]
    manifest.json                     plaintext, the only thing you can read without the key
    archive.tar.gz.age                age-encrypted tar.gz
```

* Names match `^cindro-\d{8}T\d{6}Z(-\d{1,3})?$`. Sorting by `(created_unix, N)` is creation
  order. A directory appears only when complete (written as `.<name>` and renamed), so a pull
  never sees a half-written backup.
* Retention on the server: the newest `CINDRO_BACKUP_KEEP` (default 7). The phone keeps its
  own history independently.

### `index.json`

```json
{"format": "cindro-backup-index/1", "latest": "cindro-20261130T031702Z",
 "backups": [{"name": "...", "created": "2026-11-30T03:17:02+00:00", "created_unix": 1796008622,
              "archive_size": 1234567, "archive_sha256": "<hex>"}]}
```

### `manifest.json` (outer manifest)

```json
{"format": "cindro-backup/1", "name": "...", "created": "...", "created_unix": 0, "host": "cindro-core",
 "archive": {"file": "archive.tar.gz.age", "size": 0, "sha256": "<hex of the encrypted file>"},
 "encryption": {"scheme": "age", "recipients": ["age1..."]},
 "content": {"inner_manifest_sha256": "<hex>", "files": 0, "bytes": 0},
 "db": {"present": true, "integrity": "ok", "schema_versions": {"sessions": 1, "audit": 2, "...": 1}},
 "audit": {"present": true, "ok": true, "rows": 0, "head_id": 0, "head_hash": "<hex>"}}
```

A client must reject an unknown `format` and must not rely on fields not listed here.

### Inside the archive (after decryption)

```
MANIFEST.json        inner manifest: every file's path, size, sha256; excluded paths; db info
data/jarvis.db       SQLite snapshot (online backup API), credentials scrubbed, VACUUMed
data/...             skills, agents, commands, files, widgets, ... (runtime/reproducible dirs excluded)
config/...           config.toml, hooks.json, policies, voices, devices.json (public keys) ...
audit.jsonl          the audit log, one row per line, hash-chained (E07.01)
```

`sha256(MANIFEST.json bytes)` equals `content.inner_manifest_sha256` in the outer manifest.

## 2. Encryption and the recovery key

* **age** (age-encryption.org/v1), X25519 recipients. The server stores only the public
  recipient (`~/.config/jarvis/backup_recipients.txt`), so it can write backups it can never read.
* The private key is the user's **age identity**, saved only passphrase-encrypted:
  `cindro-backup init-key` runs `age-keygen`, pipes the identity into `age -p` (the user types
  the recovery passphrase) and writes `cindro-backup-identity.age`. The user moves that file off
  the server (phone, password manager). Nothing that can decrypt a backup is stored next to it,
  on the server or in the archive.
* Restore / full verify: `age -d -i cindro-backup-identity.age archive.tar.gz.age` (age asks for
  the passphrase).

## 3. What is never in a backup

Excluded by name from `~/.config/jarvis`: the whole `admin/` dir (E44 `admin_token`),
`secrets.json*`, `control_token` (E44 engine token), `identity.key`,
`*.key`, `*.pem`, `*_token`, `*token*`, `*api_key*`, `*secret*`, `*password*`, `*.env`
(`phone.env`), `plugin_keys.json`, `fcm-service-account.json`, `*credentials*`, ssh keys, `*.age`.
In the database snapshot every column named like a credential is blanked (`mcp_servers.token`,
`schedules.webhook_token`, ...), `push_tokens` is emptied, every known secret value is replaced
by `[REDACTED]` wherever else it appears (e.g. pasted into a chat), FTS indexes are optimized and
the file is VACUUMed with `secure_delete`. The backup fails (exit 5, nothing published) if any
staged byte still contains a known secret. Vaultwarden data is never touched (it has its own
backups). After a restore, API keys, tokens and device pairings are re-entered/re-paired
(E41.04 rotates them anyway).

## 4. How the phone pulls: SSH forced command over Tailscale

The phone reaches cindro-core on its tailnet name (e.g. `cindro-core`) with ordinary OpenSSH
(Termux `openssh`), using a key that is **pinned to a read-only command**. On the server:

```sh
cindro-backup authorized-key "ssh-ed25519 AAAA... cindro-phone" >> ~/.ssh/authorized_keys
# writes:  command="/home/<user>/.local/bin/cindro-backup pull-shell",restrict ssh-ed25519 AAAA... cindro-phone
```

`restrict` disables port forwarding, agent forwarding, PTY and X11; the forced command ignores
whatever the client asked for except these three requests (`SSH_ORIGINAL_COMMAND`):

| Request | Reply (stdout) | Exit |
|---|---|---|
| `index` | `index.json` (regenerated) | 0 |
| `latest` | the newest name + `\n` | 0, 3 = no backups |
| `get <name> manifest.json` | that file's bytes | 0, 3 = not found |
| `get <name> archive.tar.gz.age` | that file's bytes | 0, 3 = not found |
| anything else | nothing; `refused: ...` on stderr | 2 |

`<name>` must match the name pattern above (no paths); only the two file names are served.

Phone side, per night (and on Termux open when a night was missed):

```sh
ssh cindro@cindro-core index > index.json
name=$(jq -r .latest index.json)          # skip if already held and verified
ssh cindro@cindro-core get "$name" manifest.json      > "$name/manifest.json"
ssh cindro@cindro-core get "$name" archive.tar.gz.age > "$name/archive.tar.gz.age.part"
# verify: size + sha256 of the .part == manifest.archive.{size,sha256} == index entry; then rename
```

Optional deeper check on the phone (needs the passphrase, so only when the user asks): decrypt,
check every file against `MANIFEST.json`, `PRAGMA integrity_check` on `data/jarvis.db`, and
re-verify `audit.jsonl` (§5). `cindro-backup verify --identity ... [NAME|--all]` does exactly
this on any machine with Python 3 and age.

## 5. Audit chain in `audit.jsonl`

Each line: `{"id","ts","tool","ok","risk","summary","session_id","remote","actor","prev_hash","hash"}`
(`actor`: `admin`, `engine`, `device:<id>` or `daemon`, E44.02).
`prev_hash` of the first row is 64 zeros; each later row's `prev_hash` is the previous row's
`hash`; `hash = sha256("cindro-audit-v2\n" + for f in [id, ts, tool, ok?"1":"0", risk, summary,
session_id, remote?"1":"0", actor, prev_hash]: str(len(utf8(f))) + ":" + utf8(f) + "\n")`, hex
(an empty actor is encoded as `daemon`). The head
(`head_id`, `head_hash`) is copied into the outer manifest, so a later backup whose chain no
longer contains that head proves the log was truncated (`audit.verify` with `anchor_id` /
`anchor_hash`, or `jarvisd --audit-verify --anchor-id N --anchor-hash H`).

## 6. Limits (known)

* The archive is encrypted, not signed: anyone holding the public recipient could write a
  different, valid-looking archive. The phone pins the server by its SSH host key over Tailscale;
  signed manifests belong to E41.
* Staging is plaintext for the few seconds the backup runs (0700 dir under the backup dir,
  removed in a `finally`).
* The server keeps 7 copies; off-host copies are the phone's job (E41.10).
