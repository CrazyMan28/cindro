"""Coding sessions on this computer: start, message, stop, answer prompts.

A session is one CLI conversation (Claude Code, Codex or Cursor) working in a
folder the user allowed. Each session gets its own git worktree when the folder
is a git checkout, so parallel jobs never touch each other's files.

The manager never runs a shell: every process is started from an argv list.
Everything it learns is sent through ``emit`` as small, bounded events; the
provider forwards them to Core, which treats them as untrusted data.
"""
from __future__ import annotations

import asyncio
from collections import deque
import contextlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from typing import Callable

from .adapters import ADAPTERS, MODES, Adapter
from .agents import AGENTS, AgentCatalog, child_env, command_for, which

WINDOWS = sys.platform == "win32"
MAX_TEXT = 4000
MAX_INPUT = 2000
TAIL_LINES = 40
STATES_ACTIVE = {"starting", "running", "waiting"}


class CodingError(Exception):
    """A refusal with a short code Core can map to fixed copy."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now_ms() -> int:
    return int(time.time() * 1000)


def _clip(value: str, limit: int) -> str:
    value = value or ""
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _summary(tool: str, data: dict) -> str:
    """One short line for a tool call: what the status line shows."""
    for key in ("command", "file_path", "path", "pattern", "query", "url", "description", "changes"):
        if isinstance(data.get(key), str) and data[key]:
            return _clip(f"{tool} {data[key]}", 120)
    return tool


def _clip_input(data: dict) -> dict:
    text = json.dumps(data, ensure_ascii=False, default=str)
    if len(text) <= MAX_INPUT:
        return data
    return {"summary": _clip(text, MAX_INPUT)}


class Session:
    def __init__(self, record: dict, adapter: Adapter):
        self.record = record
        self.adapter = adapter
        self.process: asyncio.subprocess.Process | None = None
        self.reader: asyncio.Task | None = None
        self.queue: deque[str] = deque()      # messages waiting for the turn to end (per-turn CLIs)
        self.permissions: dict[str, dict] = {}
        self.tail: deque[str] = deque(maxlen=TAIL_LINES)
        self.stderr: deque[str] = deque(maxlen=20)
        self.seq = 0
        self.turn_text: list[str] = []
        self.lock = asyncio.Lock()
        self.idle_timer: asyncio.TimerHandle | None = None

    @property
    def id(self) -> str:
        return self.record["id"]

    def public(self) -> dict:
        r = self.record
        return {key: r.get(key) for key in ("id", "agent", "repo", "cwd", "worktree", "branch", "mode", "model",
                                             "external_id", "job_id", "state", "title", "created", "updated",
                                             "turns", "status")} | {
            "tail": list(self.tail)[-3:],
            "permission": next(iter(self.permissions.values()), None),
            "queued": len(self.queue),
        }


class SessionManager:
    def __init__(self, state_dir: Path, roots: Callable[[], list[str]], catalog: AgentCatalog | None = None,
                 caps: dict[str, int] | None = None):
        self.state_dir = Path(state_dir)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.roots = roots
        self.catalog = catalog or AgentCatalog()
        self.caps = {"claude_code": 2, "codex": 2, "cursor": 2} | (caps or {})
        self.sessions: dict[str, Session] = {}
        self.emit: Callable[[dict], None] = lambda event: None
        self._help: dict[str, str] = {}
        self.idle_seconds = 20 * 60
        self._load()

    # ------------------------------------------------------------ storage
    @property
    def _store(self) -> Path:
        return self.state_dir / "sessions.json"

    def _load(self) -> None:
        try:
            records = json.loads(self._store.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            records = []
        for record in records if isinstance(records, list) else []:
            if not isinstance(record, dict) or record.get("agent") not in ADAPTERS or not record.get("id"):
                continue
            # A provider restart ends every child process; the session can be resumed.
            if record.get("state") in STATES_ACTIVE:
                record["state"] = "stopped"
                record["status"] = "Stopped when the provider restarted. It can be resumed."
            self.sessions[record["id"]] = Session(record, ADAPTERS[record["agent"]]())

    def _save(self) -> None:
        records = [s.record for s in sorted(self.sessions.values(), key=lambda s: s.record.get("updated", 0))][-200:]
        tmp = self._store.with_suffix(".tmp")
        tmp.write_text(json.dumps(records, ensure_ascii=False, indent=1), encoding="utf-8")
        if not WINDOWS:
            os.chmod(tmp, 0o600)
        os.replace(tmp, self._store)

    # ------------------------------------------------------------ queries
    def list(self) -> list[dict]:
        return [s.public() for s in sorted(self.sessions.values(), key=lambda s: -s.record.get("updated", 0))][:50]

    def get(self, session_id: str) -> Session:
        session = self.sessions.get(session_id)
        if not session:
            raise CodingError("no_session", "There is no such coding session on this computer.")
        return session

    def running(self, agent: str) -> int:
        return sum(1 for s in self.sessions.values() if s.record["agent"] == agent and s.record["state"] in STATES_ACTIVE)

    # ------------------------------------------------------------ helpers
    def resolve_repo(self, repo: str) -> Path:
        """``repo`` must resolve inside one of the allowed folders (no symlink escape)."""
        roots = [Path(r).expanduser().resolve() for r in self.roots() if r]
        if not roots:
            raise CodingError("no_folders", "No folders are shared for coding on this computer. Add one in Settings.")
        candidate = Path(repo).expanduser()
        if not candidate.is_absolute():
            # A bare name means a folder of that name directly inside an allowed folder.
            matches = [root / candidate for root in roots if (root / candidate).is_dir()]
            matches += [root for root in roots if root.name == str(candidate)]
            if not matches:
                raise CodingError("no_repo", f"No shared folder is called {repo!r}.")
            candidate = matches[0]
        resolved = candidate.resolve()
        if not resolved.is_dir():
            raise CodingError("no_repo", "That folder does not exist on this computer.")
        if not any(resolved == root or root in resolved.parents for root in roots):
            raise CodingError("outside_folders", "That folder is outside the folders shared for coding.")
        return resolved

    def _git(self, cwd: Path, *args: str, check: bool = True) -> str:
        git = which_git()
        done = subprocess.run([git, *args], cwd=str(cwd), capture_output=True, text=True, timeout=60,
                              env=child_env(), stdin=subprocess.DEVNULL)
        if check and done.returncode != 0:
            raise CodingError("git_failed", _clip(done.stderr.strip() or "git failed", 300))
        return done.stdout.strip()

    def _worktree(self, repo: Path, session_id: str, job_id: str) -> tuple[Path, str, str]:
        """A new worktree on branch cindro/<job> when ``repo`` is a git checkout."""
        try:
            top = Path(self._git(repo, "rev-parse", "--show-toplevel"))
        except (CodingError, OSError, subprocess.SubprocessError):
            return repo, "", ""
        name = re.sub(r"[^A-Za-z0-9._-]+", "-", job_id or session_id).strip("-")[:48] or session_id
        branch = f"cindro/{name}"
        target = self.state_dir / "worktrees" / f"{top.name}-{name}"
        if target.exists():
            target = target.with_name(target.name + "-" + secrets.token_hex(2))
        target.parent.mkdir(parents=True, exist_ok=True)
        existing = self._git(top, "branch", "--list", branch, check=False)
        if existing:
            branch += "-" + secrets.token_hex(2)
        self._git(top, "worktree", "add", "-b", branch, str(target), "HEAD")
        sub = repo.relative_to(top) if repo != top else Path()
        return target / sub, str(target), branch

    def _adapter(self, agent: str) -> Adapter:
        if agent not in self._help:
            path = which(agent)
            text = ""
            if path:
                with contextlib.suppress(OSError, subprocess.SubprocessError):
                    done = subprocess.run(command_for(path) + ["--help"], capture_output=True, text=True, timeout=8,
                                          env=child_env(), stdin=subprocess.DEVNULL)
                    text = (done.stdout or "") + (done.stderr or "")
            self._help[agent] = text
        return ADAPTERS[agent](self._help[agent])

    def _event(self, session: Session, kind: str, **fields) -> None:
        session.seq += 1
        event = {"kind": kind, "session_id": session.id, "job_id": session.record.get("job_id", ""),
                 "agent": session.record["agent"], "seq": session.seq, "at": _now_ms()} | fields
        try:
            self.emit(event)
        except Exception:  # a broken sink must never stop the CLI
            pass

    def _set_state(self, session: Session, state: str, status: str = "") -> None:
        if state != "idle" and session.idle_timer:
            session.idle_timer.cancel()
            session.idle_timer = None
        session.record["state"] = state
        if status:
            session.record["status"] = _clip(status, 160)
        session.record["updated"] = _now_ms()
        self._save()
        self._event(session, "session", state=state, status=session.record.get("status", ""),
                    external_id=session.record.get("external_id", ""))
        self.emit_sessions()

    def emit_sessions(self) -> None:
        with contextlib.suppress(Exception):
            self.emit({"kind": "sessions", "sessions": self.list()[:20], "at": _now_ms()})

    # ------------------------------------------------------------ lifecycle
    async def start(self, *, agent: str, repo: str, task: str, mode: str = "", model: str = "",
                    job_id: str = "", title: str = "", resume: str = "", worktree: bool = True,
                    bot_id: str = "") -> dict:
        if agent not in ADAPTERS:
            raise CodingError("bad_agent", "Choose claude_code, codex or cursor.")
        if mode and mode not in MODES:
            raise CodingError("bad_mode", "Choose plan, ask, edit or full.")
        if not task.strip():
            raise CodingError("bad_task", "Say what the coding agent should do.")
        info = self.catalog.describe(agent)
        if not info["installed"]:
            raise CodingError("not_installed", f"{AGENTS[agent]['label']} is not installed on this computer.")
        if info["signed_in"] is False:
            raise CodingError("not_signed_in", f"{AGENTS[agent]['label']} is not signed in on this computer.")
        if self.running(agent) >= self.caps.get(agent, 2):
            raise CodingError("busy", f"{AGENTS[agent]['label']} already runs {self.caps.get(agent, 2)} sessions here.")
        previous = None
        external = ""
        if resume:
            previous = next((s for s in self.sessions.values()
                             if resume in (s.id, s.record.get("external_id")) and s.record["agent"] == agent), None)
            if previous and previous.record["state"] in STATES_ACTIVE:
                raise CodingError("busy", "That session is still running. Send it a message instead.")
            # The CLI resumes by its OWN session id, never Cindro's cs_ id.
            external = (previous.record.get("external_id", "") if previous else "") or \
                ("" if resume.startswith("cs_") else resume)
            if not external:
                raise CodingError("no_session", "That session cannot be resumed on this computer.")
        # Folders are re-checked on every start, resume included: a folder that
        # is no longer shared cannot be worked in again.
        folder = self.resolve_repo(repo or (previous.record.get("repo", "") if previous else ""))
        old_cwd = Path(previous.record["cwd"]).resolve() if previous and previous.record.get("cwd") else None
        # The old working folder (often a worktree under the state dir) is
        # reused only when its repo is the folder just checked or inside it.
        prev_repo = Path(previous.record.get("repo") or "/nonexistent").resolve() if previous else None
        cwd_ok = old_cwd is not None and old_cwd.is_dir() and prev_repo is not None and \
            (prev_repo == folder or folder in prev_repo.parents)
        if previous and previous.record["state"] == "idle" and previous.process and previous.process.returncode is None:
            if cwd_ok and (not mode or mode == previous.record.get("mode")):
                # Still open (a long-lived CLI between turns), same folder and
                # mode: pick it up as is.
                previous.record["job_id"] = job_id or previous.record.get("job_id", "")
                previous.record["title"] = _clip(title or task.splitlines()[0], 80)
                await self.send(previous.id, task)
                return previous.public()
            # A different mode or folder needs a fresh process on the same conversation.
            await self.stop(previous.id)
        session_id = "cs_" + secrets.token_hex(6)
        cwd, root, branch = (folder, "", "")
        if worktree and not resume:
            cwd, root, branch = self._worktree(folder, session_id, job_id)
        elif resume and cwd_ok:
            cwd, root, branch = old_cwd, previous.record.get("worktree", ""), previous.record.get("branch", "")
        adapter = self._adapter(agent)
        record = {"id": session_id, "agent": agent, "repo": str(folder), "cwd": str(cwd), "worktree": root,
                  "branch": branch, "mode": mode or adapter.default_mode, "model": model, "job_id": job_id,
                  "bot_id": bot_id, "title": _clip(title or task.splitlines()[0], 80), "state": "starting",
                  "status": "Starting", "created": _now_ms(), "updated": _now_ms(), "turns": 0,
                  "external_id": external}
        if resume:
            record["resume"] = external
        session = Session(record, adapter)
        self.sessions[session_id] = session
        await self._launch(session, adapter.start_argv(record, task), adapter.first_input(record, task))
        record.pop("resume", None)
        return session.public()

    async def _launch(self, session: Session, argv: list[str], stdin_lines: list[dict]) -> None:
        path = which(session.record["agent"])
        if not path:
            raise CodingError("not_installed", "The coding CLI disappeared from this computer.")
        kwargs = {}
        if WINDOWS:
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            kwargs["start_new_session"] = True
        try:
            session.process = await asyncio.create_subprocess_exec(
                *command_for(path), *argv, cwd=session.record["cwd"], env=child_env(),
                stdin=asyncio.subprocess.PIPE if session.adapter.long_lived else asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, limit=8 * 1024 * 1024, **kwargs)
        except OSError as exc:
            self._set_state(session, "failed", f"Could not start: {exc.strerror or exc}")
            raise CodingError("start_failed", "The coding CLI could not start.") from None
        session.record["turns"] = session.record.get("turns", 0) + 1
        session.turn_text = []
        self._set_state(session, "running", "Working")
        for line in stdin_lines:
            await self._write(session, line)
        session.reader = asyncio.create_task(self._read(session, session.process))

    async def _write(self, session: Session, payload: dict) -> None:
        process = session.process
        if not process or not process.stdin or process.returncode is not None:
            raise CodingError("not_running", "The session is not running.")
        process.stdin.write((json.dumps(payload) + "\n").encode())
        await process.stdin.drain()

    async def _drain_stderr(self, session: Session, process) -> None:
        with contextlib.suppress(Exception):
            async for raw in process.stderr:
                text = raw.decode(errors="replace").rstrip()
                if text:
                    session.stderr.append(_clip(text, 300))

    async def _read(self, session: Session, process) -> None:
        stderr = asyncio.create_task(self._drain_stderr(session, process))
        ended_ok: bool | None = None
        try:
            async for raw in process.stdout:
                for event in session.adapter.parse(raw.decode(errors="replace")):
                    result = await self._handle(session, event)
                    if result is not None:
                        ended_ok = result
        finally:
            code = await process.wait()
            await asyncio.gather(stderr, return_exceptions=True)
            if session.process is process:
                session.process = None
            await self._turn_over(session, code, ended_ok)

    async def _handle(self, session: Session, event: dict) -> bool | None:
        kind = event["kind"]
        record = session.record
        if kind == "session_id":
            if record.get("external_id") != event["id"]:
                record["external_id"] = event["id"]
                self._save()
            return None
        if kind == "model":
            record["model"] = record.get("model") or event["model"]
            return None
        if kind == "step":
            line = _summary(event["tool"], event["input"])
            session.tail.append("● " + line)
            record["status"] = line
            self._event(session, "step", call_id=event["call_id"], tool=event["tool"],
                        input=_clip_input(event["input"]), status=line)
            return None
        if kind == "step_result":
            output = _clip(event.get("output", ""), MAX_TEXT)
            if not event.get("ok", True):
                session.tail.append("  ✗ " + _clip(output.splitlines()[0] if output else "failed", 100))
            self._event(session, "step_result", call_id=event["call_id"], ok=bool(event.get("ok", True)), output=output)
            return None
        if kind == "text":
            text = event["text"].strip()
            if text:
                session.turn_text.append(text)
                session.tail.append(_clip(text.splitlines()[0], 120))
                self._event(session, "text", text=_clip(text, MAX_TEXT))
            return None
        if kind == "permission":
            request_id = event["request_id"] or "perm_" + secrets.token_hex(6)
            line = _summary(event["tool"], event["input"])
            session.permissions[request_id] = {"request_id": request_id, "tool": event["tool"],
                                               "input": event["input"], "summary": line, "at": _now_ms()}
            session.tail.append("? " + line)
            self._set_state(session, "waiting", f"Waiting for your OK: {line}")
            self._event(session, "permission", request_id=request_id, tool=event["tool"],
                        input=_clip_input(event["input"]), summary=line)
            return None
        if kind == "result":
            text = event.get("text") or "\n\n".join(session.turn_text)
            self._event(session, "result", ok=bool(event.get("ok", True)), text=_clip(text, 8000),
                        external_id=record.get("external_id", ""))
            if session.adapter.long_lived:
                # The process stays for the next message; the turn is over.
                await self._after_turn(session, bool(event.get("ok", True)))
            return bool(event.get("ok", True))
        if kind == "raw":
            text = event.get("text", "").strip()
            if text:
                session.tail.append(_clip(text, 120))
            return None
        return None

    async def _after_turn(self, session: Session, ok: bool) -> None:
        session.permissions.clear()
        if session.queue:
            text = session.queue.popleft()
            if session.adapter.long_lived:
                session.turn_text = []
                session.record["turns"] = session.record.get("turns", 0) + 1
                self._set_state(session, "running", "Working on your message")
                await self._write(session, session.adapter.message_input(text)[0])
            else:
                await self._launch(session, session.adapter.turn_argv(session.record, text), [])
            return
        self._set_state(session, "idle", "Done" if ok else "Stopped with an error")
        if session.adapter.long_lived and self.idle_seconds > 0:
            if session.idle_timer:
                session.idle_timer.cancel()
            session.idle_timer = asyncio.get_running_loop().call_later(
                self.idle_seconds, lambda: asyncio.ensure_future(self._close_idle(session)))

    async def _close_idle(self, session: Session) -> None:
        """A long-lived CLI idle for too long exits; the session stays resumable."""
        process = session.process
        if session.record["state"] != "idle" or not process or process.returncode is not None:
            return
        session.record["status"] = "Closed after being idle. It can be resumed."
        with contextlib.suppress(Exception):
            process.stdin.close()
        try:
            await asyncio.wait_for(process.wait(), 10)
        except asyncio.TimeoutError:
            await _terminate(process)

    async def _turn_over(self, session: Session, code: int, ended_ok: bool | None) -> None:
        state = session.record["state"]
        if state in {"stopped", "failed", "done"}:
            return
        if session.adapter.long_lived:
            if state == "idle":
                # Closed between turns (idle timeout or the CLI quit): resumable.
                self._set_state(session, "stopped", session.record.get("status") or "Closed. It can be resumed.")
                return
            # The long-lived CLI exited mid-turn: the session ends here.
            if ended_ok is None:
                tail = " ".join(list(session.stderr)[-2:])
                self._event(session, "result", ok=False,
                            text=_clip(tail or f"The coding CLI exited (code {code}).", 2000))
            self._set_state(session, "done" if code == 0 else "failed",
                            "Finished" if code == 0 else f"Exited with code {code}")
            return
        if ended_ok is None:
            tail = " ".join(list(session.stderr)[-2:])
            ok = code == 0
            self._event(session, "result", ok=ok, text=_clip("\n\n".join(session.turn_text) or tail or
                                                             f"The coding CLI exited (code {code}).", 8000),
                        external_id=session.record.get("external_id", ""))
            ended_ok = ok
        await self._after_turn(session, ended_ok)

    async def send(self, session_id: str, text: str) -> dict:
        session = self.get(session_id)
        if not text.strip():
            raise CodingError("bad_text", "The message is empty.")
        async with session.lock:
            state = session.record["state"]
            if state in {"stopped", "failed", "done"}:
                raise CodingError("ended", "That session has ended. Start a new job to resume it.")
            if session.adapter.long_lived:
                if state == "idle":
                    session.turn_text = []
                    session.record["turns"] = session.record.get("turns", 0) + 1
                    self._set_state(session, "running", "Working on your message")
                    await self._write(session, session.adapter.message_input(text)[0])
                    return {"delivered": True}
                session.queue.append(text)
                return {"delivered": False, "queued": len(session.queue)}
            if state == "idle":
                await self._launch(session, session.adapter.turn_argv(session.record, text), [])
                return {"delivered": True}
            session.queue.append(text)
            return {"delivered": False, "queued": len(session.queue)}

    async def answer(self, session_id: str, request_id: str, allow: bool, message: str = "") -> dict:
        session = self.get(session_id)
        pending = session.permissions.pop(request_id, None)
        if not pending:
            raise CodingError("no_prompt", "That permission prompt is no longer open.")
        for line in session.adapter.permission_input(request_id, allow, pending["input"], message):
            await self._write(session, line)
        session.tail.append(("✓ allowed " if allow else "✗ denied ") + pending["summary"])
        if not session.permissions:
            self._set_state(session, "running", "Working")
        return {"answered": True, "allowed": allow}

    async def stop(self, session_id: str, how: str = "stop") -> dict:
        session = self.get(session_id)
        process = session.process
        if how == "interrupt" and process and process.returncode is None:
            if session.adapter.long_lived:
                session.queue.clear()
                for line in session.adapter.interrupt_input():
                    with contextlib.suppress(CodingError, OSError, ConnectionError):
                        await self._write(session, line)
                return {"stopped": False, "interrupted": True}
            session.queue.clear()
            await _terminate(process)
            return {"stopped": False, "interrupted": True}
        session.queue.clear()
        if session.record["state"] in STATES_ACTIVE or session.record["state"] == "idle":
            self._set_state(session, "stopped", "Stopped")
        if process and process.returncode is None:
            await _terminate(process)
        return {"stopped": True}

    async def shutdown(self) -> None:
        for session in list(self.sessions.values()):
            if session.process and session.process.returncode is None:
                with contextlib.suppress(Exception):
                    await self.stop(session.id)

    def remove_worktree(self, session_id: str) -> None:
        session = self.get(session_id)
        root = session.record.get("worktree")
        if root and Path(root).is_dir() and session.record["state"] not in STATES_ACTIVE:
            with contextlib.suppress(CodingError, OSError, subprocess.SubprocessError):
                self._git(Path(session.record["repo"]), "worktree", "remove", "--force", root)


async def _terminate(process) -> None:
    if process.returncode is not None:
        return
    with contextlib.suppress(ProcessLookupError, OSError):
        if WINDOWS:
            # TerminateProcess ends only node.exe; the tools the CLI started
            # (a shell, `npm test` ...) would keep running. End the whole tree.
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/T", "/F", "/PID", str(process.pid), stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW)
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(killer.wait(), 5)
            if process.returncode is None:
                process.terminate()
        else:
            os.killpg(process.pid, 15)
    try:
        await asyncio.wait_for(process.wait(), 5)
    except asyncio.TimeoutError:
        with contextlib.suppress(ProcessLookupError, OSError):
            if WINDOWS:
                process.kill()
            else:
                os.killpg(process.pid, 9)
        await process.wait()


def which_git() -> str:
    from .agents import search_path
    import shutil
    git = shutil.which("git", path=search_path())
    if not git:
        raise CodingError("no_git", "git is not installed on this computer.")
    return git
