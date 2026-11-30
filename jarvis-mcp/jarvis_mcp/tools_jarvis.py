"""The jarvis_* orchestration tools — thin MCP wrappers over Contract A.

Each tool turns a Contract-A method (jarvisd control WS) into an MCP tool an
external agent (Claude Code / Codex) can call, so the agent can drive Jarvis:
start/steer sessions, queue scheduled work, search/add long-term memory, list
and invoke self-authored skills, and read the daily digest.

Contract-A errors surface as a structured {"error","code","message"} payload
rather than raising, so the calling agent gets a usable result instead of an
opaque tool fault.
"""

import functools
from typing import Any, Optional

from mcp.server.fastmcp import FastMCP

from jarvis_mcp import scope as _scope
from jarvis_mcp.control_client import ControlError, client


def _sc():
    return _scope.current.get()


def _deny(why: str) -> dict[str, Any]:
    return {"error": "forbidden", "message": why}


async def _call(method: str, params: Optional[dict[str, Any]] = None,
                timeout: float = 60.0) -> dict[str, Any]:
    try:
        return await client.call(method, params or {}, timeout=timeout)
    except ControlError as exc:
        return {"error": "control_error", "code": exc.code, "message": exc.message}
    except ConnectionError as exc:
        return {"error": "daemon_unreachable", "message": str(exc)}
    except TimeoutError as exc:
        return {"error": "timeout", "message": str(exc)}


async def _memory_in_scope(sc: dict, mem_id: str) -> bool:
    res = await _call("memory.list", {"limit": 5000}, timeout=20)
    for m in (res.get("memories") or res.get("items") or []):
        if m.get("id") == mem_id:
            return _scope.repo_tag(sc) in (m.get("tags") or [])
    return False


def _session_guard(session_id: str):
    sc = _sc()
    if sc is not None and not _scope.owns_session(sc, session_id):
        return _deny("that session belongs to another agent / repo")
    return None


# E24.05: a SCOPED token may call only these (deny by default). Everything
# else (global event drain, approvals, schedules/tasks, skills, files, digest)
# is owner-only: it would leak or act outside the token's agent + repo.
SCOPED_TOOLS = frozenset({
    "jarvis_ping", "jarvis_start_session", "jarvis_send", "jarvis_cancel_session",
    "jarvis_list_sessions", "jarvis_session_history",
    "jarvis_memory_search", "jarvis_memory_add", "jarvis_memory_list",
    "jarvis_memory_edit", "jarvis_memory_remove",
})


def _scoped_gate(fn):
    @functools.wraps(fn)
    async def gated(*args, **kwargs):
        if _sc() is not None and fn.__name__ not in SCOPED_TOOLS:
            return _deny(f"{fn.__name__} is not available to a scoped token")
        return await fn(*args, **kwargs)
    return gated


