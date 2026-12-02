"""Background jobs, monitors, and sleep/wake timers for the co-work brain.

Lets Jarvis kick off a long-running shell job (a training run, a build, a deploy,
a big download), then go do other things — or sleep — and be AUTOMATICALLY WOKEN
when it finishes, after N seconds, or when a watched condition trips. The wake
injects a turn back into the originating Jarvis session via the daemon's
``session.wake`` method (over ``daemon_client``), reusing the exact mechanism that
wakes a parent agent when a subagent finishes.

Each job is a DETACHED process tree rooted at a small runner (this module run with
``--run`` / ``--monitor`` / ``--sleep``), so it survives the MCP tool call
returning. Legacy host jobs can survive an engine restart. Isolated personal
computer jobs belong to one engine generation and an additional PID namespace;
they cannot survive that namespace's termination. Core owns their completion
continuations and the engine has no direct daemon authority. Host state + logs live under
``~/.local/share/jarvis/bg_jobs/<id>/`` (``job.json`` + ``out.log``).

The session to wake is taken from the ``JARVIS_AGENT_SESSION`` env (the same one
``agent_start`` uses) at start time and frozen into ``job.json``.
"""

from __future__ import annotations

import itertools
import hashlib
from contextlib import contextmanager
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from computer_use_mcp import anomaly, daemon_client

_PAUSED: dict[str, list[tuple[int, dict]]] = {}
_PAUSE_LOCK = threading.RLock()
_RUNNERS: dict[int, subprocess.Popen] = {}
_ISOLATED_JOBS: dict[str, dict] = {}


@contextmanager
def _bounded_pause_barrier():
    if not _PAUSE_LOCK.acquire(timeout=4.5):
        raise TimeoutError("Background launch or cancellation did not settle before takeover")
    try:
        yield
    finally:
        _PAUSE_LOCK.release()


def _isolated() -> bool:
    return os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1"


def _pid_namespace(pid: int | str = "self") -> str:
    try:
        return os.readlink(f"/proc/{pid}/ns/pid")
    except OSError:
        return ""


def _generation() -> str:
    # Session engines share a bot's persistent HOME but not their PID namespace.
    # The public key changes on every engine launch; the namespace disambiguates
    # old process metadata even in a lab without an execution-verification key.
    frozen = os.environ.get("JARVIS_BG_ENGINE_GENERATION", "")
    if _isolated() and re.fullmatch(r"[0-9a-f]{32}", frozen):
        return frozen
    source = "\0".join((os.environ.get("JARVIS_AGENT_SESSION", ""),
                        os.environ.get("CINDRO_DESKTOP_VERIFY_KEY", ""), _pid_namespace()))
    return hashlib.sha256(source.encode()).hexdigest()[:32]


def _process_identity(pid) -> dict | None:
    try:
        pid = int(pid)
        if pid <= 1:
            return None
        raw = Path(f"/proc/{pid}/stat").read_text()
        fields = raw[raw.rfind(")") + 2:].split()
        if len(fields) < 20 or fields[0] in {"Z", "X"}:
            return None
        namespace = _pid_namespace(pid)
        if not namespace:
            return None
        return {"namespace": namespace, "start_ticks": fields[19]}
    except (OSError, ValueError, TypeError):
        return None


def _owned(meta: dict) -> bool:
    return not _isolated() or (meta.get("engine_generation") == _generation() and
                               meta.get("session_id") == os.environ.get("JARVIS_AGENT_SESSION", ""))


def _stamp(meta: dict) -> None:
    if _isolated():
        meta["engine_generation"] = _generation()
        meta["completion_delivery"] = "core"


def _matching_process(meta: dict, key: str) -> bool:
    pid = meta.get(key)
    if not _isolated():
        return bool(pid and _alive(pid))
    identity = meta.get(key + "_identity")
    return bool(_owned(meta) and pid and identity and identity == _process_identity(pid))


def _launch_runner(jid: str, arguments: list[str]) -> None:
    # Cancellation of an asyncio caller does not stop its worker thread. Gate
    # the actual launch under the same barrier that freezes known jobs.
    with _PAUSE_LOCK:
        if _isolated():
            from computer_use_mcp import desktop_control
            desktop_control.assert_bot_access()
        pid = _spawn_runner(arguments)
        try:
            _publish_runner(jid, pid)
        except BaseException:
            record = _ISOLATED_JOBS.get(jid, {})
            process = record.get("process") or _RUNNERS.pop(pid, None)
            if process is not None and process.poll() is None:
                process.kill()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    pass
            raise


