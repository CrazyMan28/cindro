"""The ``coding`` device-provider environment.

Core reaches coding sessions only through these signed tools; events about
them flow back through ``attach(emit)`` (provider protocol 1.1 ``event`` frames).
Every tool returns at once: a long job is a running session, never a long call.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import sys
import time
from typing import Callable

from .adapters import MODES
from .agents import AGENTS, AgentCatalog, child_env, install_steps, interactive_env, login_command
from .sessions import CodingError, SessionManager

ENVIRONMENT = "coding"
AGENT_IDS = list(AGENTS)
MAX_EVENT_BYTES = 15 * 1024


def _schema(properties: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


_S = {"type": "string"}
_SESSION = {"type": "string", "maxLength": 40, "description": "The coding session id (cs_...)."}

TOOLS = [
    ("coding_agents", "List the coding CLIs on this computer (Claude Code, Codex, Cursor): installed, version and "
     "whether they are signed in.", _schema({})),
    ("coding_sessions", "List coding sessions on this computer: running ones and ones that can be resumed.", _schema({})),
    ("coding_start", "Start a coding CLI on this computer in a shared folder. It works in its own git worktree and "
     "returns at once; progress arrives as events.",
     _schema({"agent": {"type": "string", "enum": AGENT_IDS},
              "repo": {"type": "string", "maxLength": 400, "description": "A shared folder, by path or by name."},
              "task": {"type": "string", "maxLength": 16000},
              "mode": {"type": "string", "enum": list(MODES)},
              "model": {"type": "string", "maxLength": 80},
              "title": {"type": "string", "maxLength": 80},
              "job_id": {"type": "string", "maxLength": 64},
              "resume": {"type": "string", "maxLength": 80, "description": "A session to continue instead of a new one."},
              "worktree": {"type": "boolean"}}, ["agent", "repo", "task"])),
    ("coding_send", "Send a message to a coding session. It is delivered now when the session is idle, otherwise "
     "after the current turn.", _schema({"session_id": _SESSION, "text": {"type": "string", "maxLength": 8000}},
                                         ["session_id", "text"])),
    ("coding_allow", "Allow one permission prompt of a coding session (the user approved it).",
     _schema({"session_id": _SESSION, "request_id": {"type": "string", "maxLength": 80}}, ["session_id", "request_id"])),
    ("coding_deny", "Deny one permission prompt of a coding session.",
     _schema({"session_id": _SESSION, "request_id": {"type": "string", "maxLength": 80},
              "message": {"type": "string", "maxLength": 400}}, ["session_id", "request_id"])),
    ("coding_stop", "Interrupt a coding session's current turn, or stop the session.",
     _schema({"session_id": _SESSION, "how": {"type": "string", "enum": ["interrupt", "stop"]}}, ["session_id"])),
    ("coding_install", "Install a coding CLI on this computer.",
     _schema({"agent": {"type": "string", "enum": AGENT_IDS}}, ["agent"])),
    ("coding_login", "Open a coding CLI's own sign-in on this computer (the user signs in there).",
     _schema({"agent": {"type": "string", "enum": AGENT_IDS}}, ["agent"])),
]

_ALLOWED_KEYS = {name: set(schema["properties"]) for name, _, schema in TOOLS}


def _fit(event: dict) -> dict:
    """Keep one event under the frame limit by trimming its longest text."""
    encoded = json.dumps(event, ensure_ascii=False, default=str)
    if len(encoded.encode()) <= MAX_EVENT_BYTES:
        return event
    trimmed = dict(event)
    for key in ("text", "output", "input", "sessions", "tail"):
        if key in trimmed:
            value = trimmed[key]
            if isinstance(value, str):
                trimmed[key] = value[: max(200, len(value) // 4)] + "…"
            elif isinstance(value, list):
                trimmed[key] = value[: max(1, len(value) // 2)]
            else:
                trimmed[key] = {"summary": json.dumps(value, default=str)[:1500]}
            if len(json.dumps(trimmed, ensure_ascii=False, default=str).encode()) <= MAX_EVENT_BYTES:
                return trimmed
    return {key: event.get(key) for key in ("kind", "session_id", "job_id", "agent", "seq", "at", "ok", "state")
            if key in event} | {"truncated": True}


class CodingEnvironment:
    """``policy`` returns (enabled, permission revision); ``roots`` the shared folders."""

    def __init__(self, state_dir, policy: Callable[[], tuple[bool, int]], roots: Callable[[], list[str]],
                 catalog: AgentCatalog | None = None, caps: dict | None = None, opener=None):
        self.policy = policy
        self.catalog = catalog or AgentCatalog()
        self.sessions = SessionManager(state_dir, roots, self.catalog, caps)
        self.sessions.emit = self._emit
        self._sink: Callable[[dict], None] | None = None
        self._opener = opener or _open_terminal
        self._installing: set[str] = set()
        self._install_tasks: set[asyncio.Task] = set()  # the loop only keeps weak references
        self._agents_snapshot: list | None = None

    # ------------------------------------------------------------ catalog
    def report(self) -> dict:
        enabled, revision = self.policy()
        tools = [{"name": name, "description": description, "schemaVersion": 1, "inputSchema": schema,
                  "outputSchema": {"type": "object"}, "available": enabled,
                  "permissions": ["coding.agents"],
                  "constraints": ["Runs on this computer with the user's own sign-ins, only in shared folders.",
                                  "Never runs a shell; each session works in its own git worktree."]}
                 for name, description, schema in TOOLS]
        return {"id": ENVIRONMENT, "type": "native", "permission_revision": revision, "tools": tools}

    # ------------------------------------------------------------ events
    def attach(self, sink: Callable[[dict], None]) -> None:
        """Start sending events; sends a fresh snapshot first."""
        self._sink = sink
        self._agents_snapshot = None
        self.push_agents(force=True)
        self.sessions.emit_sessions()

    def detach(self) -> None:
        self._sink = None

    def _emit(self, event: dict) -> None:
        if self._sink:
            self._sink(_fit(event))

    def push_agents(self, force: bool = False) -> None:
        enabled, _ = self.policy()
        agents = self.catalog.all() if enabled else []
        if force or agents != self._agents_snapshot:
            self._agents_snapshot = agents
            self._emit({"kind": "agents", "agents": agents, "enabled": enabled, "at": int(time.time() * 1000)})

    # ------------------------------------------------------------ calls
    async def invoke(self, authorization: dict, progress=None) -> dict:
        call = authorization["args"]
        if call.get("environment") != ENVIRONMENT:
            raise PermissionError("Choose the coding environment")
        enabled, revision = self.policy()
        if not enabled or call.get("local_permission_revision", revision) != revision:
            raise PermissionError("Coding on this computer is not shared right now")
        expires = authorization.get("operation_expires")
        if expires and expires <= int(time.time() * 1000):
            raise PermissionError("The signed request expired")
        name, args = call["tool"], call.get("arguments") or {}
        if name not in _ALLOWED_KEYS or not isinstance(args, dict) or set(args) - _ALLOWED_KEYS[name]:
            return {"ok": False, "error": {"code": "bad_arguments", "message": "Unexpected arguments."}}
        try:
            return {"ok": True} | await self._call(name, args, authorization)
        except CodingError as error:
            return {"ok": False, "error": {"code": error.code, "message": str(error)}}

    async def _call(self, name: str, args: dict, authorization: dict) -> dict:
        s = self.sessions
        if name == "coding_agents":
            self.catalog.invalidate()
            agents = await asyncio.to_thread(self.catalog.all)
            self.push_agents()
            return {"agents": agents}
        if name == "coding_sessions":
            return {"sessions": s.list()}
        if name == "coding_start":
            agent = args["agent"]
            await asyncio.to_thread(self.catalog.describe, agent)
            session = await s.start(agent=agent, repo=str(args["repo"]), task=str(args["task"]),
                                    mode=str(args.get("mode", "")), model=str(args.get("model", "")),
                                    job_id=str(args.get("job_id", "")), title=str(args.get("title", "")),
                                    resume=str(args.get("resume", "")), worktree=bool(args.get("worktree", True)),
                                    bot_id=str(authorization.get("bot_id", "")))
            return {"session": session}
        if name == "coding_send":
            return await s.send(str(args["session_id"]), str(args["text"]))
        if name == "coding_allow":
            return await s.answer(str(args["session_id"]), str(args["request_id"]), True)
        if name == "coding_deny":
            return await s.answer(str(args["session_id"]), str(args["request_id"]), False, str(args.get("message", "")))
        if name == "coding_stop":
            return await s.stop(str(args["session_id"]), str(args.get("how", "stop")))
        if name == "coding_install":
            return await self.install(args["agent"])
        if name == "coding_login":
            try:
                argv = login_command(args["agent"])
            except ValueError as exc:
                raise CodingError("not_installed", str(exc)) from None
            opened = await asyncio.to_thread(self._opener, argv)
            return {"opened": opened}
        raise CodingError("bad_tool", "Unknown coding tool.")

    async def install(self, agent: str) -> dict:
        if agent in self._installing:
            raise CodingError("busy", "That CLI is already being installed.")
        try:
            steps = install_steps(agent)
        except ValueError as exc:
            raise CodingError("cannot_install", str(exc)) from None
        self._installing.add(agent)
        self._emit({"kind": "install", "agent": agent, "state": "running", "at": int(time.time() * 1000)})
        task = asyncio.create_task(self._run_install(agent, steps))
        self._install_tasks.add(task)
        task.add_done_callback(self._install_tasks.discard)
        return {"installing": True, "steps": len(steps)}

    async def _run_install(self, agent: str, steps: list[list[str]]) -> None:
        ok, tail = True, ""
        try:
            for argv in steps:
                process = await asyncio.create_subprocess_exec(*argv, env=child_env(), stdin=asyncio.subprocess.DEVNULL,
                                                               stdout=asyncio.subprocess.PIPE,
                                                               stderr=asyncio.subprocess.STDOUT)
                try:
                    out, _ = await asyncio.wait_for(process.communicate(), 900)
                except asyncio.TimeoutError:
                    process.kill()
                    out, ok = b"timed out", False
                tail = out.decode(errors="replace").strip()[-600:]
                if process.returncode != 0:
                    ok = False
                    break
        except OSError as exc:
            ok, tail = False, str(exc)
        finally:
            self._installing.discard(agent)
        self.catalog.invalidate()
        info = await asyncio.to_thread(self.catalog.describe, agent)
        ok = ok and info["installed"]
        self._emit({"kind": "install", "agent": agent, "state": "done" if ok else "failed",
                    "detail": tail if not ok else info.get("version", ""), "at": int(time.time() * 1000)})
        self.push_agents(force=True)

    async def cancel(self, authorization: dict) -> bool:
        return False  # every coding tool returns at once

    async def revoked(self, session_id: str) -> None:
        return None

    async def shutdown(self) -> None:
        await self.sessions.shutdown()


def _open_terminal(argv: list[str]) -> bool:
    """Open a visible terminal running ``argv`` (the CLI's own sign-in)."""
    import shutil
    import subprocess
    if sys.platform == "win32":
        subprocess.Popen(argv, creationflags=subprocess.CREATE_NEW_CONSOLE, env=interactive_env())
        return True
    for terminal, flag in (("konsole", "-e"), ("gnome-terminal", "--"), ("kgx", "--"), ("xterm", "-e"), ("foot", "")):
        path = shutil.which(terminal)
        if path:
            with contextlib.suppress(OSError):
                subprocess.Popen([path, *([flag] if flag else []), *argv], env=interactive_env(),
                                 start_new_session=True, stdin=subprocess.DEVNULL)
                return True
    return False