def register(mcp: FastMCP) -> list[str]:
    """Register every jarvis_* tool; return their names."""

    def _tool():
        deco = mcp.tool()
        return lambda fn: deco(_scoped_gate(fn))

    @_tool()
    async def jarvis_ping() -> dict[str, Any]:
        """Health-check the jarvisd control connection (Contract A ping)."""
        return await _call("ping", timeout=10)

    @_tool()
    async def jarvis_start_session(
        profile: str = "coworker",
        brain: str = "",
        model: str = "",
        target: str = "",
        cwd: str = "",
        title: str = "",
    ) -> dict[str, Any]:
        """Start a new Jarvis session and return its session_id.

        profile: "coder" or "coworker" (default coworker). brain: "codex" |
        "claude" | "api" (blank = daemon default). model: blank = the brain's
        default. target: "agent" (nested isolated desktop, the coworker default)
        or "real" (drive the user's actual screen). cwd/title optional.
        """
        params: dict[str, Any] = {"profile": profile or "coworker"}
        if brain:
            params["brain"] = brain
        if model:
            params["model"] = model
        if target:
            params["target"] = target
        if cwd:
            params["cwd"] = cwd
        if title:
            params["title"] = title
        sc = _sc()
        if sc is not None:
            params["agent"] = sc["agent"]
            # a scoped token never drives the real screen and works only in its repo
            params["target"] = "agent"
            params.pop("cwd", None)
            if sc.get("cwd"):
                params["cwd"] = sc["cwd"]
        res = await _call("session.create", params, timeout=120)
        if sc is not None and res.get("session_id"):
            _scope.remember_session(sc, res["session_id"])
        return res

    @_tool()
    async def jarvis_send(session_id: str, text: str,
                          images: Optional[list[str]] = None) -> dict[str, Any]:
        """Send a user turn to a session. The brain streams events
        asynchronously; poll jarvis_session_history or jarvis_session_events for
        output. images: optional list of base64 data (passed through to the brain)."""
        if (g := _session_guard(session_id)) is not None:
            return g
        params: dict[str, Any] = {"session_id": session_id, "text": text}
        if images:
            params["images"] = images
        return await _call("session.send", params)

    @_tool()
    async def jarvis_cancel_session(session_id: str) -> dict[str, Any]:
        """Cancel the current turn (and release a coworker+agent nested desktop)."""
        if (g := _session_guard(session_id)) is not None:
            return g
        return await _call("session.cancel", {"session_id": session_id})

    @_tool()
    async def jarvis_list_sessions() -> dict[str, Any]:
        """List all Jarvis sessions (id, brain, profile, model, state, title)."""
        res = await _call("session.list", timeout=20)
        sc = _sc()
        if sc is not None and isinstance(res.get("sessions"), list):
            res["sessions"] = [x for x in res["sessions"] if _scope.owns_session(sc, x.get("id", ""))]
        return res

    @_tool()
    async def jarvis_session_history(session_id: str, limit: int = 100) -> dict[str, Any]:
        """Full event history for a session: the stored NormalizedBrainEvents
        (messages, tool calls/results, diffs, approvals, usage, final)."""
        if (g := _session_guard(session_id)) is not None:
            return g
        return await _call("session.history",
                           {"session_id": session_id, "limit": limit})

    @_tool()
    async def jarvis_session_events(limit: int = 100) -> dict[str, Any]:
        """Drain buffered unsolicited session.event frames pushed by the daemon
        since the last drain (live streaming output across all sessions). Use
        jarvis_session_history for the durable per-session record."""
        return {"events": client.drain_events(limit)}

    @_tool()
    async def jarvis_approval_respond(session_id: str, approval_id: str,
                                      decision: str) -> dict[str, Any]:
        """Answer an approval the brain raised (decision: "allow"|"deny"|"always").
        E44.01: cindro-mcp connects with the restricted ENGINE token
        (~/.config/jarvis/control_token), so jarvisd refuses this with
        "forbidden" — an external agent must not approve Cindro's own asks. The
        user answers approvals in the Cindro app (desktop / phone)."""
        return await _call("approval.respond",
                           {"session_id": session_id,
                            "approval_id": approval_id, "decision": decision})

    @_tool()
    async def jarvis_queue_task(text: str, when: str = "",
                                name: str = "", brain: str = "",
                                model: str = "", profile: str = "") -> dict[str, Any]:
        """Queue work for Jarvis to run on a schedule (Contract A schedule.create).

        text: the prompt. when: a cron expr ("0 9 * * *"), "every 30m", or
        "at 14:30"; blank schedules it as soon as the scheduler ticks. name/
        brain/model/profile optional overrides."""
        params: dict[str, Any] = {"prompt": text}
        if when:
            params["when"] = when
        if name:
            params["name"] = name
        if brain:
            params["brain"] = brain
        if model:
            params["model"] = model
        if profile:
            params["profile"] = profile
        return await _call("schedule.create", params)

    @_tool()
    async def jarvis_list_tasks() -> dict[str, Any]:
        """List queued/scheduled Jarvis jobs (Contract A schedule.list)."""
        return await _call("schedule.list", timeout=20)

    @_tool()
    async def jarvis_memory_search(q: str, limit: int = 20) -> dict[str, Any]:
        """Search Jarvis long-term memory (SQLite FTS5). Empty q returns recent."""
        return _scope.filter_memories(_sc(), await _call("memory.search", {"q": q, "limit": limit}))

    @_tool()
    async def jarvis_memory_add(text: str,
                                tags: Optional[list[str]] = None) -> dict[str, Any]:
        """Add ONE concise fact/preference to long-term memory (returns its id).
        Store short facts, NOT documents — writes over ~2000 chars are rejected
        (memory_too_large); paste long content into a chat instead. tags optional."""
        params: dict[str, Any] = {"text": text}
        if tags:
            params["tags"] = tags
        sc = _sc()
        if sc is not None:  # E24.05: a scoped token only writes into its repo
            params["tags"] = list(dict.fromkeys((tags or []) + [_scope.repo_tag(sc)]))
        return await _call("memory.add", params)

    @_tool()
    async def jarvis_memory_list(limit: int = 50) -> dict[str, Any]:
        """List all long-term memories (newest first): id, text, tags, created."""
        return _scope.filter_memories(_sc(), await _call("memory.list", {"limit": limit}, timeout=20))

    @_tool()
    async def jarvis_memory_edit(id: str, text: str,
                                 tags: Optional[list[str]] = None) -> dict[str, Any]:
        """Replace the text (and tags) of an existing memory by id. Same concise-fact
        size limit as add. tags omitted = clears tags."""
        sc = _sc()
        if sc is not None and not await _memory_in_scope(sc, id):
            return _deny("that memory belongs to another repo")
        params: dict[str, Any] = {"id": id, "text": text}
        if tags is not None:
            params["tags"] = tags
        if sc is not None:
            params["tags"] = list(dict.fromkeys((tags or []) + [_scope.repo_tag(sc)]))
        return await _call("memory.edit", params)

    @_tool()
    async def jarvis_memory_remove(id: str) -> dict[str, Any]:
        """Delete a long-term memory by id."""
        sc = _sc()
        if sc is not None and not await _memory_in_scope(sc, id):
            return _deny("that memory belongs to another repo")
        return await _call("memory.remove", {"id": id})

    @_tool()
    async def jarvis_skill_list() -> dict[str, Any]:
        """List Jarvis self-authored skills (name + description)."""
        return await _call("skills.list", timeout=20)

    @_tool()
    async def jarvis_skill_get(name: str) -> dict[str, Any]:
        """Read one skill: its frontmatter, body (SKILL.md), and path."""
        return await _call("skills.get", {"name": name})

    @_tool()
    async def jarvis_skill_create(name: str, description: str, body: str,
                                  group: str = "",
                                  scripts: Optional[list[dict[str, str]]] = None,
                                  ) -> dict[str, Any]:
        """Create OR edit a self-authored skill (writes SKILL.md; re-creating an
        existing name overwrites it = edit). body is the skill's markdown.
        scripts: optional [{name, content}] helper files written alongside it."""
        params: dict[str, Any] = {"name": name, "description": description, "body": body}
        if group:
            params["group"] = group
        if scripts:
            params["scripts"] = scripts
        return await _call("skills.create", params)

    @_tool()
    async def jarvis_skill_remove(name: str) -> dict[str, Any]:
        """Delete a self-authored skill by name."""
        return await _call("skills.remove", {"name": name})

    @_tool()
    async def jarvis_skill_invoke(name: str,
                                  args: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        """Invoke a Jarvis skill by name; returns its rendered message. args:
        optional key/values the skill template consumes."""
        params: dict[str, Any] = {"name": name}
        if args:
            params["args"] = args
        return await _call("skills.invoke", params)

    @_tool()
    async def jarvis_send_file(name: str, path: str = "", b64: str = "",
                               session_id: str = "") -> dict[str, Any]:
        """Send ANY file to the user's phone (photo, PDF, log, zip, …). Provide
        either an on-disk `path` OR base64 `b64` plus a display `name` (with the
        right extension so the phone shows/opens it correctly). The phone receives
        it as a file.offer it can preview (images) or download (any type).
        session_id optional (associates it with a conversation)."""
        params: dict[str, Any] = {"name": name}
        if path:
            params["path"] = path
        if b64:
            params["b64"] = b64
        if session_id:
            params["session_id"] = session_id
        if not path and not b64:
            return {"error": "bad_request", "message": "provide path or b64"}
        return await _call("file.push", params, timeout=60)

    @_tool()
    async def jarvis_today() -> dict[str, Any]:
        """Jarvis's daily digest: recent sessions, memory, and available skills."""
        return await _call("skills.today", timeout=20)

    return [
        "jarvis_ping", "jarvis_start_session", "jarvis_send",
        "jarvis_cancel_session", "jarvis_list_sessions", "jarvis_session_history",
        "jarvis_session_events", "jarvis_approval_respond", "jarvis_queue_task",
        "jarvis_list_tasks",
        "jarvis_memory_search", "jarvis_memory_add", "jarvis_memory_list",
        "jarvis_memory_edit", "jarvis_memory_remove",
        "jarvis_skill_list", "jarvis_skill_get", "jarvis_skill_create",
        "jarvis_skill_remove", "jarvis_skill_invoke",
        "jarvis_send_file", "jarvis_today",
    ]