def _publish_runner(jid: str, pid: int) -> None:
    # A fast runner can publish completion before its parent returns from Popen.
    # Keep that terminal state instead of republishing stale 'running' metadata.
    with _job_lock(jid):
        current = _read_meta(jid)
        current["runner_pid"] = pid
        if _isolated():
            current["runner_pid_identity"] = _process_identity(pid)
            current["pid"] = pid
            current["pid_identity"] = current["runner_pid_identity"]
            current["pid_kind"] = "job_namespace_supervisor"
            _ISOLATED_JOBS[jid] = {
                "runner_pid": pid, "runner_pid_identity": current["runner_pid_identity"],
                "engine_generation": _generation(), "session_id": os.environ.get("JARVIS_AGENT_SESSION", ""),
                "process": _RUNNERS.pop(pid), "kind": current.get("kind", "job"),
            }
        if current.get("state") == "starting":
            current["state"] = "running"
        _write_meta(jid, current)
    if _isolated():
        deadline = time.monotonic() + 3
        while not _read_meta(jid).get("namespace_ready"):
            if time.monotonic() >= deadline or not _process_identity(pid):
                _signal_identity(pid, current.get("runner_pid_identity"), signal.SIGKILL)
                raise RuntimeError("The background job's isolated process namespace did not become ready")
            time.sleep(.025)
        record = _ISOLATED_JOBS[jid]
        for candidate in _descendants(pid):
            namespace = _pid_namespace(candidate)
            if namespace and namespace != _pid_namespace():
                record["job_namespace"] = namespace
                break
        if "job_namespace" not in record:
            raise RuntimeError("The background job namespace could not be verified")
        with _job_lock(jid):
            registered = _read_meta(jid)
            registered["namespace_registered"] = True
            _write_meta(jid, registered)


def _runner_meta(jid: str) -> dict:
    if not _isolated():
        return _read_meta(jid)
    with _job_lock(jid):
        meta = _read_meta(jid)
        if _isolated() and os.environ.get("CINDRO_BG_JOB_CHILD") == "1":
            meta["namespace_ready"] = True
            meta["job_namespace"] = _pid_namespace()
            _write_meta(jid, meta)
        else:
            meta["runner_pid"] = os.getpid()
            meta["runner_pid_identity"] = _process_identity(os.getpid())
            _write_meta(jid, meta)
    if os.environ.get("CINDRO_BG_JOB_CHILD") == "1":
        # Let the engine inspect this live namespace before a fast command can
        # finish. No user command runs before kernel registration is complete.
        deadline = time.monotonic() + 4
        while not _read_meta(jid).get("namespace_registered"):
            if time.monotonic() >= deadline:
                raise RuntimeError("The engine did not register this background job namespace")
            time.sleep(.005)
    return meta


def _controlled_meta(jid: str) -> dict:
    meta = _read_meta(jid)
    record = _ISOLATED_JOBS.get(jid) if _isolated() else None
    if _isolated():
        # On-disk data belongs to the untrusted command, including entries it
        # creates itself. Only this engine's private registrations can authorize
        # process signals or namespace membership scans.
        for key in ("runner_pid", "runner_pid_identity", "pid", "pid_identity", "job_namespace"):
            meta.pop(key, None)
        if not record and meta.get("state") in {"starting", "running", "sleeping", "watching", "stopping"}:
            meta["state"] = "ended"
            meta["reason"] = "No supervisor is registered in this engine generation."
    if record:
        # Commands can edit their own runtime files. Process identities and
        # lifecycle come from the engine's private memory/kernel handles.
        for key in ("runner_pid", "runner_pid_identity", "engine_generation", "session_id", "job_namespace", "kind"):
            if key in record:
                meta[key] = record[key]
        meta["id"] = jid
        meta["pid"] = record["runner_pid"]
        meta["pid_identity"] = record["runner_pid_identity"]
        meta["pid_kind"] = "job_namespace_supervisor"
        if record.get("terminated"):
            meta["state"] = "stopped"
        else:
            code = record["process"].poll()
            if code is None:
                meta["state"] = "running"
                meta["exit_code"] = None
            else:
                meta["state"] = "done" if code == 0 else "failed"
                meta["exit_code"] = code
                meta["ended_at"] = meta.get("ended_at") or _now()
    return meta


def _jobs_root() -> Path:
    # Honors $JARVIS_BG_JOBS_DIR (used by tests, and lets ops relocate state).
    # Resolved at call time so the detached runner — which re-execs this module —
    # picks up the same root the parent used (it inherits the env).
    override = os.environ.get("JARVIS_BG_JOBS_DIR") or os.environ.get("JARVIS_BG_DIR")
    if _isolated():
        runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR") or os.environ.get("XDG_RUNTIME_DIR")
        if not override and not runtime:
            raise RuntimeError("The isolated desktop background-job runtime is unavailable")
        base = Path(override) if override else Path(runtime) / "bg_jobs"
        return base / _generation()
    return Path(override) if override else Path(os.path.expanduser("~/.local/share/jarvis/bg_jobs"))


