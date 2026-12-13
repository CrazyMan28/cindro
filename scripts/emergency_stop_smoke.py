#!/usr/bin/env python3
"""Live smoke for E07.05 emergency.stop (and the E07.02 sd_notify pings) against a REAL jarvisd.

Starts its own jarvisd with an isolated HOME (never touches your real ~/.config/jarvis or
jarvis.db), with every model provider DOWN:

  * no API keys, HTTPS_PROXY/HTTP_PROXY pointed at a dead port, so nothing can reach a provider;
  * `codex` on PATH is a stand-in that, for `codex app-server` (or `codex exec`), records its
    pid and accepts a turn that never finishes on its own (a hung provider, from the daemon's
    view): it never completes the turn or answers turn/interrupt.

Then:
   1. jarvisd sends READY=1 and WATCHDOG=1 to our NOTIFY_SOCKET (E07.02, Type=notify path)
   2. start a chat turn (session.send) and a work-queue item (queue.add -> dispatcher worker)
      and wait until both stand-in provider processes are alive
   3. pair + authenticate a device over the device channel (Contract C, ed25519) and call
      emergency.stop THERE
   4. prove: both processes are dead, the queue item is marked stopped, session.send is refused
      (emergency_stop), a new queue item stays pending, schedules are paused, the stop is in
      the audit log with the device id, and the audit chain verifies
   5. restart jarvisd: it comes back STILL stopped (latch persisted)
   6. emergency.resume over the control channel: the held queue item now runs

Run (needs a built jarvisd, e.g. /root/build-e07/jarvisd or build/daemon/jarvisd):

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/emergency_stop_smoke.py \\
        [--jarvisd PATH] [--keep]

Exit 0 = PASS, 1 = a check failed, 2 = setup problem.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

try:
    import websockets
    from nacl.signing import SigningKey
except ImportError:
    print("missing deps: env -u PYTHONPATH uv run --with 'websockets,pynacl' python "
          "scripts/emergency_stop_smoke.py", file=sys.stderr)
    sys.exit(2)

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAILS: list[str] = []


def ok(cond: bool, what: str, detail: object = "") -> None:
    tag = "PASS" if cond else "FAIL"
    print(f"{tag}  {what}" + (f"  [{detail}]" if detail not in ("", None) else ""), flush=True)
    if not cond:
        FAILS.append(what)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    try:  # a zombie is dead for our purposes
        with open(f"/proc/{pid}/stat") as fh:
            return fh.read().split()[2] != "Z"
    except OSError:
        return False


def read_pids(path: str) -> list[int]:
    try:
        with open(path) as fh:
            return [int(x) for x in fh.read().split()]
    except OSError:
        return []


FAKE_CODEX = r"""#!/usr/bin/env python3
# Stand-in for the codex CLI: a provider that never answers. jarvisd drives Codex
# as a long-lived `codex app-server` (CodexAppServerBrain); older paths used
# `codex exec`. Either way the process records its pid, then hangs: an exec just
# sleeps; an app-server finishes the handshake, accepts the turn and then goes
# silent (no turn/completed, and no reply to turn/interrupt), so only killing
# the process ends it.
import json, os, sys, time

args = sys.argv[1:]
if "exec" not in args and "app-server" not in args:
    sys.exit(0)
with open(os.environ["FAKE_CODEX_PIDS"], "a") as fh:
    fh.write(f"{os.getpid()}\n")
if "exec" in args:
    time.sleep(600)
    sys.exit(0)

def emit(**message):
    print(json.dumps(dict(jsonrpc="2.0", **message)), flush=True)

