#!/usr/bin/env python3
"""E21.09 live smoke: a bot's folder on the laptop syncs both ways with its
server workspace, against a REAL jarvisd and the REAL desktop app:

  1. workspace.* is people-only, paths can't escape the workspace, and a stale
     base hash is a conflict (never a silent overwrite)
  2. a new bot: a file made on the server and a file made on the laptop both
     appear on the other side after one sync (cindro-sidebar --sync-once)
  3. edits and deletes travel the way they happened
  4. edited on both sides: both kept ("name (laptop).ext" on both sides)
  5. workspace.folder.set records which folder on which machine/OS

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python \\
        scripts/folder_sync_smoke.py --jarvisd build/daemon/jarvisd [--sidebar build/desktop/cindro-sidebar]
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main  # noqa: E402

ap = argparse.ArgumentParser(add_help=False)
ap.add_argument("--sidebar", default=None)
extra, rest = ap.parse_known_args()
sys.argv = [sys.argv[0]] + rest


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


def b64(s: str) -> str:
    return base64.b64encode(s.encode()).decode()


def sha(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    r = await adm.call("bots.hire", {"bot": {"name": "Atlas", "personality": "Keeps the notes"}})
    bot = r.get("id") or (r.get("bot") or {}).get("id")
    ok(bool(bot), "a new bot is hired", r)

    r = await eng.call("workspace.manifest", {"bot": bot})
    ok(err(r) == "forbidden", "the engine can't use workspace.*", r)
    for bad in ("../escape.txt", "/etc/passwd", "a/../../x", ".cindro-sync.json"):
        r = await adm.call("workspace.write", {"bot": bot, "path": bad, "data_b64": b64("x")})
        ok(err(r) == "bad_path", f"refused path {bad!r}", r)
    r = await adm.call("workspace.write", {"bot": bot, "path": "plan.md", "data_b64": b64("# Plan v1\n"), "base_sha": ""})
    ok(r.get("sha256") == sha("# Plan v1\n"), "server file written", r)
    r = await adm.call("workspace.write", {"bot": bot, "path": "plan.md", "data_b64": b64("other"), "base_sha": ""})
    ok(err(r) == "conflict", "a stale base hash is a conflict", r)

    sidebar = extra.sidebar or os.path.join(os.path.dirname(d.binary), "..", "desktop", "cindro-sidebar")
    if not os.path.exists(sidebar):
        ok(False, "desktop app binary found", sidebar)
        return
    await adm.call("settings.set", {"patch": {"auth_lock_enabled": False, "setup_complete": True}})
    with open(os.path.join(d.cfg, "config.toml"), "a") as fh:
        fh.write(f"\n[ports]\ncontrol = {d.cport}\n")
    env = {k: v for k, v in d.env().items() if "proxy" not in k.lower()}
    env["QT_QPA_PLATFORM"] = "offscreen"
    env["QT_FORCE_STDERR_LOGGING"] = "1"
    local = tempfile.mkdtemp(prefix="atlas-laptop-")

    def run_sync(label):
        p = subprocess.run([sidebar, "--sync-once", f"{bot}={local}"], env=env, capture_output=True, text=True, timeout=90)
        line = [l for l in (p.stdout + p.stderr).splitlines() if "folder-sync:" in l]
        ok(p.returncode == 0 and line and " ok " in line[-1], label, line or (p.stdout + p.stderr)[-500:])

    async def server_files():
        m = await adm.call("workspace.manifest", {"bot": bot})
        return {f["path"]: f["sha256"] for f in m.get("files", [])}

    def rd(p):
        with open(os.path.join(local, p)) as fh:
            return fh.read()

    os.makedirs(os.path.join(local, "notes"))
    with open(os.path.join(local, "notes", "today.txt"), "w") as fh:
        fh.write("laptop note\n")
    run_sync("first sync of the new bot's folder")
    ok(os.path.exists(os.path.join(local, "plan.md")) and rd("plan.md") == "# Plan v1\n", "the server's file appears on the laptop")
    sv = await server_files()
    ok(sv.get("notes/today.txt") == sha("laptop note\n"), "the laptop's file appears on the server", sv)

    # edits + deletes travel the way they happened
    await adm.call("workspace.write", {"bot": bot, "path": "plan.md", "data_b64": b64("# Plan v2\n"), "base_sha": sha("# Plan v1\n")})
    os.remove(os.path.join(local, "notes", "today.txt"))
    run_sync("second sync")
    ok(rd("plan.md") == "# Plan v2\n", "a server edit comes down")
    sv = await server_files()
    ok("notes/today.txt" not in sv, "a laptop delete goes up", sv)

    # both sides edited: keep both
    await adm.call("workspace.write", {"bot": bot, "path": "plan.md", "data_b64": b64("# Plan v3 (server)\n"), "base_sha": sha("# Plan v2\n")})
    with open(os.path.join(local, "plan.md"), "w") as fh:
        fh.write("# Plan v3 (laptop)\n")
    run_sync("third sync (conflict)")
    sv = await server_files()
    ok(rd("plan.md") == "# Plan v3 (server)\n" and rd("plan (laptop).md") == "# Plan v3 (laptop)\n",
       "both kept on the laptop", os.listdir(local))
    ok(sv.get("plan (laptop).md") == sha("# Plan v3 (laptop)\n") and sv.get("plan.md") == sha("# Plan v3 (server)\n"),
       "both kept on the server", sv)
    run_sync("a sync with nothing new")
    ok(await server_files() == sv, "nothing changes when nothing changed")

    # review fixes: a second conflict keeps BOTH earlier copies; hidden files are
    # never offered or deleted; no write escapes through a planted symlink
    await adm.call("workspace.write", {"bot": bot, "path": "plan.md", "data_b64": b64("# v4 server\n"), "base_sha": sha("# Plan v3 (server)\n")})
    with open(os.path.join(local, "plan.md"), "w") as fh:
        fh.write("# v4 laptop\n")
    run_sync("a second conflict on the same file")
    sv = await server_files()
    ok(sv.get("plan (laptop).md") == sha("# Plan v3 (laptop)\n") and sv.get("plan (laptop 2).md") == sha("# v4 laptop\n"),
       "the earlier conflict copy is never overwritten", sv)
    root = (await adm.call("workspace.manifest", {"bot": bot})).get("root")
    os.makedirs(os.path.join(root, "src"), exist_ok=True)
    for hp in (".gitignore", "src/.env"):
        with open(os.path.join(root, hp), "w") as fh:
            fh.write("secret\n")
    run_sync("sync with hidden files on the server")
    run_sync("and again")
    ok(os.path.exists(os.path.join(root, ".gitignore")) and os.path.exists(os.path.join(root, "src", ".env")),
       "hidden server files are never deleted by the laptop", os.listdir(root))
    ok(".gitignore" not in await server_files(), "hidden files aren't offered for sync")
    outside = tempfile.mkdtemp(prefix="outside-")
    os.symlink(outside, os.path.join(root, "link"))
    r = await adm.call("workspace.write", {"bot": bot, "path": "link/new/pwn.txt", "data_b64": b64("x")})
    ok(err(r) == "bad_path" and not os.path.exists(os.path.join(outside, "new")), "no write escapes through a symlink", r)

    r = await adm.call("workspace.folder.set", {"bot": bot, "host": "victus", "os": "fedora", "path": local})
    r2 = await adm.call("workspace.folder.set", {"bot": bot, "host": "victus", "os": "windows", "path": "C:/Users/sam/Cindro/Atlas"})
    g = await adm.call("workspace.folder.get", {"bot": bot})
    ok((g.get("folders") or {}).get(bot) == {"victus:fedora": local, "victus:windows": "C:/Users/sam/Cindro/Atlas"},
       "one folder per machine and OS (dual boot)", g)


if __name__ == "__main__":
    run_main(smoke, "cindro-fsync-", __doc__)