def _now() -> float:
    return time.time()


def _job_dir(jid: str) -> Path:
    if not isinstance(jid, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", jid):
        raise ValueError("Invalid background job ID")
    return _jobs_root() / jid


def _meta_path(jid: str) -> Path:
    return _job_dir(jid) / "job.json"


def _log_path(jid: str) -> Path:
    return _job_dir(jid) / "out.log"


# Process-local monotonic counter so two IDs minted in the same millisecond
# (e.g. two sleep_wake() calls back-to-back with no OS scheduling gap between
# them) still come out distinct — the ms-timestamp alone collided under
# load/CI, see test_multiple_timers_independent_completion /
# test_bg_start_two_jobs_have_different_ids. Folded into the same 8-digit
# suffix (not appended) so the <slug>-<8 digits> ID shape stays exactly as
# test_bg_edge.py's format tests expect.
_id_counter = itertools.count()


def _new_id(name: str = "") -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "job").lower()).strip("-")[:24] or "job"
    suffix = (int(_now() * 1000) + next(_id_counter)) % 100000000
    return f"{slug}-{suffix:08d}"


def _read_meta(jid: str) -> dict:
    try:
        return json.loads(_meta_path(jid).read_text())
    except Exception:
        return {}


def _write_meta(jid: str, meta: dict) -> None:
    p = _meta_path(jid)
    p.parent.mkdir(parents=True, exist_ok=True)
    # Unique temp file per write (mkstemp), NOT a shared "job.tmp": two writers for
    # the same job (e.g. a concurrent stop + a status update) would otherwise both
    # write the same job.tmp, the first os.replace() renames it to job.json, and the
    # second os.replace() dies with FileNotFoundError (job.tmp already gone). That was
    # the flaky test_concurrent_stop_all / test_ended_at_none_while_job_running race.
    fd, tmp = tempfile.mkstemp(dir=str(p.parent), prefix=p.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(meta, indent=2))
        os.replace(tmp, p)  # atomic
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


