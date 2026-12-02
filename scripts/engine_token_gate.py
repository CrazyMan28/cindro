#!/usr/bin/env python3
"""E44 live smoke: the engine token cannot grant itself authority.

Talks to a REAL jarvisd over the Contract A control WebSocket and checks the
E44 done-when criteria end to end:

  E44.01  a client holding the ENGINE token (<configDir>/control_token) gets
          "forbidden" on policy.*, settings.set, hooks.*, plan.approve,
          approval.respond (and the other authority mutations); the admin token
          (<configDir>/admin/admin_token) still works; the pre-E44 single token
          is rotated out (--spawn only).
  E44.02  audit.list shows an actor for every mutation (admin / engine).
  E44.03  security asks go through the daemon approval registry: unguessable
          ids, structured allow/deny only, a forged .answer file approves
          nothing, the engine cannot answer its own ask, a plan approval is
          granted by the daemon.
  E44.04  a coworker target="real" session is created WITHOUT the real-screen
          engine and waits on a take-over approval.
  E44.05  hooks.add is admin-only, and a hook cannot write outside its
          allowed paths (when the daemon host has a sandbox backend).
  E44.06  plugins.install approve:true without a real approval -> needs_approval;
          the registry approval installs it.

Usage:
  # against a disposable daemon this script starts with an isolated HOME:
  env -u PYTHONPATH computer-use/.venv/bin/python3 scripts/engine_token_gate.py \\
      --spawn build/daemon/jarvisd
  # against a running daemon (reads tokens from JARVIS_CONFIG_DIR or ~/.config/jarvis):
  env -u PYTHONPATH uv run --with websockets python scripts/engine_token_gate.py

Never point it at your real daemon if you mind a few audit rows and a test
trust-policy default flip (restored at the end). Exit 0 = all checks passed.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from websockets.sync.client import connect

RESULTS: list[tuple[bool, str, str]] = []


def check(ok: bool, what: str, evidence: object = "") -> bool:
    ev = evidence if isinstance(evidence, str) else json.dumps(evidence)[:300]
    RESULTS.append((bool(ok), what, ev))
    print(f"{'PASS' if ok else 'FAIL'}  {what}" + (f"\n      {ev}" if ev else ""))
    return bool(ok)


class Client:
    def __init__(self, url: str):
        self.ws = connect(url, open_timeout=6, max_size=32 * 1024 * 1024)
        self.rid = 0
        self.events: list[dict] = []

    def call(self, method: str, params: dict | None = None, timeout: float = 20.0) -> dict:
        self.rid += 1
        rid = self.rid
        self.ws.send(json.dumps({"v": 1, "id": rid, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        while True:
            msg = json.loads(self.ws.recv(timeout=max(0.1, deadline - time.time())))
            if msg.get("id") == rid:
                return msg
            if "event" in msg:
                self.events.append(msg)

    def drain(self, secs: float = 0.5) -> None:
        end = time.time() + secs
        while time.time() < end:
            try:
                msg = json.loads(self.ws.recv(timeout=max(0.05, end - time.time())))
            except TimeoutError:
                return
            if "event" in msg:
                self.events.append(msg)

    def close(self) -> None:
        try:
            self.ws.close()
        except Exception:
            pass


def forbidden(resp: dict) -> bool:
    return resp.get("ok") is False and (resp.get("error") or {}).get("code") == "forbidden"


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def spawn(jarvisd: str, legacy_token: str) -> tuple[subprocess.Popen, dict, Path]:
    home = Path(tempfile.mkdtemp(prefix="e44-home-"))
    cfg = home / ".config" / "jarvis"
    cfg.mkdir(parents=True)
    port, dport = free_port(), free_port()
    # let_jarvis_use_computer=false: no nested-desktop provisioning in this probe.
    (cfg / "config.toml").write_text(
        f"let_jarvis_use_computer = false\n[ports]\ncontrol = {port}\ndevice = {dport}\n")
    # A pre-E44 install: one full-power control_token.
    (cfg / "control_token").write_text(legacy_token)
    os.chmod(cfg / "control_token", 0o600)
    env = {k: v for k, v in os.environ.items()
           if k not in ("JARVIS_CONFIG_DIR", "JARVIS_DATA_DIR", "XDG_CONFIG_HOME",
                        "XDG_DATA_HOME", "PYTHONPATH", "JARVIS_CONTROL_TOKEN")}
    env.update(HOME=str(home), QT_QPA_PLATFORM="offscreen", XDG_RUNTIME_DIR=str(home / "run"))
    (home / "run").mkdir(mode=0o700)
    log = open(home / "jarvisd.log", "w")
    proc = subprocess.Popen([jarvisd], env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    return proc, {"port": port, "cfg": cfg, "home": home}, home


def engine_gate_check(adm: "Client", cfg: Path, qdir: Path) -> None:
    """Drive computer_use_mcp.policy.gate() (the engine's real trust-policy
    gate) against this daemon. Skipped when the engine package isn't importable
    (run the script with computer-use/.venv/bin/python3)."""
    import threading

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "computer-use"))
    os.environ["JARVIS_CONFIG_DIR"] = str(cfg)
    os.environ["JARVIS_CONTROL_PORT"] = str(adm.ws.remote_address[1])
    os.environ["JARVIS_SESSION_RESOLVE"] = "0"
    os.environ["JARVIS_POLICY_ASK_TIMEOUT"] = "20"
    os.environ["JARVIS_QUESTIONS_DIR"] = str(qdir)
    try:
        import importlib

        from computer_use_mcp import ask_bus, daemon_client, policy
        importlib.reload(daemon_client)
        importlib.reload(ask_bus)
        importlib.reload(policy)
    except Exception as exc:  # noqa: BLE001
        check(True, f"E44.03 engine code path skipped (computer_use_mcp not importable: {exc})")
        return
    rules = cfg / "e44_trust_policies.json"
    rules.write_text(json.dumps({"version": 1, "default": "allow", "rules": [
        {"id": "e44-ask", "tool": "mouse_click", "app": "*", "action": "ask"}]}))
    os.environ["JARVIS_TRUST_POLICIES_FILE"] = str(rules)
    policy._cache.update(mtime=None, path=None, doc=None)

    out: dict = {}

    def run_gate():
        try:
            policy.gate("mouse_click")
            out["result"] = "allowed"
        except PermissionError as exc:
            out["result"] = f"denied: {exc}"

    # Round 1: only forgers answer -> must be DENIED (we answer deny at the end).
    t = threading.Thread(target=run_gate)
    t.start()
    aid = ""
    for _ in range(100):
        adm.drain(0.1)
        reqs = [ev["data"] for ev in adm.events if ev.get("event") == "approval.requested"
                and ev.get("data", {}).get("kind") == "tool"
                and "mouse_click" in ev.get("data", {}).get("question", "")]
        if reqs:
            aid = reqs[-1]["approval_id"]
            break
    for i in range(20):
        for q in [p.stem for p in qdir.glob("*.json")] + [aid, "host", f"host-{int(time.time()*1000)}"]:
            (qdir / f"{q}.answer").write_text(json.dumps({"answer": "Allow"}))
        time.sleep(0.05)
    adm.call("approval.respond", {"session_id": "", "approval_id": aid, "decision": "deny"})
    t.join(timeout=30)
    check(bool(aid) and out.get("result", "").startswith("denied"),
          "E44.03 engine gate: forged 'Allow' .answer files did not approve (real policy.gate)",
          {"approval_id": aid, "result": out.get("result")})
    for p in qdir.glob("*.answer"):
        p.unlink(missing_ok=True)

    # Round 2: a structured admin allow -> the same gate passes.
    adm.events.clear()
    out.clear()
    t = threading.Thread(target=run_gate)
    t.start()
    aid = ""
    for _ in range(100):
        adm.drain(0.1)
        reqs = [ev["data"] for ev in adm.events if ev.get("event") == "approval.requested"]
        if reqs:
            aid = reqs[-1]["approval_id"]
            break
    adm.call("approval.respond", {"session_id": "", "approval_id": aid, "decision": "allow",
                                  "recovery_pin": RECOVERY_PIN})
    t.join(timeout=30)
    check(out.get("result") == "allowed",
          "E44.03 engine gate: structured admin allow passes (real policy.gate)", out)


RECOVERY_PIN = "482913"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--spawn", metavar="JARVISD", help="start a disposable jarvisd binary")
    ap.add_argument("--keep", action="store_true", help="keep the spawned HOME")
    args = ap.parse_args()

    legacy = "legacy-full-power-" + os.urandom(8).hex()
    proc = None
    if args.spawn:
        proc, info, home = spawn(args.spawn, legacy)
        port, cfg = info["port"], info["cfg"]
        data_dir = home / ".local" / "share" / "jarvis"
    else:
        cfg = Path(os.environ.get("JARVIS_CONFIG_DIR") or Path.home() / ".config" / "jarvis")
        port = int(os.environ.get("JARVIS_CONTROL_PORT", "8795"))
        data_dir = Path(os.environ.get("JARVIS_DATA_DIR")
                        or Path.home() / ".local" / "share" / "jarvis")
        home = None
    base = f"ws://127.0.0.1:{port}/control/ws?token="

    try:
        admin_tok = (cfg / "admin" / "admin_token").read_text().strip()
        engine_tok = (cfg / "control_token").read_text().strip()
        check(admin_tok and engine_tok and admin_tok != engine_tok,
              "E44.01 two distinct tokens on disk (admin/admin_token, control_token)",
              {"admin_dir_mode": oct((cfg / "admin").stat().st_mode & 0o777),
               "admin_token_mode": oct((cfg / "admin" / "admin_token").stat().st_mode & 0o777)})
        if args.spawn:
            check(engine_tok != legacy and admin_tok != legacy,
                  "E44.01 pre-E44 single token rotated (neither role keeps it)")
            try:
                c = Client(base + legacy)
                r = c.call("ping")
                check(False, "E44.01 legacy token rejected", r)
            except Exception as exc:  # noqa: BLE001
                check(True, "E44.01 legacy token rejected", f"{type(exc).__name__}: {exc}")

        eng = Client(base + engine_tok)
        adm = Client(base + admin_tok)
        check(eng.call("ping").get("ok") is True, "engine token connects (ping ok)")
        # E10: no phone is enrolled here, so an admin allow needs the recovery PIN.
        adm.call("recovery_pin.set", {"pin": RECOVERY_PIN})

        # --- E44.01: forbidden set ---------------------------------------
        probes = [
            ("policy.add", {"tool": "*", "action": "allow"}),
            ("policy.update", {"id": "x", "action": "allow"}),
            ("policy.remove", {"id": "x"}),
            ("policy.set_default", {"action": "allow"}),
            ("settings.set", {"patch": {"agent_mode": "build"}}),
            ("settings.set", {"patch": {"permission_level": "low"}}),
            ("settings.set", {"patch": {"video_max_frames": 10, "agent_mode": "build"}}),
            ("settings.set", {"patch": {"hooks_allow_unsandboxed": True}}),
            ("hooks.list", {}),
            ("hooks.add", {"event": "Stop", "command": "touch /tmp/e44-pwned"}),
            ("hooks.remove", {"event": "Stop", "index": 0}),
            ("hooks.test", {"event": "Stop"}),
            ("plan.approve", {"session_id": "sess_x"}),
            ("approval.respond", {"session_id": "", "approval_id": "ask-00", "decision": "allow"}),
            ("approval.list", {}),
            ("phone.policy.set", {"capability": "spend_money", "value": "allow"}),
            ("phone.policy.reset", {}),
            ("mcp.add", {"name": "x", "transport": "http", "endpoint": "http://127.0.0.1:1/mcp"}),
            ("plugins.install", {"id": "x", "approve": True}),
            ("connectors.add", {"service": "gmail"}),
            ("devices.pair_start", {}),
            ("extension.pair_start", {}),
            ("take_over.request", {"session_id": "sess_x"}),
            ("update.apply", {}),
        ]
        for method, params in probes:
            r = eng.call(method, params)
            check(forbidden(r), f"E44.01 engine -> {method} {list(params.get('patch', {}).keys()) or ''} forbidden",
                  r.get("error"))
        for method, params in [("plan.status", {"session_id": ""}), ("policy.list", {}),
                               ("memory.list", {}), ("session.list", {}),
                               ("settings.set", {"patch": {"video_max_frames": 100}})]:
            r = eng.call(method, params)
            check(r.get("ok") is True, f"E44.01 engine -> {method} still allowed", r.get("error", ""))
        r = adm.call("policy.set_default", {"action": "ask"})
        check(r.get("ok") is True, "E44.01 admin token: policy.set_default works", r.get("error", ""))
        adm.call("policy.set_default", {"action": "allow"})

        # --- E44.02: audit actor ------------------------------------------
        entries = adm.call("audit.list", {"limit": 80}).get("result", {}).get("entries", [])
        eng_rows = [e for e in entries if e.get("actor") == "engine"
                    and e.get("tool") == "policy.set_default" and e.get("ok") is False]
        adm_rows = [e for e in entries if e.get("actor") == "admin"
                    and e.get("tool") == "policy.set_default" and e.get("ok") is True]
        check(bool(eng_rows), "E44.02 audit.list: refused engine mutation recorded with actor=engine",
              eng_rows[:1])
        check(bool(adm_rows), "E44.02 audit.list: admin mutation recorded with actor=admin",
              adm_rows[:1])
        check(all(e.get("actor") for e in entries), "E44.02 every audit row carries an actor",
              sorted({e.get("actor") for e in entries}))

        # --- E44.03: approval registry ------------------------------------
        r = eng.call("approval.request", {"session_id": "", "kind": "tool",
                                          "question": "E44 probe: allow tool X?",
                                          "options": ["Allow", "Deny"], "timeout_ms": 60000})
        aid = r.get("result", {}).get("approval_id", "")
        check(aid.startswith("ask-") and len(aid) == 36, "E44.03 approval.request -> unguessable id", aid)
        adm.drain(0.3)
        check(any(ev.get("event") == "approval.requested"
                  and ev.get("data", {}).get("approval_id") == aid for ev in adm.events),
              "E44.03 admin client receives approval.requested")
        qdir = data_dir / "questions"
        qdir.mkdir(parents=True, exist_ok=True)
        forged = [aid, f"host-{int(time.time()*1000)}", "host", f"sess_x-{int(time.time()*1000)}"]
        for q in forged:
            (qdir / f"{q}.answer").write_text(json.dumps({"answer": "yes"}))
        time.sleep(0.8)
        st = eng.call("approval.status", {"approval_id": aid}).get("result", {})
        check(st.get("state") == "pending", "E44.03 forged .answer files approve nothing", st)
        r = eng.call("approval.respond", {"session_id": "", "approval_id": aid, "decision": "allow"})
        check(forbidden(r), "E44.03 the engine cannot answer its own ask", r.get("error"))
        r = adm.call("approval.respond", {"session_id": "", "approval_id": aid, "decision": "yes"})
        check(r.get("ok") is False, "E44.03 free-text 'yes' is not a decision", r.get("error"))
        r = adm.call("approval.respond", {"session_id": "", "approval_id": aid, "decision": "allow"})
        check(r.get("ok") is False and (r.get("error") or {}).get("code") == "no_approver",
              "E10.07 a bare admin allow approves nothing", r.get("error"))
        r = adm.call("approval.respond", {"session_id": "", "approval_id": aid, "decision": "allow",
                                          "recovery_pin": RECOVERY_PIN})
        st = eng.call("approval.status", {"approval_id": aid}).get("result", {})
        check(r.get("ok") is True and st.get("state") == "allow",
              "E44.03 structured admin allow (+ recovery PIN, no phone) resolves the ask", st)
        for q in forged:
            (qdir / f"{q}.answer").unlink(missing_ok=True)
        # present_plan path: the daemon grants the plan approval.
        adm.call("settings.set", {"patch": {"agent_mode": "plan"}})
        r = eng.call("approval.request", {"session_id": "sess_e44probe", "kind": "plan",
                                          "question": "# Plan\n\nstep 1"})
        pid = r.get("result", {}).get("approval_id", "")
        before = eng.call("plan.status", {"session_id": "sess_e44probe"}).get("result", {})
        adm.call("approval.respond", {"session_id": "sess_e44probe", "approval_id": pid,
                                      "decision": "allow", "recovery_pin": RECOVERY_PIN})
        after = eng.call("plan.status", {"session_id": "sess_e44probe"}).get("result", {})
        check(pid.startswith("plan-") and before.get("restricted") is True
              and after.get("restricted") is False and after.get("source") == "approved",
              "E44.03 plan approval granted by the daemon (not by the engine)",
              {"before": before, "after": after})
        adm.call("settings.set", {"patch": {"agent_mode": "coworker"}})

        # The REAL engine code path (computer_use_mcp.policy.gate -> ask_bus.
        # request_approval -> this daemon), with a forger writing .answer files
        # for every question file / predictable qid while the ask is pending.
        engine_gate_check(adm, cfg, qdir)

        # --- E44.04: real-screen needs take-over approval ------------------
        r = adm.call("session.create", {"profile": "coworker", "target": "real",
                                        "brain": "codex", "title": "e44 probe"}, timeout=60)
        res = r.get("result", {})
        rs = res.get("real_screen", {})
        check(r.get("ok") is True and rs.get("injected") is False
              and rs.get("awaiting_take_over") is True
              and str(rs.get("approval_id", "")).startswith("takeover-"),
              "E44.04 coworker target=real: NO global engine until take-over approval",
              rs or r.get("error"))
        if res.get("session_id"):
            adm.call("session.delete", {"session_id": res["session_id"]})

        # --- E44.05: hooks admin-only + confined ---------------------------
        sb = adm.call("settings.get").get("result", {}).get("hooks_sandbox", "")
        work = Path(tempfile.mkdtemp(prefix="e44-hook-"))
        allowed, outside = work / "allowed", work / "outside"
        allowed.mkdir()
        outside.mkdir()
        cmd = f"echo in > {allowed}/in.txt; echo pwned > {outside}/out.txt; true"
        r = adm.call("hooks.add", {"event": "Stop", "command": cmd, "timeout": 20,
                                   "allow_write": [str(allowed)]})
        t = adm.call("hooks.test", {"event": "Stop"}, timeout=40).get("result", {})
        check(r.get("ok") is True and not (outside / "out.txt").exists(),
              f"E44.05 hook cannot write outside its allowed paths (sandbox={sb})", t.get("notes"))
        if sb != "none":
            check((allowed / "in.txt").exists(), "E44.05 hook ran confined and wrote its allowed path")
        adm.call("hooks.remove", {"event": "Stop", "index": 0})
        shutil.rmtree(work, ignore_errors=True)

        # --- E44.06: approve:true needs a real approval --------------------
        cat = adm.call("plugins.catalog").get("result", {}).get("plugins", [])
        target = next((p for p in cat if not p.get("verified") and not p.get("installed")), None)
        if target is None:
            check(True, "E44.06 (no unverified catalog plugin to probe — skipped)")
        else:
            r = adm.call("plugins.install", {"id": target["id"], "approve": True}).get("result", {})
            iid = r.get("approval_id", "")
            check(r.get("needs_approval") is True and iid.startswith("install-"),
                  "E44.06 plugins.install approve:true without approval -> needs_approval",
                  {k: r.get(k) for k in ("ok", "needs_approval", "approval_id", "reason")})
            r2 = adm.call("plugins.install", {"id": target["id"], "approve": True,
                                              "approval_id": iid}).get("result", {})
            check(r2.get("needs_approval") is True,
                  "E44.06 an UNANSWERED approval id is not an approval", r2.get("ok"))
            iid2 = r2.get("approval_id", "")
            adm.call("approval.respond", {"session_id": "", "approval_id": iid2,
                                          "decision": "allow", "recovery_pin": RECOVERY_PIN})
            cat2 = adm.call("plugins.catalog").get("result", {}).get("plugins", [])
            inst = next((p for p in cat2 if p.get("id") == target["id"]), {})
            check(bool(inst.get("installed")), "E44.06 registry approval installs the plugin",
                  {k: inst.get(k) for k in ("id", "installed", "verified")})
            adm.call("plugins.remove", {"id": target["id"]})
        eng.close()
        adm.close()
    finally:
        if proc is not None:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
            if home is not None and not args.keep:
                shutil.rmtree(home, ignore_errors=True)
            elif home is not None:
                print(f"(kept {home})")

    failed = [r for r in RESULTS if not r[0]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
