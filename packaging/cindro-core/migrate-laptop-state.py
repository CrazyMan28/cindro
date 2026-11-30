#!/usr/bin/env python3
"""cindro-migrate: move today's laptop Cindro state onto cindro-core (E03.12).

One authority: after this, cindro-core's jarvisd owns sessions, memories,
skills, agents, schedules and secrets, and the laptop's own jarvisd is turned
off. The steps, each a subcommand, so every one can be checked on its own:

  laptop$ cindro-migrate export --out cindro-state.tar          # sqlite online backup + files + manifest
  server$ sudo cindro-migrate import --bundle cindro-state.tar  # into /srv/cindro/state, owned by cindro
  server$ sudo cindro-migrate diff --bundle cindro-state.tar --json > diff.json   # the store diff
  laptop$ cindro-migrate disable-laptop --diff diff.json        # only when the diff shows no loss

or all of it from the laptop in one go:   cindro-migrate push --host cindro-admin@cindro-core

What moves: jarvis.db (sessions, events, memories, schedules, tasks, MCP
servers, plugins, kanban, audit...: every table, via sqlite's online backup),
the data dir's files (skills/, agents/, commands/, todos/, saved widgets, ...)
and config.toml. Secrets: secrets.json is read in the clear on the laptop (from
the Secret Service when it is OS-protected), RE-WRAPPED for the trip with a
passphrase you choose (AES-256-CTR via openssl + HMAC-SHA256, keys from PBKDF2,
600k rounds) and written on the server as its own 0600 secrets.json.

What does NOT move: control_token, device identity keys, outpost tokens and
paired-device keys. cindro-core has its own identity, so the laptop and the
phone pair again (the installer prints the codes); the Outpost hub moves to the
server and the laptop becomes an Outpost agent.

The diff compares every table row by row (by rowid, on the columns the laptop
had, so a newer server schema with extra columns is not a false alarm) plus
every file's sha256 and the set of secret names. "no_loss": true means every
laptop row, file and secret is on the server.
"""

from __future__ import annotations

import argparse
import getpass
import hashlib
import hmac
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path
from typing import Optional

BUNDLE_VERSION = 1
NEVER_COPY = {  # identity and transport credentials stay with their machine
    "control_token", "identity.key", "identity.pub", "outpost_mcp_token", "device_keys.json",
    "secrets.json",            # travels separately, re-wrapped
}
SKIP_DATA_DIRS = {"agent"}     # per-session runtime (nested desktops, isolated CODEX_HOMEs)
PBKDF2_ROUNDS = 600_000


def die(msg: str, code: int = 1):
    print(f"cindro-migrate: {msg}", file=sys.stderr)
    sys.exit(code)


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------- sqlite

def db_tables(con: sqlite3.Connection) -> list[str]:
    rows = con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                       "ORDER BY name").fetchall()
    return [r[0] for r in rows]


def table_columns(con, table: str) -> list[str]:
    return [r[1] for r in con.execute(f'PRAGMA table_info("{table}")')]


def row_digests(con, table: str, columns: list[str]) -> dict:
    """rowid -> sha256 of the row's values for `columns` (WITHOUT ROWID tables: key = full row)."""
    cols = ", ".join(f'"{c}"' for c in columns)
    out = {}
    try:
        cur = con.execute(f'SELECT rowid, {cols} FROM "{table}"')
        keyed = True
    except sqlite3.OperationalError:
        cur = con.execute(f'SELECT {cols} FROM "{table}"')
        keyed = False
    for row in cur:
        vals = row[1:] if keyed else row
        blob = json.dumps([v.hex() if isinstance(v, bytes) else v for v in vals], default=str).encode()
        d = hashlib.sha256(blob).hexdigest()
        out[str(row[0]) if keyed else d] = d
    return out


def db_summary(path: Path) -> dict:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        res = {}
        for t in db_tables(con):
            cols = table_columns(con, t)
            dig = row_digests(con, t, cols)
            res[t] = {"rows": len(dig), "columns": cols,
                      "digest": hashlib.sha256("".join(sorted(dig.values())).encode()).hexdigest()}
        return res
    finally:
        con.close()


def sqlite_backup(src: Path, dest: Path) -> None:
    """Online, consistent copy even while the laptop jarvisd is writing."""
    s = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    d = sqlite3.connect(dest)
    try:
        s.backup(d)
    finally:
        d.close()
        s.close()