class _JobLock:
    """Portable (Windows + Linux) mutex for one job's job.json read-modify-write
    cycle, built on the atomicity of exclusive file creation (O_CREAT|O_EXCL)
    rather than fcntl/msvcrt, since only one of those is available per platform.

    A plain check-then-write (read state, decide, write) has the same size
    race no matter how tightly the two are written next to each other: a
    runner republishing "running" right after Popen() and a concurrent
    stop() writing "stopped" can still interleave their own read and write,
    and the runner's write clobbers the stop back to "running" (this was
    test_concurrent_stop_all's CI flake). Real mutual exclusion removes the
    interleaving instead of just narrowing it.
    """

    def __init__(self, jid: str, timeout: float = 5.0):
        self._path = _job_dir(jid) / "job.lock"
        self._timeout = timeout
        self._fd = None

    def __enter__(self) -> "_JobLock":
        self._path.parent.mkdir(parents=True, exist_ok=True)
        deadline = _now() + self._timeout
        while True:
            try:
                self._fd = os.open(str(self._path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                return self
            except FileExistsError:
                if _now() >= deadline:
                    # Holder died mid-critical-section (killed runner, OOM) —
                    # steal the lock rather than deadlock this job forever.
                    try:
                        os.unlink(self._path)
                    except OSError:
                        pass
                time.sleep(0.005)

    def __exit__(self, *exc_info) -> None:
        if self._fd is not None:
            os.close(self._fd)
        try:
            os.unlink(self._path)
        except OSError:
            pass


def _job_lock(jid: str) -> _JobLock:
    return _JobLock(jid)


def _write_meta_unless_stopped(jid: str, meta: dict) -> bool:
    """Persist meta UNLESS a concurrent stop() already marked the job stopped.

    Holds _job_lock so the "is it stopped?" read and the write happen as one
    critical section — a concurrent stop() either completes fully before this
    read (we see "stopped" and skip) or fully after this write (and simply
    overwrites us), never interleaved with it. Returns False (writing nothing)
    when already stopped, so the caller should break out of its loop.
    """
    with _job_lock(jid):
        current = _read_meta(jid)
        if current.get("state") == "stopped":
            return False
        if _isolated() and os.environ.get("CINDRO_BG_JOB_CHILD") == "1":
            # The runner sees inner namespace PIDs. Only its engine publishes
            # the outer supervisor identity used for status and cancellation.
            for key in ("runner_pid", "runner_pid_identity", "pid", "pid_identity", "pid_kind"):
                if key in current:
                    meta[key] = current[key]
        _write_meta(jid, meta)
        return True


def _alive(pid) -> bool:
    if not pid:
        return False
    try:
        os.kill(int(pid), 0)
        return True
    except OSError:
        return False


def _tail(text: str, n: int) -> str:
    lines = text.splitlines()
    return "\n".join(lines[-n:]) if len(lines) > n else text


def _session_default(session_id: str = "") -> str:
    # JARVIS_AGENT_SESSION is set on a per-session engine; the shared/global
    # engine has no such env, so without this fallback every wake path
    # silently no-ops there. current_session_id() checks that env first
    # (byte-identical on the per-session engine) and only falls back to
    # asking the daemon which session is mid-turn when it's unset.
    return session_id or daemon_client.current_session_id()


def _wake(session_id: str, message: str, critical: bool = False) -> None:
    """Best-effort: inject a wake turn into the originating session via jarvisd."""
    if not session_id or _isolated():
        # Personal engines deliberately possess no Core token or host network.
        # Core tracks their signed job receipts and owns continuation delivery.
        return
    try:
        daemon_client.call(
            "session.wake",
            {"session_id": session_id, "message": message, "critical": bool(critical)},
            timeout=20,
        )
    except Exception as exc:  # noqa: BLE001 — best effort
        sys.stderr.write(f"bg_jobs: wake({session_id}) failed: {exc}\n")


# ---- public API (called by tools_bg.py) ------------------------------------


def start(command: str, cwd: str = "", name: str = "",
          notify_on_done: bool = True, session_id: str = "") -> dict:
    jid = _new_id(name)
    _job_dir(jid).mkdir(parents=True, exist_ok=True)
    _log_path(jid).write_text("")
    meta = {
        "id": jid, "kind": "job", "name": name or command[:40],
        "command": command, "cwd": cwd or (str(Path.home()) if _isolated() else os.getcwd()),
        "session_id": _session_default(session_id),
        "notify_on_done": bool(notify_on_done),
        "state": "starting", "pid": None, "runner_pid": None,
        "started_at": _now(), "ended_at": None, "exit_code": None,
    }
    _stamp(meta)
    _write_meta(jid, meta)
    _launch_runner(jid, ["--run", "--job", jid])
    return {"id": jid, "state": "running", "log": str(_log_path(jid)),
            "session_id": meta["session_id"]}


def monitor(command: str, interval_sec: int = 30, until_regex: str = "",
            until_exit=None, wake_on_match: bool = True, max_checks: int = 0,
            name: str = "", session_id: str = "") -> dict:
    jid = _new_id(name or "monitor")
    _job_dir(jid).mkdir(parents=True, exist_ok=True)
    _log_path(jid).write_text("")
    meta = {
        "id": jid, "kind": "monitor", "name": name or "monitor",
        "command": command, "cwd": str(Path.home()) if _isolated() else os.getcwd(),
        "session_id": _session_default(session_id),
        "interval_sec": max(2, int(interval_sec)),
        "until_regex": until_regex, "until_exit": until_exit,
        "wake_on_match": bool(wake_on_match), "max_checks": int(max_checks),
        "notify_on_done": True, "state": "running", "checks": 0,
        "started_at": _now(), "ended_at": None, "matched": False, "runner_pid": None,
    }
    _stamp(meta)
    _write_meta(jid, meta)
    _launch_runner(jid, ["--monitor", "--job", jid])
    return {"id": jid, "state": "running"}


def watch(command: str, interval_sec: int = 60, learn_checks: int = 5,
          sensitivity: str = "medium", mode: str = "auto", max_checks: int = 0,
          name: str = "", session_id: str = "") -> dict:
    """Proactive anomaly watcher (jarvis#68): poll `command` every interval,
    learn a baseline, and WAKE the session only when something unusual appears.
    Runs indefinitely (until stopped) unless max_checks is set."""
    jid = _new_id(name or "watch")
    _job_dir(jid).mkdir(parents=True, exist_ok=True)
    _log_path(jid).write_text("")
    meta = {
        "id": jid, "kind": "watch", "name": name or "watch",
        "command": command, "cwd": str(Path.home()) if _isolated() else os.getcwd(),
        "session_id": _session_default(session_id),
        "interval_sec": max(5, int(interval_sec)),
        "max_checks": int(max_checks),
        "notify_on_done": False, "state": "watching",
        "anomalies": 0, "started_at": _now(), "ended_at": None, "runner_pid": None,
        "watch_state": anomaly.new_state(mode, learn_checks, sensitivity),
    }
    _stamp(meta)
    _write_meta(jid, meta)
    _launch_runner(jid, ["--watch", "--job", jid])
    return {"id": jid, "state": "watching",
            "learning_checks": meta["watch_state"]["learn_checks"]}


def sleep_wake(seconds: int, note: str = "", session_id: str = "") -> dict:
    jid = _new_id("wake")
    _job_dir(jid).mkdir(parents=True, exist_ok=True)
    meta = {
        "id": jid, "kind": "sleep", "name": f"wake in {int(seconds)}s",
        "session_id": _session_default(session_id),
        "seconds": max(1, int(seconds)), "note": note,
        "notify_on_done": False, "state": "sleeping",
        "started_at": _now(), "ended_at": None, "runner_pid": None,
    }
    _stamp(meta)
    _write_meta(jid, meta)
    _launch_runner(jid, ["--sleep", "--job", jid])
    return {"id": jid, "state": "sleeping", "wake_in_sec": meta["seconds"]}


def status(jid: str) -> dict:
    m = _controlled_meta(jid)
    if not m or not _owned(m):
        return {"error": f"unknown job {jid}"}
    # If the runner vanished without recording an exit, surface that.
    if m.get("state") in ("starting", "running", "sleeping", "watching") and m.get("runner_pid") \
            and not _matching_process(m, "runner_pid"):
        m["state"] = "ended"
        if _isolated():
            m["ended_at"] = m.get("ended_at") or _now()
            m["reason"] = "The original background process is no longer available in this engine generation."
    if _isolated():
        m["paused"] = jid in _PAUSED
    return m


def logs(jid: str, lines: int = 80) -> dict:
    try:
        if _isolated() and not _owned(_controlled_meta(jid)):
            return {"error": f"unknown job {jid}"}
        return {"id": jid, "log": _tail(_log_path(jid).read_text(errors="replace"),
                                        int(lines))}
    except Exception as exc:  # noqa: BLE001
        return {"error": str(exc)}


def _stop_isolated(jid: str) -> dict:
    with _PAUSE_LOCK:
        meta = _controlled_meta(jid)
        if not meta or not _owned(meta):
            return {"error": f"unknown job {jid}"}
        original = {pid: identity for pid in _job_processes(meta)
                    if (identity := _process_identity(pid)) is not None}
        paused = jid in _PAUSED
        # Kill a paused namespace before touching its metadata: a frozen runner
        # might own job.lock, and resuming it to acquire that lock could compete
        # with human input. Its PID namespace contains all detached children.
        _signal_identity(meta.get("runner_pid"), meta.get("runner_pid_identity"),
                         signal.SIGKILL if paused else signal.SIGTERM)
        deadline = time.monotonic() + .75
        while _matching_process(meta, "runner_pid") and time.monotonic() < deadline:
            time.sleep(.025)
        if _matching_process(meta, "runner_pid"):
            _signal_identity(meta.get("runner_pid"), meta.get("runner_pid_identity"), signal.SIGKILL)
        for pid, identity in original.items():
            _signal_identity(pid, identity, signal.SIGKILL)
        deadline = time.monotonic() + 2
        while any(_process_identity(pid) == identity for pid, identity in original.items()):
            if time.monotonic() >= deadline:
                return {"id": jid, "state": "stopping", "error": "Background namespace termination is not yet confirmed"}
            time.sleep(.025)
        _PAUSED.pop(jid, None)
        if jid in _ISOLATED_JOBS:
            record = _ISOLATED_JOBS[jid]
            record["process"].poll()  # reap a terminated supervisor immediately
            record["terminated"] = True
        # All job-namespace writers are gone. Remove their possible abandoned
        # file mutex before serializing the exact stopped state.
        (_job_dir(jid) / "job.lock").unlink(missing_ok=True)
        with _job_lock(jid):
            current = _read_meta(jid)
            current["state"] = "stopped"
            current["ended_at"] = _now()
            _write_meta(jid, current)
        return {"id": jid, "state": "stopped"}


def stop(jid: str) -> dict:
    if _isolated():
        return _stop_isolated(jid)
    # Hold the same _job_lock that _write_meta_unless_stopped uses: this
    # read-modify-write must land as one unit, or a runner's own "publish
    # running"/"publish done" write can slot into the gap between our read
    # and our write and clobber "stopped" straight back to "running"/"failed"
    # (test_concurrent_stop_all's CI flake).
    with _job_lock(jid):
        m = _read_meta(jid)
        if not m or not _owned(m):
            return {"error": f"unknown job {jid}"}
        m["state"] = "stopped"
        m["ended_at"] = _now()
        _write_meta(jid, m)
    for key in ("pid", "runner_pid"):
        pid = m.get(key)
        if pid and _matching_process(m, key):
            try:
                os.killpg(os.getpgid(int(pid)), signal.SIGTERM)
            except Exception:
                try:
                    os.kill(int(pid), signal.SIGTERM)
                except Exception:
                    pass
    return {"id": jid, "state": "stopped"}


def listing() -> dict:
    out = []
    root = _jobs_root()
    names = {d.name for d in root.iterdir()} if root.exists() else set()
    if _isolated():
        names.update(jid for jid, record in _ISOLATED_JOBS.items() if _owned(record))
    for name in sorted(names):
        m = status(name)
        if m and "error" not in m:
            out.append({k: m.get(k) for k in
                        ("id", "kind", "name", "state", "started_at",
                         "ended_at", "exit_code")})
    return {"jobs": out}


def _signal_identity(pid, expected: dict | None, number: int) -> bool:
    """Signal exactly the inspected process, never a recycled namespace PID."""
    if not pid or not expected or _process_identity(pid) != expected:
        return False
    descriptor = None
    try:
        descriptor = os.pidfd_open(int(pid))
        if _process_identity(pid) != expected:
            return False
        signal.pidfd_send_signal(descriptor, number)
        return True
    except ProcessLookupError:
        return False
    finally:
        if descriptor is not None:
            os.close(descriptor)


def _descendants(root: int) -> list[int]:
    children = {}
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            text = (entry / "stat").read_text()
            fields = text[text.rfind(")") + 2:].split()
            children.setdefault(int(fields[1]), []).append(int(entry.name))
        except (OSError, ValueError, IndexError):
            continue
    result, pending = [], [root]
    while pending:
        item = pending.pop()
        if item in result:
            continue
        result.append(item)
        pending.extend(children.get(item, ()))
    return result


def _job_processes(meta: dict) -> list[int]:
    roots = set()
    if _matching_process(meta, "runner_pid"):
        roots.add(int(meta["runner_pid"]))
    namespace = meta.get("job_namespace")
    # Never treat the whole engine namespace as a job. Namespace membership
    # still finds an inner init/daemon if its outer wrapper has just exited.
    if namespace and namespace != _pid_namespace():
        for entry in Path("/proc").iterdir():
            if entry.name.isdigit() and _pid_namespace(int(entry.name)) == namespace:
                roots.add(int(entry.name))
    return list({pid for root in roots for pid in _descendants(root)})


def _stopped_or_gone(pid: int, expected: dict) -> bool:
    if _process_identity(pid) != expected:
        return True
    try:
        text = Path(f"/proc/{pid}/stat").read_text()
        return text[text.rfind(")") + 2:].split()[0] in {"T", "t"}
    except (OSError, IndexError):
        return _process_identity(pid) != expected


def pause() -> dict:
    """Pause this engine's known isolated job trees before human input starts.

    Each job has a nested PID namespace, so daemonized descendants remain below
    its supervisor. This does not freeze applications separately launched by Sway.
    """
    if not _isolated():
        return {"paused": [], "verified": False}
    paused = []
    overall_deadline = time.monotonic() + 4.5
    with _bounded_pause_barrier():
        for item in listing()["jobs"]:
            jid = item["id"]
            if jid in _PAUSED:
                paused.append(jid)
                continue
            meta = _controlled_meta(jid)
            if meta.get("state") == "stopping":
                raise RuntimeError("Background cancellation is not yet confirmed")
            if meta.get("state") not in {"starting", "running", "sleeping", "watching"}:
                continue
            root = meta.get("runner_pid")
            expected = meta.get("runner_pid_identity")
            if not root or not expected:
                raise RuntimeError("A background job has no verified process identity")
            recorded = {}
            _PAUSED[jid] = []
            if _signal_identity(root, expected, signal.SIGSTOP):
                recorded[int(root)] = expected
                _PAUSED[jid] = list(recorded.items())
            deadline = min(overall_deadline, time.monotonic() + 2)
            while time.monotonic() < deadline:
                changed = False
                for pid in _job_processes(meta):
                    if pid in recorded:
                        continue
                    identity = _process_identity(pid)
                    if identity and _signal_identity(pid, identity, signal.SIGSTOP):
                        recorded[pid] = identity
                        _PAUSED[jid] = list(recorded.items())
                        changed = True
                # A child may fork before its SIGSTOP is delivered. Confirm
                # every known process has stopped, then enumerate once more;
                # only a stable, acknowledged tree permits human input.
                acknowledged = all(_stopped_or_gone(pid, identity) for pid, identity in recorded.items())
                if not changed and acknowledged and all(
                    not (identity := _process_identity(pid)) or recorded.get(pid) == identity
                    for pid in _job_processes(meta)
                ):
                    break
                time.sleep(.005)
            else:
                raise RuntimeError("Background processes did not settle before takeover")
            _PAUSED[jid] = list(recorded.items())
            paused.append(jid)
    return {"paused": paused, "verified": True}


def resume() -> dict:
    """Resume only exact process identities paused by this engine."""
    resumed = []
    with _PAUSE_LOCK:
        for jid, records in list(_PAUSED.items()):
            for pid, expected in reversed(records):
                _signal_identity(pid, expected, signal.SIGCONT)
            _PAUSED.pop(jid, None)
            resumed.append(jid)
    return {"resumed": resumed, "verified": _isolated()}


def stop_all() -> dict:
    """Stop known current-generation jobs, requiring namespace termination."""
    if not _isolated():
        return {"stopped": [], "verified": False}
    stopped = []
    for item in listing()["jobs"]:
        if item.get("state") in {"starting", "running", "sleeping", "watching", "stopping"} or item["id"] in _PAUSED:
            result = stop(item["id"])
            if result.get("error") or result.get("state") != "stopped":
                raise RuntimeError("A background job did not confirm namespace termination")
            stopped.append(item["id"])
    return {"stopped": stopped, "verified": True}


# ---- runner (detached child process) ---------------------------------------


def _spawn_runner(args) -> int:
    # Re-exec THIS module detached in its own session/process group. Strip
    # PYTHONPATH so a leaked user site-packages can't break the venv import.
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    cmd = [sys.executable, "-m", "computer_use_mcp.bg_jobs", *args]
    if _isolated():
        env["JARVIS_BG_ENGINE_GENERATION"] = _generation()
        env["CINDRO_BG_JOB_CHILD"] = "1"
        # Retain the engine's already-confined filesystem and network. A
        # separate PID namespace ensures detached/double-forked children die
        # when the command runner finishes or Core cancels its supervisor.
        protections = []
        endpoint = os.environ.get("COMPUTER_USE_UDS")
        if endpoint:
            own_endpoint = Path(endpoint).parent
            # Engines may bind their endpoint; arbitrary terminal commands
            # must not replace it or another engine's endpoint. The explicit
            # child remount also covers the engine's writable nested mount.
            for path in (own_endpoint.parent, own_endpoint):
                protections += ["--ro-bind", str(path), str(path)]
        config = os.environ.get("CU_CONFIG_DIR")
        if config:
            protections += ["--ro-bind", config, config]
        cmd = ["bwrap", "--unshare-user", "--unshare-pid", "--die-with-parent",
               "--bind", "/", "/", "--proc", "/proc", "--dev", "/dev", *protections, "--", *cmd]
    p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True, env=env)
    if _isolated():
        _RUNNERS[p.pid] = p
    return p.pid


def _run_job(jid: str) -> int | None:
    m = _runner_meta(jid)
    log = open(_log_path(jid), "a", buffering=1)
    rc = 127
    try:
        proc = subprocess.Popen(m["command"], shell=True, cwd=m.get("cwd") or None,
                                stdout=log, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, start_new_session=True)
        if not (_isolated() and os.environ.get("CINDRO_BG_JOB_CHILD") == "1"):
            m["pid"] = proc.pid
        if _isolated() and os.environ.get("CINDRO_BG_JOB_CHILD") != "1":
            m["pid_identity"] = _process_identity(proc.pid)
        m["state"] = "running"
        # A stop() may have raced us between our initial read and Popen
        # returning — it couldn't signal a pid it didn't know yet (this
        # process's own start_new_session means the runner's pgid doesn't
        # reach it either). _write_meta_unless_stopped holds the job lock so
        # this publish and a concurrent stop()'s write can't interleave: if
        # we've already been stopped, kill what we just started ourselves and
        # leave the "stopped" state alone instead of clobbering it.
        if not _write_meta_unless_stopped(jid, m):
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            except Exception:
                try:
                    proc.terminate()
                except Exception:
                    pass
            proc.wait()
            log.close()
            return
        rc = proc.wait()
    except Exception as exc:  # noqa: BLE001
        log.write(f"\n[bg_jobs] runner error: {exc}\n")
    m = _read_meta(jid)
    if m.get("state") == "stopped":
        log.close()
        return
    m["exit_code"] = rc
    m["state"] = "done" if rc == 0 else "failed"
    m["ended_at"] = _now()
    # _write_meta_unless_stopped re-checks under the job lock right before
    # writing — a concurrent stop() must never be downgraded back to "failed".
    if not _write_meta_unless_stopped(jid, m):
        log.close()
        return
    log.close()
    if m.get("notify_on_done") and m.get("session_id"):
        tail = _tail(_log_path(jid).read_text(errors="replace"), 40)
        verdict = "succeeded" if rc == 0 else f"FAILED (exit {rc})"
        _wake(m["session_id"],
              f"[BACKGROUND JOB {verdict}] \"{m.get('name')}\" (id {jid}).\n"
              f"Command: {m.get('command')}\n"
              f"Last output:\n{tail}\n\nPick the task back up based on this result.",
              critical=(rc != 0))
    return rc


def _run_monitor(jid: str) -> None:
    m = _runner_meta(jid)
    log = open(_log_path(jid), "a", buffering=1)
    rx = re.compile(m["until_regex"]) if m.get("until_regex") else None
    checks = 0
    while True:
        m = _read_meta(jid)
        if m.get("state") == "stopped":
            break
        checks += 1
        out = ""
        r = None
        try:
            r = subprocess.run(m["command"], shell=True, cwd=m.get("cwd") or None,
                               capture_output=True, text=True, timeout=120)
            out = (r.stdout or "") + (r.stderr or "")
            log.write(f"[check {checks} rc={r.returncode}] {out.strip()[:400]}\n")
        except Exception as exc:  # noqa: BLE001
            log.write(f"[check {checks}] error: {exc}\n")
        matched = bool(rx and rx.search(out))
        if m.get("until_exit") is not None and r is not None \
                and r.returncode == int(m["until_exit"]):
            matched = True
        m["checks"] = checks
        if matched:
            m["matched"] = True
            m["state"] = "done"
            m["ended_at"] = _now()
            # A stop() may have raced us since the top-of-loop read above — a
            # user stop must never be downgraded/clobbered to "done" (the shared
            # helper re-checks on-disk state right before its atomic write).
            if not _write_meta_unless_stopped(jid, m):
                break
            if m.get("wake_on_match") and m.get("session_id"):
                _wake(m["session_id"],
                      f"[MONITOR TRIPPED] \"{m.get('name')}\" (id {jid}) — condition met "
                      f"after {checks} checks.\nCommand: {m.get('command')}\n"
                      f"Last output:\n{out.strip()[:600]}\n\nAct on this.")
            break
        if m.get("max_checks") and checks >= int(m["max_checks"]):
            m["state"] = "expired"
            m["ended_at"] = _now()
            if not _write_meta_unless_stopped(jid, m):
                break
            if m.get("session_id"):
                _wake(m["session_id"],
                      f"[MONITOR EXPIRED] \"{m.get('name')}\" (id {jid}) ran {checks} "
                      f"checks without the condition tripping.")
            break
        if not _write_meta_unless_stopped(jid, m):
            break
        time.sleep(m.get("interval_sec", 30))
    log.close()


def _run_watch(jid: str) -> None:
    m = _runner_meta(jid)
    log = open(_log_path(jid), "a", buffering=1)
    while True:
        m = _read_meta(jid)
        if m.get("state") == "stopped":
            break
        out = ""
        try:
            r = subprocess.run(m["command"], shell=True, cwd=m.get("cwd") or None,
                               capture_output=True, text=True, timeout=120)
            out = (r.stdout or "") + (r.stderr or "")
        except Exception as exc:  # noqa: BLE001
            out = f"__probe_error__ {exc}"
        st = m.get("watch_state") or anomaly.new_state()
        report = anomaly.observe(st, out)
        m["watch_state"] = st
        tag = "LEARN" if report["learning"] else ("!! ANOMALY" if report["anomaly"] else "ok")
        log.write(f"[check {report['check']} {tag}] {report.get('detail','')}\n")
        if report["anomaly"] and m.get("session_id"):
            m["anomalies"] = m.get("anomalies", 0) + 1
            _wake(m["session_id"],
                  f"[ANOMALY DETECTED] watcher \"{m.get('name')}\" (id {jid}) — "
                  f"{report.get('detail','')}\nProbe: {m.get('command')}\n"
                  f"Latest output:\n{out.strip()[:600]}\n\n"
                  "This deviates from the learned baseline. Investigate; if it's "
                  "actually fine, you can ignore it (it won't re-alert while it "
                  "persists).", critical=True)
        if m.get("max_checks") and report["check"] >= int(m["max_checks"]):
            m["state"] = "expired"
            m["ended_at"] = _now()
            # Same stop-race guard as _run_monitor/_run_job: don't clobber a
            # concurrent stop() back to "expired".
            if not _write_meta_unless_stopped(jid, m):
                break
            break
        if not _write_meta_unless_stopped(jid, m):
            break
        time.sleep(m.get("interval_sec", 60))
    log.close()


def _run_sleep(jid: str) -> None:
    m = _runner_meta(jid)
    time.sleep(m.get("seconds", 1))
    m = _read_meta(jid)
    if m.get("state") == "stopped":
        return
    m["state"] = "done"
    m["ended_at"] = _now()
    _write_meta(jid, m)
    note = m.get("note") or ""
    _wake(m.get("session_id", ""),
          f"[WAKE TIMER] You asked to be woken after {m.get('seconds')}s."
          + (f"\nNote to self: {note}" if note else "")
          + "\nResume what you were doing.")


def _main(argv) -> None:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--monitor", action="store_true")
    ap.add_argument("--watch", action="store_true")
    ap.add_argument("--sleep", action="store_true")
    ap.add_argument("--job", required=True)
    a = ap.parse_args(argv)
    if a.run:
        code = _run_job(a.job)
        if _isolated():
            raise SystemExit(code)
    elif a.monitor:
        _run_monitor(a.job)
    elif a.watch:
        _run_watch(a.job)
    elif a.sleep:
        _run_sleep(a.job)


if __name__ == "__main__":
    _main(sys.argv[1:])
