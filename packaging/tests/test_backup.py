"""cindro-backup (E07.04): encrypted archive + manifest, verify, retention, secrets excluded.

The key test seeds every kind of secret Cindro keeps (secret files, token columns in
jarvis.db, a token pasted into chat history and indexed by FTS), runs a backup, decrypts it
and greps every byte for every seeded value.
"""

from __future__ import annotations

import io
import json
import os
import secrets
import sqlite3
import subprocess
import tarfile

import pytest

from conftest import PKG, load_script

BACKUP = os.path.join(PKG, "cindro-backup")
bk = load_script("cindro-backup")

CONTROL_TOKEN = secrets.token_hex(32)
SEEDED = {
    "control_token": CONTROL_TOKEN,
    "admin_token": secrets.token_hex(32),  # E44 <config>/admin/admin_token
    "openai": "sk-proj-SEEDEDopenaiKEY" + secrets.token_hex(8),
    "refresh": "1//SEEDED-refresh-" + secrets.token_hex(10),
    "outpost": "SEEDED-outpost-" + secrets.token_hex(10),
    "mistral": "SEEDEDmistral" + secrets.token_hex(10),
    "agent": "SEEDED-agent-token-" + secrets.token_hex(8),
    "twilio": "SEEDEDtwilioAuth" + secrets.token_hex(8),
    "mcp": "SEEDED-mcp-bearer-" + secrets.token_hex(8),
    "fcm": "SEEDED-fcm-token-" + secrets.token_hex(8),
    "webhook": "SEEDED-webhook-" + secrets.token_hex(8),
}
IDENTITY_KEY = os.urandom(32)


def audit_rows(n: int):
    prev, rows = "0" * 64, []
    for i in range(1, n + 1):
        r = {"id": i, "ts": 1700000000000 + i, "tool": f"t{i}", "ok": True, "risk": "low",
             "summary": f"did thing {i}", "session_id": "", "remote": False,
             "actor": ("admin", "engine", "device:p1", "daemon")[i % 4], "prev_hash": prev}
        r["hash"] = bk.audit_row_hash(r)
        prev = r["hash"]
        rows.append(r)
    return rows