# --------------------------------------------------------------------------- secrets

def read_laptop_secrets(config_dir: Path) -> dict:
    f = config_dir / "secrets.json"
    if not f.exists():
        return {}
    doc = json.loads(f.read_text(encoding="utf-8") or "{}")
    if not doc.get("_cindro_secret_v1"):
        return doc                                   # legacy plaintext (0600)
    backend = doc.get("backend")
    if backend == "secretservice":                   # core/src/SecretCipher.cpp: one item, purpose=secrets_json
        exe = shutil.which("secret-tool")
        if not exe:
            die("secrets.json is in the Secret Service; install secret-tool (libsecret-tools) to export it")
        out = subprocess.run([exe, "lookup", "purpose", "secrets_json"], capture_output=True, text=True, timeout=30)
        if out.returncode != 0 or not out.stdout.strip():
            die("could not read secrets from the Secret Service (is the keyring unlocked?)")
        return json.loads(out.stdout)
    die(f"secrets.json backend {backend!r} cannot be exported here")
    return {}


def _keys(passphrase: str, salt: bytes) -> tuple[bytes, bytes]:
    k = hashlib.pbkdf2_hmac("sha256", passphrase.encode(), salt, PBKDF2_ROUNDS, dklen=64)
    return k[:32], k[32:]


def wrap_secrets(secrets: dict, passphrase: str) -> bytes:
    """openssl AES-256-CTR (key/iv from PBKDF2) + HMAC-SHA256 over salt|iv|ciphertext."""
    salt, iv = os.urandom(16), os.urandom(16)
    enc_key, mac_key = _keys(passphrase, salt)
    plain = json.dumps(secrets, sort_keys=True).encode()
    out = subprocess.run(["openssl", "enc", "-aes-256-ctr", "-K", enc_key.hex(), "-iv", iv.hex()],
                         input=plain, capture_output=True, timeout=60)
    if out.returncode != 0:
        die("openssl failed to encrypt the secrets: " + out.stderr.decode(errors="replace"))
    body = salt + iv + out.stdout
    return b"CINDROSEC1" + hmac.new(mac_key, body, "sha256").digest() + body


def unwrap_secrets(blob: bytes, passphrase: str) -> dict:
    if not blob.startswith(b"CINDROSEC1"):
        raise ValueError("not a cindro secrets bundle")
    tag, body = blob[10:42], blob[42:]
    salt, iv, ct = body[:16], body[16:32], body[32:]
    enc_key, mac_key = _keys(passphrase, salt)
    if not hmac.compare_digest(tag, hmac.new(mac_key, body, "sha256").digest()):
        raise ValueError("wrong passphrase or damaged secrets (HMAC mismatch)")
    out = subprocess.run(["openssl", "enc", "-d", "-aes-256-ctr", "-K", enc_key.hex(), "-iv", iv.hex()],
                         input=ct, capture_output=True, timeout=60)
    if out.returncode != 0:
        raise ValueError("openssl failed to decrypt")
    return json.loads(out.stdout)


def secret_fingerprints(secrets: dict) -> dict:
    """name -> sha256(value): compares values without printing them."""
    return {k: hashlib.sha256(json.dumps(v, sort_keys=True).encode()).hexdigest() for k, v in secrets.items()}


def get_passphrase(confirm: bool) -> str:
    f = os.environ.get("CINDRO_MIGRATE_PASSPHRASE_FILE")
    if f:
        return Path(f).read_text(encoding="utf-8").strip()
    p = getpass.getpass("Passphrase for the secrets in this bundle: ")
    if confirm and getpass.getpass("Again: ") != p:
        die("passphrases differ")
    if len(p) < 12:
        die("use at least 12 characters")
    return p


# --------------------------------------------------------------------------- export / import

def walk_files(root: Path, skip_dirs=frozenset(), skip_names=frozenset()) -> list[Path]:
    out = []
    if not root.exists():
        return out
    for dirpath, dirnames, filenames in os.walk(root):
        rel = Path(dirpath).relative_to(root)
        if rel.parts and rel.parts[0] in skip_dirs:
            dirnames[:] = []
            continue
        dirnames[:] = [d for d in dirnames if not (not rel.parts and d in skip_dirs)]
        for n in filenames:
            if n in skip_names or n.startswith("jarvis.db"):
                continue
            p = Path(dirpath) / n
            if p.is_file() and not p.is_symlink():
                out.append(p)
    return sorted(out)