hung = False
for line in sys.stdin:
    request = json.loads(line)
    method, rid = request.get("method"), request.get("id")
    params = request.get("params") or {}
    if rid is None or hung:
        continue
    if method == "initialize":
        emit(id=rid, result={"userAgent": "estop-smoke-fixture"})
    elif method == "account/read":
        emit(id=rid, result={"account": {"type": "apiKey"}})
    elif method == "model/list":
        emit(id=rid, result={"data": [{"model": "gpt-5.5", "displayName": "gpt-5.5",
            "supportedReasoningEfforts": [{"reasoningEffort": "low"}]}]})
    elif method in ("thread/start", "thread/resume"):
        emit(id=rid, result={"thread": {"id": params.get("threadId") or "estop-thread"}})
    elif method == "turn/start":
        emit(id=rid, result={"turn": {"id": "turn-1", "status": "inProgress"}})
        emit(method="turn/started", params={"threadId": "estop-thread", "turn": {"id": "turn-1"}})
        hung = True
    else:
        emit(id=rid, result={})
time.sleep(600)
"""


class Daemon:
    def __init__(self, binary: str, home: str, cport: int, dport: int, notify: str, pids: str):
        self.binary, self.home, self.cport, self.dport = binary, home, cport, dport
        self.notify, self.pids = notify, pids
        self.proc: subprocess.Popen | None = None
        self.log = open(os.path.join(home, "jarvisd.log"), "ab")

    def env(self) -> dict:
        bindir = os.path.join(self.home, "bin")
        keep = {k: v for k, v in os.environ.items()
                if k in ("LANG", "LC_ALL", "TERM", "USER", "LOGNAME", "SHELL")}
        keep.update({
            "HOME": self.home,
            "PATH": bindir + ":/usr/local/bin:/usr/bin:/bin",
            "QT_QPA_PLATFORM": "offscreen",
            "FAKE_CODEX_PIDS": self.pids,
            # every provider down: no keys, and any HTTP(S) egress hits a closed port
            "HTTPS_PROXY": "http://127.0.0.1:9", "HTTP_PROXY": "http://127.0.0.1:9",
            "https_proxy": "http://127.0.0.1:9", "http_proxy": "http://127.0.0.1:9",
            "NO_PROXY": "127.0.0.1,localhost",
            # E07.02: be our own systemd
            "NOTIFY_SOCKET": self.notify, "WATCHDOG_USEC": "2000000",
        })
        return keep

    def start(self) -> None:
        self.proc = subprocess.Popen([self.binary], env=self.env(), stdout=self.log,
                                     stderr=subprocess.STDOUT, start_new_session=True)
        os.environ.pop("WATCHDOG_PID", None)

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.send_signal(signal.SIGTERM)
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(5)


class Rpc:
    """Minimal Contract A/C request client over one websocket; events are skipped."""

    def __init__(self, ws):
        self.ws, self.mid = ws, 0

    async def call(self, method: str, params: dict | None = None, timeout: float = 30.0) -> dict:
        self.mid += 1
        mid = self.mid
        await self.ws.send(json.dumps({"v": 1, "id": mid, "method": method, "params": params or {}}))
        deadline = time.monotonic() + timeout
        while True:
            raw = await asyncio.wait_for(self.ws.recv(), timeout=max(0.1, deadline - time.monotonic()))
            msg = json.loads(raw)
            if msg.get("id") == mid and "ok" in msg:
                if msg["ok"]:
                    return msg.get("result", {})
                return {"__error__": msg.get("error", {})}


async def wait_for(pred, timeout: float, step: float = 0.25):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        v = pred()
        if asyncio.iscoroutine(v):
            v = await v
        if v:
            return v
        await asyncio.sleep(step)
    return None


def recv_notify(sock: socket.socket, timeout: float) -> list[str]:
    sock.settimeout(timeout)
    out = []
    try:
        while True:
            out.append(sock.recv(4096).decode())
            sock.settimeout(0.05)
    except (socket.timeout, BlockingIOError):
        pass
    return out


async def device_session(dport: int, control: Rpc):
    """Pair + authenticate a fresh ed25519 device; return an authed Rpc over the device WS."""
    sk = SigningKey.generate()
    pub = base64.b64encode(bytes(sk.verify_key)).decode()
    pair = await control.call("devices.pair_start")
    url = f"ws://127.0.0.1:{dport}/device/ws"
    async with websockets.connect(url, max_size=None) as dev:
        await dev.send(json.dumps({"hello": True, "device_pubkey": pub, "name": "estop-smoke",
                                   "pair_code": pair["code"]}))
        ack = json.loads(await asyncio.wait_for(dev.recv(), 10))
    if not ack.get("paired"):
        raise RuntimeError(f"pairing failed: {ack}")
    dev = await websockets.connect(url, max_size=None)
    await dev.send(json.dumps({"hello": True, "device_pubkey": pub, "name": "estop-smoke"}))
    ch = json.loads(await asyncio.wait_for(dev.recv(), 10))
    sig = sk.sign(base64.b64decode(ch["challenge"])).signature
    await dev.send(json.dumps({"sig": base64.b64encode(sig).decode()}))
    authed = json.loads(await asyncio.wait_for(dev.recv(), 10))
    if not authed.get("authed"):
        raise RuntimeError(f"device not authed: {authed}")
    return dev, ack.get("device_id"), ack.get("capabilities", {})


async def run(args) -> int:
    binary = args.jarvisd
    if not binary:
        for cand in ("build/daemon/jarvisd", "build/jarvisd", "/root/build-e07/jarvisd"):
            p = cand if os.path.isabs(cand) else os.path.join(REPO, cand)
            if os.access(p, os.X_OK):
                binary = p
                break
    if not binary or not os.access(binary, os.X_OK):
        print("no jarvisd binary found; pass --jarvisd PATH", file=sys.stderr)
        return 2

    home = tempfile.mkdtemp(prefix="estop-smoke-")
    os.makedirs(os.path.join(home, "bin"))
    os.makedirs(os.path.join(home, ".config", "jarvis"))
    fake = os.path.join(home, "bin", "codex")
    with open(fake, "w") as fh:
        fh.write(FAKE_CODEX)
    os.chmod(fake, 0o755)
    cport, dport = free_port(), free_port()
    with open(os.path.join(home, ".config", "jarvis", "config.toml"), "w") as fh:
        # No nested agent desktop (no sway in a smoke box) and no update checks.
        fh.write(f'default_brain = "codex"\ncontrol_port = {cport}\ndevice_port = {dport}\n'
                 'let_jarvis_use_computer = false\nauto_update = false\n')
    notify_path = os.path.join(home, "notify.sock")
    nsock = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
    nsock.bind(notify_path)
    pids_file = os.path.join(home, "codex.pids")
    d = Daemon(binary, home, cport, dport, notify_path, pids_file)
    print(f"isolated HOME={home}  jarvisd={binary}  control=:{cport} device=:{dport}")
    print("providers: none configured, HTTP(S) egress -> 127.0.0.1:9 (closed); codex = never-answering stand-in\n")

    d.start()
    try:
        msgs = recv_notify(nsock, 30)
        ok(any(m.startswith("READY=1") for m in msgs), "E07.02 jarvisd sent READY=1 to NOTIFY_SOCKET",
           [m.replace("\n", " | ") for m in msgs[:2]])
        more = recv_notify(nsock, 2.5)
        ok(sum(m == "WATCHDOG=1" for m in msgs + more) >= 2,
           "E07.02 WATCHDOG=1 pings arrive from the event loop",
           f"{sum(m == 'WATCHDOG=1' for m in msgs + more)} pings in ~2.5s (WATCHDOG_USEC=2s)")

        # A wedged daemon (SIGSTOP stands in for a hung event loop) stops pinging -- exactly what
        # systemd's WatchdogSec acts on -- and the pings resume when it runs again.
        os.kill(d.proc.pid, signal.SIGSTOP)
        recv_notify(nsock, 0.2)  # drain anything already queued
        hung = recv_notify(nsock, 3.0)
        os.kill(d.proc.pid, signal.SIGCONT)
        resumed = recv_notify(nsock, 2.5)
        ok(not hung and "WATCHDOG=1" in resumed,
           "E07.02 a stopped event loop sends no WATCHDOG=1 (systemd would kill it); pings resume after",
           f"{len(hung)} pings while stopped, {resumed.count('WATCHDOG=1')} after SIGCONT")

        # E44.01: admin actions (pairing, emergency.resume) need the ADMIN token; the legacy
        # control_token path holds the restricted engine token (pre-E44 daemons: the only one).
        cfg = os.path.join(home, ".config", "jarvis")
        admin_path = os.path.join(cfg, "admin", "admin_token")
        token = open(admin_path if os.path.exists(admin_path)
                     else os.path.join(cfg, "control_token")).read().strip()
        engine_token = open(os.path.join(cfg, "control_token")).read().strip()
        cws = await websockets.connect(f"ws://127.0.0.1:{cport}/control/ws?token={token}", max_size=None)
        ctl = Rpc(cws)
        ok((await ctl.call("ping")).get("pong") is True, "control ping")
        ews = None
        eng = None
        if engine_token != token:  # E44 daemon: a second, engine-scoped connection
            ews = await websockets.connect(f"ws://127.0.0.1:{cport}/control/ws?token={engine_token}",
                                           max_size=None)
            eng = Rpc(ews)
            forb = await eng.call("emergency.stop", {"reason": "a model tries"})
            ok(forb.get("__error__", {}).get("code") == "forbidden",
               "E44: the ENGINE token cannot call emergency.stop (admin/device only)", forb.get("__error__"))
            ok("engaged" in await eng.call("emergency.status"), "E44: the engine token may read emergency.status")

        # --- 2) a hung chat turn + a work-queue worker ---------------------------------------
        s = await ctl.call("session.create", {"profile": "coder", "brain": "codex",
                                              "title": "estop-smoke"}, timeout=60)
        sid = s.get("session_id")
        ok(bool(sid), "session.create", s)
        sent = await ctl.call("session.send", {"session_id": sid, "text": "long running task"})
        ok(sent.get("accepted") is True, "session.send accepted", sent)
        q = await ctl.call("queue.add", {"title": "estop worker", "prompt": "grind forever",
                                          "profile": "coder", "brain": "codex"})
        qid = q.get("id")
        ok(bool(qid), "queue.add", q)
        pids = await wait_for(lambda: (lambda p: p if len([x for x in p if alive(x)]) >= 2 else None)(
            read_pids(pids_file)), 20)
        ok(bool(pids), "a chat turn and a queue worker are running (2 live stand-in provider processes)", pids)
        item = (await ctl.call("queue.get", {"id": qid})).get("item", {})
        ok(item.get("status") == "running", "queue item is running before the stop", item.get("status"))
        st = await ctl.call("emergency.status")
        ok(st.get("engaged") is False and st.get("busy_sessions", 0) >= 2,
           "emergency.status before: released, >=2 busy sessions", st.get("busy_sessions"))
        sch = await ctl.call("schedule.create", {"name": "estop-sched", "when": "every 1h",
                                                 "prompt": "should not fire"})
        ok(bool(sch.get("id")), "schedule.create", sch)
        ask_id = None
        if eng:  # E44.03: a security ask parked in the daemon approval registry
            # The engine bearer may not raise asks for a conversation (it carries
            # no conversation identity); the user's own client may.
            forged = await eng.call("approval.request", {"session_id": sid, "kind": "tool",
                                                         "question": "Allow rm -rf build/?"})
            ok(forged.get("__error__", {}).get("code") == "forbidden",
               "the engine token cannot park an approval for a conversation", forged.get("__error__"))
            ask = await ctl.call("approval.request", {"session_id": sid, "kind": "tool",
                                                      "question": "Allow rm -rf build/?"})
            ask_id = ask.get("approval_id")
            st0 = await ctl.call("approval.status", {"approval_id": ask_id})
            ok(st0.get("state") == "pending", "E44 approval.request is pending before the stop", st0)

        # --- 3) emergency.stop over the DEVICE channel ------------------------------------------
        dev_ws, device_id, caps = await device_session(dport, ctl)
        dev = Rpc(dev_ws)
        ok(caps.get("emergency.stop") == "action" and caps.get("emergency.resume") == "biometric",
           "device capabilities: emergency.stop=action, emergency.resume=biometric",
           {k: caps.get(k) for k in ("emergency.stop", "emergency.resume", "emergency.status")})
        t0 = time.monotonic()
        r = await dev.call("emergency.stop", {"reason": "smoke: stop everything"})
        dt = time.monotonic() - t0
        rep = r.get("report", {})
        ok(r.get("engaged") is True, "emergency.stop over the device channel engaged", f"{dt*1000:.0f} ms")
        ok(sid in rep.get("stopped_sessions", []), "report lists the chat session as stopped",
           rep.get("stopped_sessions"))
        ok(qid in rep.get("stopped_queue_items", []), "report lists the queue item as stopped",
           rep.get("stopped_queue_items"))
        ok(rep.get("schedules_paused") is True and rep.get("queue_paused") is True,
           "report: schedules and queue paused")
        dead = await wait_for(lambda: all(not alive(p) for p in pids), 10)
        ok(bool(dead), "every stand-in provider process is gone", {p: alive(p) for p in pids})

        # --- 4) nothing new runs --------------------------------------------------------------
        item = (await ctl.call("queue.get", {"id": qid})).get("item", {})
        ok(item.get("status") == "error" and "emergency" in item.get("result", ""),
           "stopped queue item is marked 'stopped by emergency stop'", (item.get("status"), item.get("result")))
        refused = await ctl.call("session.send", {"session_id": sid, "text": "are you there?"})
        ok(refused.get("__error__", {}).get("code") == "emergency_stop",
           "session.send refused with emergency_stop (control)", refused.get("__error__"))
        refused_dev = await dev.call("session.send", {"session_id": sid, "text": "phone says hi"})
        ok(refused_dev.get("__error__", {}).get("code") == "emergency_stop",
           "session.send refused with emergency_stop (device)", refused_dev.get("__error__"))
        q2 = await ctl.call("queue.add", {"title": "after stop", "prompt": "must wait",
                                           "profile": "coder", "brain": "codex"})
        await asyncio.sleep(7)  # > one 5 s dispatcher tick
        item2 = (await ctl.call("queue.get", {"id": q2.get("id")})).get("item", {})
        ok(item2.get("status") == "pending", "queue item added after the stop stays pending (dispatcher paused)",
           item2.get("status"))
        ok(len(read_pids(pids_file)) == len(pids), "no new provider process started while stopped",
           read_pids(pids_file))
        run_now = await ctl.call("schedule.run_now", {"id": sch.get("id")})
        ok(not run_now.get("session_id"), "schedule.run_now does not start a session while stopped", run_now)
        st = await ctl.call("emergency.status")
        ok(st.get("engaged") is True and st.get("schedules_paused") is True and st.get("busy_sessions") == 0,
           "emergency.status: engaged, schedules paused, 0 busy", {k: st.get(k) for k in
                                                                   ("engaged", "origin", "schedules_paused",
                                                                    "busy_sessions", "pending_queue_items")})
        ok(st.get("origin") == f"device:{device_id}", "origin records the device id", st.get("origin"))
        audit = (await ctl.call("audit.list", {"limit": 50})).get("entries", [])
        stop_rows = [a for a in audit if a.get("tool") == "emergency.stop"]
        ok(bool(stop_rows) and stop_rows[0].get("risk") == "high" and stop_rows[0].get("remote") is True
           and device_id in stop_rows[0].get("summary", ""),
           "audit has a high-risk remote emergency.stop row naming the device",
           stop_rows[0].get("summary") if stop_rows else audit[:3])
        v = await ctl.call("audit.verify")
        ok(v.get("ok") is True, "audit.verify: hash chain intact", v)
        if eng:
            st1 = await ctl.call("approval.status", {"approval_id": ask_id})
            ok(st1.get("state") == "deny" and st1.get("note") == "emergency stop",
               "the pending approval.request was DENIED by the stop (asker sees it at once)", st1)
            again = await ctl.call("approval.request", {"session_id": sid, "question": "and now?"})
            ok(again.get("__error__", {}).get("code") == "emergency_stop",
               "no new approval.request while stopped", again.get("__error__"))
            ok(all(a.get("actor") for a in (await ctl.call("audit.list", {"limit": 50})).get("entries", [])),
               "every audit row carries an actor (E44.02, covered by the chain hash)")
            await ews.close()
            # E44.05 hooks still run (and stay confined) while the stop is engaged: the stop
            # pauses automation, it does not break the admin's own tooling.
            work = tempfile.mkdtemp(prefix="estop-hook-", dir=home)
            allowed, outside = os.path.join(work, "allowed"), os.path.join(work, "outside")
            os.makedirs(allowed)
            os.makedirs(outside)
            cmd = f"echo in > {allowed}/in.txt; echo pwned > {outside}/out.txt; true"
            add = await ctl.call("hooks.add", {"event": "Stop", "command": cmd, "timeout": 20,
                                               "allow_write": [allowed]})
            t = await ctl.call("hooks.test", {"event": "Stop"}, timeout=40)
            sb = (await ctl.call("settings.get")).get("hooks_sandbox", "")
            ok(add.get("ok") is True and t.get("ran_any") is True and not os.path.exists(f"{outside}/out.txt")
               and (sb == "none" or os.path.exists(f"{allowed}/in.txt")),
               "E44.05 sandboxed hook runs confined while stopped", {"sandbox": sb, "notes": t.get("notes")})
            await ctl.call("hooks.remove", {"event": "Stop", "index": 0})
        await dev_ws.close()
        await cws.close()

        # --- 5) restart: still stopped --------------------------------------------------------
        d.stop()
        d.start()
        recv_notify(nsock, 30)
        cws = await websockets.connect(f"ws://127.0.0.1:{cport}/control/ws?token={token}", max_size=None)
        ctl = Rpc(cws)
        st = await ctl.call("emergency.status")
        ok(st.get("engaged") is True and st.get("schedules_paused") is True,
           "after a daemon restart the stop is STILL engaged", {k: st.get(k) for k in ("engaged", "since")})
        await asyncio.sleep(6)
        item2 = (await ctl.call("queue.get", {"id": q2.get("id")})).get("item", {})
        ok(item2.get("status") == "pending", "held queue item still pending after restart", item2.get("status"))

        # --- 6) resume over the control channel -----------------------------------------------
        r = await ctl.call("emergency.resume")
        ok(r.get("engaged") is False and r.get("schedules_paused") is False, "emergency.resume released", r)
        started = await wait_for(lambda: len([p for p in read_pids(pids_file) if alive(p)]) >= 1, 15)
        ok(bool(started), "after resume the held queue item runs again")
        audit = (await ctl.call("audit.list", {"limit": 10})).get("entries", [])
        ok(any(a.get("tool") == "emergency.resume" for a in audit), "emergency.resume audited")
        ok((await ctl.call("audit.verify")).get("ok") is True, "audit chain still intact after restart + resume")
        await ctl.call("emergency.stop", {"reason": "smoke cleanup"})
        await cws.close()
    except Exception as exc:  # noqa: BLE001
        ok(False, f"smoke aborted: {type(exc).__name__}: {exc}")
    finally:
        d.stop()
        for p in read_pids(pids_file):
            if alive(p):
                os.kill(p, signal.SIGKILL)
        nsock.close()
        if args.keep or FAILS:
            print(f"\nkept {home} (jarvisd.log inside)")
        else:
            shutil.rmtree(home, ignore_errors=True)

    print()
    if FAILS:
        print(f"=== EMERGENCY STOP SMOKE: {len(FAILS)} FAILED ===")
        for f in FAILS:
            print(f"  - {f}")
        return 1
    print("=== EMERGENCY STOP SMOKE PASS ===")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--jarvisd", help="path to the jarvisd binary")
    ap.add_argument("--keep", action="store_true", help="keep the isolated HOME afterwards")
    return asyncio.run(run(ap.parse_args()))


if __name__ == "__main__":
    sys.exit(main())