def seed_state(home):
    cfg = home / ".config" / "jarvis"
    data = home / ".local" / "share" / "jarvis"
    (cfg / "control_token").write_text(SEEDED["control_token"])
    (cfg / "admin").mkdir(mode=0o700)
    (cfg / "admin" / "admin_token").write_text(SEEDED["admin_token"])
    (cfg / "secrets.json").write_text(json.dumps({
        "api_keys": {"openai": SEEDED["openai"]},
        "oauth": {"google": {"refresh_token": SEEDED["refresh"], "token_uri": "https://oauth2.example/token",
                             "client_name": "Cindro desktop"}}}))
    (cfg / "identity.key").write_bytes(IDENTITY_KEY)
    (cfg / "outpost_mcp_token").write_text(SEEDED["outpost"] + "\n")
    (cfg / "mistral_api_key").write_text(SEEDED["mistral"])
    (cfg / "phone.env").write_text(f"SERVER_PORT=8801\nAGENT_TOKEN={SEEDED['agent']}\n"
                                   f"TWILIO_AUTH_TOKEN={SEEDED['twilio']}\n")
    (cfg / "config.toml").write_text('default_brain = "codex"\n')
    (cfg / "hooks.json").write_text('{"hooks": []}')
    (cfg / "voices").mkdir()
    (cfg / "voices" / "voices.json").write_text('{"voices": [{"name": "Jarvis"}]}')
    (data / "skills" / "standup").mkdir(parents=True)
    (data / "skills" / "standup" / "SKILL.md").write_text("---\nname: standup\n---\nSummarise my day.\n")
    (data / "widgets.jsonl").write_text('{"op":"render","id":"w1"}\n')
    (data / "cli-venv" / "bin").mkdir(parents=True)
    (data / "cli-venv" / "bin" / "python").write_text("venv junk")
    (data / "agent").mkdir()
    (data / "agent" / "sway-1.sock").write_text("runtime")

    db = sqlite3.connect(data / "jarvis.db")
    db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE schema_version(component TEXT PRIMARY KEY, version INTEGER NOT NULL, updated INTEGER NOT NULL);
        INSERT INTO schema_version VALUES ('sessions',1,0),('audit',3,0);
        CREATE TABLE sessions(id TEXT PRIMARY KEY, title TEXT);
        CREATE TABLE events(session_id TEXT, seq INTEGER, json TEXT, ts INTEGER, PRIMARY KEY(session_id, seq));
        CREATE VIRTUAL TABLE events_fts USING fts5(session_id UNINDEXED, seq UNINDEXED, body);
        CREATE TABLE mcp_servers(id TEXT PRIMARY KEY, name TEXT, endpoint TEXT, token TEXT);
        CREATE TABLE push_tokens(device_id TEXT PRIMARY KEY, fcm_token TEXT, updated INTEGER);
        CREATE TABLE schedules(id TEXT PRIMARY KEY, name TEXT, prompt TEXT, webhook_token TEXT);
        CREATE TABLE memories(id TEXT PRIMARY KEY, text TEXT);
        CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, tool TEXT NOT NULL,
            ok INTEGER NOT NULL, risk TEXT, summary TEXT, session_id TEXT, remote INTEGER NOT NULL DEFAULT 0,
            prev_hash TEXT, hash TEXT, actor TEXT);
    """)
    db.execute("INSERT INTO sessions VALUES ('s1','Planning chat')")
    pasted = f"here is my control token {CONTROL_TOKEN} please keep it"
    db.execute("INSERT INTO events VALUES ('s1',1,?,1)", (json.dumps({"kind": "message", "text": pasted}),))
    db.execute("INSERT INTO events_fts VALUES ('s1',1,?)", (pasted,))
    db.execute("INSERT INTO mcp_servers VALUES ('gh','GitHub','https://mcp.example/gh',?)", (SEEDED["mcp"],))
    db.execute("INSERT INTO push_tokens VALUES ('phone-1',?,1)", (SEEDED["fcm"],))
    db.execute("INSERT INTO schedules VALUES ('sch1','brief','Morning brief',?)", (SEEDED["webhook"],))
    db.execute("INSERT INTO memories VALUES ('m1','User prefers dark roast coffee')")
    for r in audit_rows(4):
        db.execute("INSERT INTO audit VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                   (r["id"], r["ts"], r["tool"], 1, r["risk"], r["summary"], r["session_id"], 0,
                    r["prev_hash"], r["hash"], r["actor"]))
    db.commit()
    db.close()


def run(*args, env_extra=None, check=True):
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env.update(env_extra or {})
    p = subprocess.run(["python3", "-I", BACKUP, *args], capture_output=True, text=True, env=env)
    if check and p.returncode != 0:
        raise AssertionError(f"cindro-backup {args} -> {p.returncode}\n{p.stdout}\n{p.stderr}")
    return p


def decrypt_members(archive: str, identity: str) -> dict:
    plain = subprocess.run(["age", "-d", "-i", identity, archive], capture_output=True, check=True).stdout
    out = {}
    with tarfile.open(fileobj=io.BytesIO(plain), mode="r:gz") as tar:
        for ti in tar:
            if ti.isfile():
                out[ti.name] = tar.extractfile(ti).read()
    return out, plain


@pytest.fixture
def backed_up(home, age_identity):
    ident, pub = age_identity
    seed_state(home)
    r = run("run", "--json", env_extra={"CINDRO_BACKUP_RECIPIENTS": pub})
    res = json.loads(r.stdout)
    return home, ident, pub, res


def test_run_produces_stable_layout(backed_up):
    home, _ident, pub, res = backed_up
    dest = home / ".local" / "share" / "jarvis" / "backups"
    name = res["name"]
    assert bk.NAME_RE.match(name)
    assert sorted(os.listdir(dest / name)) == ["archive.tar.gz.age", "manifest.json"]
    m = json.loads((dest / name / "manifest.json").read_text())
    assert m["format"] == "cindro-backup/1"
    assert m["encryption"] == {"scheme": "age", "recipients": [pub]}
    assert m["archive"]["sha256"] == bk.sha256_file(str(dest / name / "archive.tar.gz.age"))
    assert m["db"]["integrity"] == "ok" and m["db"]["schema_versions"] == {"sessions": 1, "audit": 3}
    assert m["audit"]["ok"] is True and m["audit"]["rows"] == 4
    assert (dest / "LATEST").read_text().strip() == name
    idx = json.loads((dest / "index.json").read_text())
    assert idx["format"] == "cindro-backup-index/1" and idx["latest"] == name
    assert oct(os.stat(dest).st_mode & 0o777) == "0o700"
    assert not [p for p in os.listdir(dest) if p.startswith(".")], "staging left behind"
    # the archive really is age-encrypted
    assert (dest / name / "archive.tar.gz.age").read_bytes().startswith(b"age-encryption.org/v1")


def test_grep_finds_no_secret_in_the_archive(backed_up):
    home, ident, _pub, res = backed_up
    arc = os.path.join(res["path"], "archive.tar.gz.age")
    members, plain_tar = decrypt_members(arc, ident)
    needles = [v.encode() for v in SEEDED.values()] + [IDENTITY_KEY]
    blob = b"".join(members.values()) + plain_tar
    for label, n in zip(list(SEEDED) + ["identity.key"], needles):
        assert n not in blob, f"secret {label} leaked into the backup"
        for path, data in members.items():
            assert n not in data, f"secret {label} found in {path}"
    # the encrypted file and the plaintext manifest are clean too
    outer = open(arc, "rb").read() + open(os.path.join(res["path"], "manifest.json"), "rb").read()
    assert not any(n in outer for n in needles)
    # excluded by name, never shipped
    assert not any(p.startswith("config/admin") for p in members), "E44 admin dir excluded"
    for gone in ("config/secrets.json", "config/control_token", "config/identity.key",
                 "config/outpost_mcp_token", "config/mistral_api_key", "config/phone.env"):
        assert gone not in members
    # junk / runtime trees excluded
    assert not any(p.startswith(("data/cli-venv", "data/agent", "data/backups")) for p in members)


def test_real_data_survives(backed_up):
    _home, ident, _pub, res = backed_up
    members, _ = decrypt_members(os.path.join(res["path"], "archive.tar.gz.age"), ident)
    assert members["data/skills/standup/SKILL.md"].startswith(b"---")
    assert b"Jarvis" in members["config/voices/voices.json"]
    assert "config/config.toml" in members and "data/widgets.jsonl" in members
    inner = json.loads(members["MANIFEST.json"])
    assert {f["path"] for f in inner["files"]} == set(members) - {"MANIFEST.json"}
    assert "config/secrets.json" in inner["excluded"]
    db_path = os.path.join(res["path"], "..", "probe.db")
    open(db_path, "wb").write(members["data/jarvis.db"])
    con = sqlite3.connect(db_path)
    assert con.execute("SELECT text FROM memories").fetchone()[0] == "User prefers dark roast coffee"
    assert con.execute("SELECT token FROM mcp_servers WHERE id='gh'").fetchone()[0] == ""
    assert con.execute("SELECT endpoint FROM mcp_servers").fetchone()[0] == "https://mcp.example/gh"
    assert con.execute("SELECT COUNT(*) FROM push_tokens").fetchone()[0] == 0
    ev = con.execute("SELECT json FROM events").fetchone()[0]
    assert "[REDACTED]" in ev and "please keep it" in ev, "chat kept, pasted token masked"
    assert con.execute("SELECT COUNT(*) FROM events_fts WHERE events_fts MATCH 'keep'").fetchone()[0] == 1
    assert con.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    con.close()
    os.remove(db_path)
    rows = [json.loads(ln) for ln in members["audit.jsonl"].decode().splitlines()]
    assert bk.verify_audit_rows(rows)["ok"]
    assert [r["actor"] for r in rows] == ["engine", "device:p1", "daemon", "admin"]
    rows[0]["actor"] = "admin"  # who-did-it is under the hash
    assert not bk.verify_audit_rows(rows)["ok"]


def test_verify_outer_and_full(backed_up):
    home, ident, pub, res = backed_up
    r = run("verify", "--json")
    v = json.loads(r.stdout)
    assert v["ok"] and v["results"][0]["level"].startswith("outer")
    r = run("verify", "--json", "--identity", ident)
    v = json.loads(r.stdout)["results"][0]
    assert v["ok"] and v["level"].startswith("full"), v
    assert v["checks"] == {"format": True, "archive_size": True, "archive_sha256": True,
                           "inner_manifest_sha256": True, "file_hashes": True, "db_integrity": True,
                           "audit_chain": True}


def test_corrupt_copy_fails_verify(backed_up):
    _home, ident, _pub, res = backed_up
    arc = os.path.join(res["path"], "archive.tar.gz.age")
    data = bytearray(open(arc, "rb").read())
    data[len(data) // 2] ^= 0xFF
    open(arc, "wb").write(bytes(data))
    r = run("verify", "--json", check=False)
    assert r.returncode == 1 and "archive_sha256" in json.loads(r.stdout)["results"][0]["error"]
    # even if someone "fixes" the outer hash, decryption/authentication catches it
    mpath = os.path.join(res["path"], "manifest.json")
    m = json.load(open(mpath))
    m["archive"]["sha256"] = bk.sha256_file(arc)
    json.dump(m, open(mpath, "w"))
    r = run("verify", "--json", "--identity", ident, check=False)
    assert r.returncode == 1
    assert not json.loads(r.stdout)["results"][0]["ok"]


def test_retention_keeps_newest(home, age_identity):
    _ident, pub = age_identity
    seed_state(home)
    names = [json.loads(run("run", "--json", "--keep", "2",
                            env_extra={"CINDRO_BACKUP_RECIPIENTS": pub}).stdout)["name"] for _ in range(4)]
    dest = home / ".local" / "share" / "jarvis" / "backups"
    kept = sorted(p for p in os.listdir(dest) if bk.NAME_RE.match(p))
    assert kept == sorted(names[-2:])
    assert (dest / "LATEST").read_text().strip() == names[-1]
    assert [b["name"] for b in json.loads((dest / "index.json").read_text())["backups"]] == names[:-3:-1]


def test_refuses_without_recipient(home):
    seed_state(home)
    r = run("run", check=False)
    assert r.returncode == 2 and "init-key" in r.stderr


def test_fail_closed_when_a_secret_hides_in_a_normal_file(home, age_identity):
    _ident, pub = age_identity
    seed_state(home)
    (home / ".local" / "share" / "jarvis" / "notes.txt").write_text(f"oops {CONTROL_TOKEN}")
    r = run("run", env_extra={"CINDRO_BACKUP_RECIPIENTS": pub}, check=False)
    assert r.returncode == 5 and "notes.txt" in r.stderr
    # the ADMIN token value is scanned for too (it lives in the excluded admin/ dir)
    (home / ".local" / "share" / "jarvis" / "notes.txt").write_text(f"admin {SEEDED['admin_token']}")
    r = run("run", env_extra={"CINDRO_BACKUP_RECIPIENTS": pub}, check=False)
    assert r.returncode == 5 and "notes.txt" in r.stderr
    dest = home / ".local" / "share" / "jarvis" / "backups"
    assert not [p for p in os.listdir(dest) if p != "index.json"], "nothing published, no staging left"


def test_restore_into_empty_dir(backed_up, tmp_path):
    _home, ident, _pub, res = backed_up
    out = tmp_path / "restored"
    run("restore", res["name"], "--identity", ident, "--to", str(out))
    assert (out / "data" / "skills" / "standup" / "SKILL.md").exists()
    assert not (out / "config" / "secrets.json").exists()
    r = run("restore", res["name"], "--identity", ident, "--to", str(out), check=False)
    assert r.returncode == 2 and "not empty" in r.stderr


def test_pull_shell_contract(backed_up):
    _home, _ident, _pub, res = backed_up
    name = res["name"]

    def pull(cmd):
        return run("pull-shell", env_extra={"SSH_ORIGINAL_COMMAND": cmd}, check=False)

    idx = json.loads(pull("index").stdout)
    assert idx["latest"] == name and idx["backups"][0]["archive_sha256"] == res["archive_sha256"]
    assert pull("latest").stdout.strip() == name
    p = subprocess.run(["python3", "-I", BACKUP, "pull-shell"], capture_output=True,
                       env={**os.environ, "SSH_ORIGINAL_COMMAND": f"get {name} archive.tar.gz.age"})
    assert p.returncode == 0 and p.stdout == open(os.path.join(res["path"], "archive.tar.gz.age"), "rb").read()
    assert json.loads(pull(f"get {name} manifest.json").stdout)["name"] == name
    for bad in ("rm -rf /", f"get ../{name} manifest.json", f"get {name} ../../config/secrets.json",
                "get cindro-x manifest.json", "cat /etc/passwd", ""):
        r = pull(bad)
        assert r.returncode == 2 and "refused" in r.stderr, bad


def test_authorized_key_line(home):
    r = run("authorized-key", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample phone")
    assert r.stdout.startswith('command="') and "pull-shell\",restrict ssh-ed25519 " in r.stdout
    assert run("authorized-key", "not a key", check=False).returncode == 2


def test_backup_of_a_real_jarvisd_db(jarvisd, age_identity):
    """jarvis.db written by a real jarvisd (WAL, live connection) snapshots, verifies and
    leaks neither the control token jarvisd generated nor an MCP bearer it stored."""
    wd = load_script("cindro-watchdog")
    jarvisd.start()
    engine = (jarvisd.home / ".config" / "jarvis" / "control_token").read_text().strip()
    token = (jarvisd.home / ".config" / "jarvis" / "admin" / "admin_token").read_text().strip()
    url = f"ws://127.0.0.1:{jarvisd.port}/control/ws?token={token}"
    bearer = "SEEDED-real-bearer-" + secrets.token_hex(8)
    r = wd.ws_rpc(url, "mcp.add", {"name": "Example", "transport": "http",
                                   "endpoint": "http://127.0.0.1:1/mcp", "token": bearer}, timeout=15)
    assert r.get("ok"), r
    assert wd.ws_rpc(url, "memory.add", {"text": "The lab VM is called rack-7"}, timeout=15).get("ok")
    ident, pub = age_identity
    res = json.loads(run("run", "--json", env_extra={"CINDRO_BACKUP_RECIPIENTS": pub,
                                                      "HOME": str(jarvisd.home)}).stdout)
    v = json.loads(run("verify", "--json", "--identity", ident,
                       env_extra={"HOME": str(jarvisd.home)}).stdout)
    assert v["ok"], v
    members, plain = decrypt_members(os.path.join(res["path"], "archive.tar.gz.age"), ident)
    assert token.encode() not in plain and engine.encode() not in plain and bearer.encode() not in plain
    assert b"rack-7" in members["data/jarvis.db"]
    m = json.load(open(os.path.join(res["path"], "manifest.json")))
    assert m["db"]["schema_versions"]["audit"] == 3 and m["audit"]["ok"]