def cmd_export(a) -> int:
    cfg, data = Path(a.config_dir).expanduser(), Path(a.data_dir).expanduser()
    db = data / "jarvis.db"
    if not db.exists():
        die(f"no {db}: nothing to migrate")
    work = Path(tempfile.mkdtemp(prefix="cindro-export-"))
    try:
        (work / "data").mkdir()
        sqlite_backup(db, work / "data" / "jarvis.db")
        files = {}
        for p in walk_files(data, SKIP_DATA_DIRS, NEVER_COPY):
            rel = "data/" + str(p.relative_to(data))
            (work / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, work / rel)
            files[rel] = sha256_file(work / rel)
        if (cfg / "config.toml").exists():
            (work / "config").mkdir()
            shutil.copy2(cfg / "config.toml", work / "config" / "config.toml")
            files["config/config.toml"] = sha256_file(work / "config" / "config.toml")
        secrets = read_laptop_secrets(cfg)
        if secrets:
            (work / "secrets.enc").write_bytes(wrap_secrets(secrets, get_passphrase(confirm=True)))
            files["secrets.enc"] = sha256_file(work / "secrets.enc")
        files["data/jarvis.db"] = sha256_file(work / "data" / "jarvis.db")
        manifest = {"bundle_version": BUNDLE_VERSION, "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "source_host": os.uname().nodename, "files": files,
                    "db": db_summary(work / "data" / "jarvis.db"),
                    "secrets": secret_fingerprints(secrets)}
        (work / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True))
        out = Path(a.out)
        with tarfile.open(out, "w") as tar:
            for p in sorted(work.rglob("*")):
                if p.is_file():
                    tar.add(p, arcname=str(p.relative_to(work)))
        os.chmod(out, 0o600)
        print(f"exported {sum(v['rows'] for v in manifest['db'].values())} rows in {len(manifest['db'])} tables, "
              f"{len(files) - 1} files, {len(secrets)} secrets -> {out}")
        return 0
    finally:
        shutil.rmtree(work, ignore_errors=True)


def open_bundle(path: str) -> tuple[Path, dict]:
    work = Path(tempfile.mkdtemp(prefix="cindro-import-"))
    with tarfile.open(path) as tar:
        for m in tar.getmembers():
            if not m.isfile() or m.name.startswith("/") or ".." in Path(m.name).parts:
                die(f"refusing odd bundle member {m.name!r}")
        tar.extractall(work, filter="data") if hasattr(tarfile, "data_filter") else tar.extractall(work)  # noqa: S202
    manifest = json.loads((work / "manifest.json").read_text())
    for rel, digest in manifest["files"].items():
        if sha256_file(work / rel) != digest:
            die(f"bundle damaged: {rel} does not match its manifest sha256")
    return work, manifest


def chown_tree(root: Path, owner: Optional[str]) -> None:
    if not owner or os.geteuid() != 0:
        return
    for p in [root, *root.rglob("*")]:
        shutil.chown(p, owner, owner)


def cmd_import(a) -> int:
    cfg, data = Path(a.config_dir), Path(a.data_dir)
    work, manifest = open_bundle(a.bundle)
    try:
        target_db = data / "jarvis.db"
        if target_db.exists() and not a.force:
            con = sqlite3.connect(target_db)
            has = sum(con.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
                      for t in db_tables(con) if t in ("sessions", "memories", "schedules"))
            con.close()
            if has:
                die(f"{target_db} already has sessions/memories/schedules: cindro-core is already an authority. "
                    f"Refusing to overwrite (use --force only on a fresh server).")
        data.mkdir(parents=True, exist_ok=True)
        cfg.mkdir(parents=True, exist_ok=True)
        for rel in manifest["files"]:
            if rel == "secrets.enc":
                continue
            src = work / rel
            dest = (data / rel[len("data/"):]) if rel.startswith("data/") else (cfg / rel[len("config/"):])
            if rel == "config/config.toml" and dest.exists():
                dest = cfg / "config.toml.from-laptop"   # never clobber the server's role=server config
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
        if (work / "secrets.enc").exists():
            secrets = unwrap_secrets((work / "secrets.enc").read_bytes(), get_passphrase(confirm=False))
            existing = {}
            sf = cfg / "secrets.json"
            if sf.exists():
                doc = json.loads(sf.read_text() or "{}")
                existing = {} if doc.get("_cindro_secret_v1") else doc
            merged = dict(existing, **secrets)
            fd = os.open(sf.with_suffix(".json.new"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as fh:
                json.dump(merged, fh, indent=1)
            os.replace(sf.with_suffix(".json.new"), sf)
        chown_tree(data, a.owner)
        chown_tree(cfg, a.owner)
        print(f"imported into {data} and {cfg}; now run: cindro-migrate diff --bundle {a.bundle}")
        return 0
    finally:
        shutil.rmtree(work, ignore_errors=True)


def store_diff(manifest: dict, bundle_db: Path, data: Path, cfg: Path, secrets_now: dict) -> dict:
    report = {"tables": {}, "files": {}, "secrets": {}, "no_loss": True}
    target = data / "jarvis.db"
    tcon = sqlite3.connect(f"file:{target}?mode=ro", uri=True) if target.exists() else None
    bcon = sqlite3.connect(f"file:{bundle_db}?mode=ro", uri=True)
    try:
        for t in db_tables(bcon):
            cols = table_columns(bcon, t)
            want = row_digests(bcon, t, cols)
            if tcon is None or t not in db_tables(tcon):
                report["tables"][t] = {"laptop": len(want), "server": 0, "missing": len(want), "changed": 0}
                report["no_loss"] = report["no_loss"] and not want
                continue
            tcols = set(table_columns(tcon, t))
            if not set(cols) <= tcols:
                report["tables"][t] = {"laptop": len(want), "error": f"server lacks columns {sorted(set(cols) - tcols)}"}
                report["no_loss"] = False
                continue
            have = row_digests(tcon, t, cols)
            missing = [k for k in want if k not in have]
            changed = [k for k in want if k in have and have[k] != want[k]]
            report["tables"][t] = {"laptop": len(want), "server": len(have), "missing": len(missing),
                                   "changed": len(changed)}
            if missing or changed:
                report["no_loss"] = False
    finally:
        bcon.close()
        if tcon:
            tcon.close()
    for rel, digest in manifest["files"].items():
        if rel in ("secrets.enc", "data/jarvis.db"):
            continue
        dest = (data / rel[len("data/"):]) if rel.startswith("data/") else (cfg / "config.toml.from-laptop")
        if rel == "config/config.toml" and not dest.exists():
            dest = cfg / "config.toml"
        st = "ok" if dest.exists() and sha256_file(dest) == digest else ("changed" if dest.exists() else "missing")
        report["files"][rel] = st
        if st != "ok" and rel != "config/config.toml":
            report["no_loss"] = False
    now = secret_fingerprints(secrets_now)
    for name, fp in manifest.get("secrets", {}).items():
        st = "ok" if now.get(name) == fp else ("changed" if name in now else "missing")
        report["secrets"][name] = st
        if st != "ok":
            report["no_loss"] = False
    report["bundle_sha256"] = manifest.get("_bundle_sha256")
    return report


def cmd_diff(a) -> int:
    work, manifest = open_bundle(a.bundle)
    try:
        manifest["_bundle_sha256"] = sha256_file(Path(a.bundle))
        cfg = Path(a.config_dir)
        sf = cfg / "secrets.json"
        secrets_now = {}
        if sf.exists():
            doc = json.loads(sf.read_text() or "{}")
            secrets_now = {} if doc.get("_cindro_secret_v1") else doc
        rep = store_diff(manifest, work / "data" / "jarvis.db", Path(a.data_dir), cfg, secrets_now)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    if a.json:
        print(json.dumps(rep, indent=1, sort_keys=True))
    else:
        print(f"{'table':28} {'laptop':>8} {'server':>8} {'missing':>8} {'changed':>8}")
        for t, r in sorted(rep["tables"].items()):
            print(f"{t:28} {r.get('laptop', 0):>8} {r.get('server', 0):>8} {r.get('missing', '-'):>8} "
                  f"{r.get('changed', '-'):>8}  {r.get('error', '')}")
        bad = {k: v for k, v in rep["files"].items() if v != "ok"}
        print(f"files: {len(rep['files']) - len(bad)} ok" + (f", not ok: {bad}" if bad else ""))
        sbad = {k: v for k, v in rep["secrets"].items() if v != "ok"}
        print(f"secrets: {len(rep['secrets']) - len(sbad)} ok" + (f", not ok: {sorted(sbad)}" if sbad else ""))
        print("NO DATA LOSS" if rep["no_loss"] else "DATA MISSING ON THE SERVER: do not disable the laptop yet")
    return 0 if rep["no_loss"] else 1


def cmd_disable_laptop(a) -> int:
    rep = json.loads(Path(a.diff).read_text())
    if not rep.get("no_loss"):
        die("the store diff does not show 'no_loss': keeping the laptop jarvisd as the authority")
    if a.bundle and rep.get("bundle_sha256") and sha256_file(Path(a.bundle)) != rep["bundle_sha256"]:
        die("that diff was made for a different bundle")
    if not a.yes:
        ans = input("Turn off this laptop's own jarvisd (cindro-core is now the authority)? [y/N] ").strip().lower()
        if ans not in ("y", "yes"):
            print("Nothing changed.")
            return 1
    cmds = [["systemctl", "--user", "disable", "--now", "jarvisd.service"]]
    for c in cmds:
        print("+ " + " ".join(c))
        if not a.dry_run:
            subprocess.run(c, check=False)
    marker = Path(a.config_dir).expanduser() / "MIGRATED_TO_CINDRO_CORE"
    if not a.dry_run:
        marker.write_text(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                                      "bundle_sha256": rep.get("bundle_sha256")}) + "\n")
    print(f"Laptop jarvisd disabled; marker {marker}. Undo: systemctl --user enable --now jarvisd")
    return 0


def cmd_push(a) -> int:
    """Laptop-side one-shot: export, copy, import, diff, then disable (asks once)."""
    tmp = Path(tempfile.mkdtemp(prefix="cindro-push-"))
    bundle = tmp / "cindro-state.tar"
    try:
        exp = argparse.Namespace(config_dir=a.config_dir, data_dir=a.data_dir, out=str(bundle))
        cmd_export(exp)
        remote = "/tmp/cindro-state.tar"
        subprocess.run(["scp", str(bundle), f"{a.host}:{remote}"], check=True)
        subprocess.run(["ssh", "-t", a.host, "sudo", "/opt/cindro/bin/cindro-migrate", "import", "--bundle", remote],
                       check=True)
        diff = subprocess.run(["ssh", a.host, "sudo", "/opt/cindro/bin/cindro-migrate", "diff", "--bundle", remote,
                               "--json"], capture_output=True, text=True)
        (tmp / "diff.json").write_text(diff.stdout)
        print(diff.stdout)
        if diff.returncode != 0:
            die("the store diff found missing data on the server: the laptop stays the authority")
        dis = argparse.Namespace(diff=str(tmp / "diff.json"), bundle=str(bundle), yes=a.yes,
                                 dry_run=False, config_dir=a.config_dir)
        return cmd_disable_laptop(dis)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main(argv=None) -> int:
    home = Path.home()
    ap = argparse.ArgumentParser(description="Move laptop Cindro state to cindro-core (E03.12)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    lap_cfg = os.environ.get("JARVIS_CONFIG_DIR", str(home / ".config/jarvis"))
    lap_data = os.environ.get("JARVIS_DATA_DIR", str(home / ".local/share/jarvis"))
    e = sub.add_parser("export"); e.add_argument("--out", required=True)
    e.add_argument("--config-dir", default=lap_cfg); e.add_argument("--data-dir", default=lap_data)
    for name in ("import", "diff"):
        s = sub.add_parser(name)
        s.add_argument("--bundle", required=True)
        s.add_argument("--config-dir", default="/srv/cindro/state/config")
        s.add_argument("--data-dir", default="/srv/cindro/state/data")
        s.add_argument("--owner", default="cindro")
        s.add_argument("--force", action="store_true")
        s.add_argument("--json", action="store_true")
    d = sub.add_parser("disable-laptop"); d.add_argument("--diff", required=True); d.add_argument("--bundle")
    d.add_argument("--yes", action="store_true"); d.add_argument("--dry-run", action="store_true")
    d.add_argument("--config-dir", default=lap_cfg)
    p = sub.add_parser("push"); p.add_argument("--host", required=True); p.add_argument("--yes", action="store_true")
    p.add_argument("--config-dir", default=lap_cfg); p.add_argument("--data-dir", default=lap_data)
    a = ap.parse_args(argv)
    return {"export": cmd_export, "import": cmd_import, "diff": cmd_diff,
            "disable-laptop": cmd_disable_laptop, "push": cmd_push}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
