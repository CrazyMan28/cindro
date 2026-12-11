"""One thin adapter per coding CLI.

Every adapter turns its CLI's JSON lines into the same small event set:

- ``{"kind": "session_id", "id": ...}``: the CLI's own session/thread id
- ``{"kind": "step", "call_id", "tool", "input"}``: a tool call started
- ``{"kind": "step_result", "call_id", "ok", "output"}``: it finished
- ``{"kind": "text", "text"}``: message text from the CLI
- ``{"kind": "permission", "request_id", "tool", "input"}``: it waits for an answer
- ``{"kind": "result", "ok", "text"}``: the turn ended
- ``{"kind": "raw", "text"}``: a line the adapter did not understand

Output formats drift between CLI versions, so parsing never raises: anything
unexpected becomes ``raw``.
"""
from __future__ import annotations

import json
import uuid

MODES = ("plan", "ask", "edit", "full")


def _text_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict):
                if block.get("type") == "text":
                    parts.append(str(block.get("text", "")))
                elif "content" in block:
                    parts.append(_text_of(block["content"]))
            elif isinstance(block, str):
                parts.append(block)
        return "\n".join(p for p in parts if p)
    if isinstance(content, dict):
        return _text_of(content.get("content") or content.get("text") or "")
    return "" if content is None else str(content)


def _loads(line: str):
    line = line.strip()
    if not line:
        return None
    try:
        value = json.loads(line)
    except ValueError:
        return {"__raw__": line}
    return value if isinstance(value, dict) else {"__raw__": line}


class Adapter:
    agent = ""
    long_lived = False          # one process for the whole session (stdin carries messages)
    default_mode = "edit"

    def __init__(self, help_text: str = ""):
        # `--help` output of the installed CLI, to pick flags that exist.
        self.help_text = help_text

    def start_argv(self, session: dict, prompt: str) -> list[str]:
        raise NotImplementedError

    def turn_argv(self, session: dict, prompt: str) -> list[str]:
        """argv for a follow-up turn (per-turn CLIs only)."""
        raise NotImplementedError

    def first_input(self, session: dict, prompt: str) -> list[dict]:
        """JSON lines written to stdin right after start (long-lived CLIs)."""
        return []

    def message_input(self, text: str) -> list[dict]:
        return []

    def interrupt_input(self) -> list[dict]:
        return []

    def permission_input(self, request_id: str, allow: bool, tool_input: dict | None, message: str = "") -> list[dict]:
        return []

    def parse(self, line: str) -> list[dict]:
        raise NotImplementedError


class ClaudeAdapter(Adapter):
    """``claude -p`` with stream-json in and out, one process per session.

    Permission prompts reach the host over the SDK control protocol: a
    ``control_request`` with subtype ``can_use_tool`` on stdout, answered by a
    ``control_response`` on stdin.
    """

    agent = "claude_code"
    long_lived = True
    default_mode = "ask"
    _PERMISSION_MODES = {"plan": "plan", "ask": "default", "edit": "acceptEdits", "full": "bypassPermissions"}

    def start_argv(self, session: dict, prompt: str) -> list[str]:
        argv = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
        if session.get("resume"):
            argv += ["--resume", session["resume"]]
        else:
            # The record always carries the key (empty until known).
            if not session.get("external_id"):
                session["external_id"] = str(uuid.uuid4())
            argv += ["--session-id", session["external_id"]]
        mode = self._PERMISSION_MODES.get(session.get("mode") or self.default_mode, "default")
        if mode != "default":
            argv += ["--permission-mode", mode]
        if mode != "bypassPermissions":
            # Newer releases name the host route explicitly; older ones use the
            # SDK's stdio permission tool.
            if "--permission-prompts" in self.help_text:
                argv += ["--permission-prompts", "host"]
            else:
                argv += ["--permission-prompt-tool", "stdio"]
        if session.get("model"):
            argv += ["--model", session["model"]]
        return argv

    def first_input(self, session: dict, prompt: str) -> list[dict]:
        return self.message_input(prompt)

    def message_input(self, text: str) -> list[dict]:
        return [{"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": text}]}}]

    def interrupt_input(self) -> list[dict]:
        return [{"type": "control_request", "request_id": "int_" + uuid.uuid4().hex[:12],
                 "request": {"subtype": "interrupt"}}]

    def permission_input(self, request_id: str, allow: bool, tool_input: dict | None, message: str = "") -> list[dict]:
        decision = ({"behavior": "allow", "updatedInput": tool_input or {}} if allow else
                    {"behavior": "deny", "message": message or "The user denied this in Cindro."})
        return [{"type": "control_response",
                 "response": {"subtype": "success", "request_id": request_id, "response": decision}}]

    def parse(self, line: str) -> list[dict]:
        data = _loads(line)
        if data is None:
            return []
        if "__raw__" in data:
            return [{"kind": "raw", "text": data["__raw__"]}]
        kind = data.get("type")
        out: list[dict] = []
        if kind == "system" and data.get("subtype") == "init":
            if data.get("session_id"):
                out.append({"kind": "session_id", "id": str(data["session_id"])})
            if data.get("model"):
                out.append({"kind": "model", "model": str(data["model"])})
            return out
        if kind == "assistant":
            message = data.get("message") or {}
            for block in message.get("content") or []:
                if not isinstance(block, dict):
                    continue
                if block.get("type") == "text" and block.get("text"):
                    out.append({"kind": "text", "text": str(block["text"])})
                elif block.get("type") == "tool_use":
                    out.append({"kind": "step", "call_id": str(block.get("id", "")), "tool": str(block.get("name", "tool")),
                                "input": block.get("input") if isinstance(block.get("input"), dict) else {}})
            return out
        if kind == "user":
            message = data.get("message") or {}
            content = message.get("content")
            for block in content if isinstance(content, list) else []:
                if isinstance(block, dict) and block.get("type") == "tool_result":
                    out.append({"kind": "step_result", "call_id": str(block.get("tool_use_id", "")),
                                "ok": not block.get("is_error", False), "output": _text_of(block.get("content"))})
            return out
        if kind == "result":
            ok = not data.get("is_error", False) and str(data.get("subtype", "success")) == "success"
            if data.get("session_id"):
                out.append({"kind": "session_id", "id": str(data["session_id"])})
            out.append({"kind": "result", "ok": ok, "text": str(data.get("result") or data.get("error") or ""),
                        "usage": data.get("usage") if isinstance(data.get("usage"), dict) else {}})
            return out
        if kind == "control_request":
            request = data.get("request") or {}
            if request.get("subtype") == "can_use_tool":
                return [{"kind": "permission", "request_id": str(data.get("request_id", "")),
                         "tool": str(request.get("tool_name", "tool")),
                         "input": request.get("input") if isinstance(request.get("input"), dict) else {}}]
            return [{"kind": "control", "request_id": str(data.get("request_id", "")),
                     "subtype": str(request.get("subtype", ""))}]
        if kind in {"stream_event", "control_response", "keep_alive", "rate_limit_event"}:
            return []
        return [{"kind": "raw", "text": line.strip()[:2000]}]


class CodexAdapter(Adapter):
    """``codex exec --json`` per turn; follow-ups resume the thread."""

    agent = "codex"
    _SANDBOX = {"plan": "read-only", "ask": "workspace-write", "edit": "workspace-write", "full": None}

    def _mode_args(self, session: dict, resume: bool) -> list[str]:
        mode = session.get("mode") or self.default_mode
        sandbox = self._SANDBOX.get(mode, "workspace-write")
        if sandbox is None:
            return ["--dangerously-bypass-approvals-and-sandbox"]
        # `exec resume` has no --sandbox flag; the config override works on both.
        return ["-c", f'sandbox_mode="{sandbox}"'] if resume else ["--sandbox", sandbox]

    def start_argv(self, session: dict, prompt: str) -> list[str]:
        if session.get("resume"):
            session["external_id"] = session["resume"]
            return self.turn_argv(session, prompt)
        argv = ["exec", "--json", "--skip-git-repo-check", *self._mode_args(session, False)]
        if session.get("model"):
            argv += ["-m", session["model"]]
        return argv + ["--", prompt]

    def turn_argv(self, session: dict, prompt: str) -> list[str]:
        argv = ["exec", "resume", "--json", "--skip-git-repo-check", *self._mode_args(session, True)]
        if session.get("model"):
            argv += ["-m", session["model"]]
        return argv + [session.get("external_id", ""), "--", prompt] if session.get("external_id") else \
            argv + ["--last", "--", prompt]

    def parse(self, line: str) -> list[dict]:
        data = _loads(line)
        if data is None:
            return []
        if "__raw__" in data:
            return [{"kind": "raw", "text": data["__raw__"]}]
        kind = str(data.get("type", ""))
        if kind == "thread.started" and data.get("thread_id"):
            return [{"kind": "session_id", "id": str(data["thread_id"])}]
        if kind in {"item.started", "item.completed"}:
            item = data.get("item") or {}
            item_type = item.get("type") or item.get("item_type")
            call_id = str(item.get("id", ""))
            if item_type == "agent_message":
                return [{"kind": "text", "text": str(item.get("text", ""))}] if kind == "item.completed" else []
            if item_type == "reasoning":
                return []
            if item_type == "command_execution":
                if kind == "item.started":
                    return [{"kind": "step", "call_id": call_id, "tool": "Bash", "input": {"command": item.get("command", "")}}]
                return [{"kind": "step_result", "call_id": call_id, "ok": item.get("exit_code") in (0, None) and
                         item.get("status") != "failed", "output": str(item.get("aggregated_output", ""))}]
            if item_type == "file_change":
                changes = item.get("changes") or []
                summary = ", ".join(f"{c.get('kind', 'edit')} {c.get('path', '')}" for c in changes if isinstance(c, dict))
                return [{"kind": "step", "call_id": call_id, "tool": "Edit", "input": {"changes": summary}},
                        {"kind": "step_result", "call_id": call_id, "ok": item.get("status") != "failed", "output": summary}] \
                    if kind == "item.completed" else []
            if item_type == "mcp_tool_call":
                tool = f"{item.get('server', 'mcp')}.{item.get('tool', 'tool')}"
                if kind == "item.started":
                    args = item.get("arguments")
                    return [{"kind": "step", "call_id": call_id, "tool": tool, "input": args if isinstance(args, dict) else {}}]
                return [{"kind": "step_result", "call_id": call_id, "ok": item.get("status") != "failed",
                         "output": _text_of(item.get("result")) or str(item.get("error") or "")}]
            if item_type == "web_search":
                if kind == "item.started":
                    return [{"kind": "step", "call_id": call_id, "tool": "WebSearch", "input": {"query": item.get("query", "")}}]
                return [{"kind": "step_result", "call_id": call_id, "ok": True, "output": ""}]
            if item_type == "error":
                return [{"kind": "raw", "text": str(item.get("message", ""))}]
            return []
        if kind == "turn.completed":
            return [{"kind": "result", "ok": True, "text": "", "usage": data.get("usage") or {}}]
        if kind == "turn.failed":
            error = data.get("error") or {}
            return [{"kind": "result", "ok": False, "text": str(error.get("message", "The Codex turn failed."))}]
        if kind == "error":
            return [{"kind": "raw", "text": str(data.get("message", ""))}]
        return []


class CursorAdapter(Adapter):
    """``cursor-agent -p --output-format stream-json`` per turn; ``--resume`` for follow-ups."""

    agent = "cursor"

    def _common(self, session: dict) -> list[str]:
        argv = ["-p", "--output-format", "stream-json"]
        mode = session.get("mode") or self.default_mode
        if mode in {"edit", "full"}:
            argv.append("--force")
        if mode == "plan" and "--mode" in self.help_text:
            argv += ["--mode", "plan"]
        if session.get("model"):
            argv += ["--model", session["model"]]
        return argv

    def start_argv(self, session: dict, prompt: str) -> list[str]:
        if session.get("resume"):
            session["external_id"] = session["resume"]
            return self.turn_argv(session, prompt)
        return self._common(session) + [prompt]

    def turn_argv(self, session: dict, prompt: str) -> list[str]:
        argv = self._common(session)
        if session.get("external_id"):
            argv += ["--resume", session["external_id"]]
        return argv + [prompt]

    @staticmethod
    def _tool(call: dict) -> tuple[str, dict, object]:
        for key, value in call.items():
            if isinstance(value, dict) and key.endswith("ToolCall"):
                name = key[:-len("ToolCall")]
                return name[:1].upper() + name[1:], value.get("args") or {}, value.get("result")
        if call.get("function"):
            function = call["function"]
            try:
                args = json.loads(function.get("arguments") or "{}")
            except ValueError:
                args = {"arguments": function.get("arguments")}
            return str(function.get("name", "tool")), args if isinstance(args, dict) else {}, None
        return "tool", {}, None

    def parse(self, line: str) -> list[dict]:
        data = _loads(line)
        if data is None:
            return []
        if "__raw__" in data:
            return [{"kind": "raw", "text": data["__raw__"]}]
        kind = data.get("type")
        if kind == "system" and data.get("subtype") == "init":
            out = [{"kind": "session_id", "id": str(data["session_id"])}] if data.get("session_id") else []
            if data.get("model"):
                out.append({"kind": "model", "model": str(data["model"])})
            return out
        if kind == "assistant":
            text = _text_of((data.get("message") or {}).get("content"))
            return [{"kind": "text", "text": text}] if text else []
        if kind == "tool_call":
            name, args, result = self._tool(data.get("tool_call") or {})
            call_id = str(data.get("call_id", ""))
            if data.get("subtype") == "started":
                return [{"kind": "step", "call_id": call_id, "tool": name, "input": args if isinstance(args, dict) else {}}]
            ok = True
            output = ""
            if isinstance(result, dict):
                if "error" in result or "failure" in result:
                    ok = False
                    output = _text_of(result.get("error") or result.get("failure"))
                else:
                    success = result.get("success", result)
                    output = success if isinstance(success, str) else json.dumps(success)[:4000]
            return [{"kind": "step_result", "call_id": call_id, "ok": ok, "output": output}]
        if kind == "result":
            out = [{"kind": "session_id", "id": str(data["session_id"])}] if data.get("session_id") else []
            ok = not data.get("is_error", False) and data.get("subtype", "success") == "success"
            out.append({"kind": "result", "ok": ok, "text": str(data.get("result") or "")})
            return out
        if kind in {"user", "thinking"}:
            return []
        return [{"kind": "raw", "text": line.strip()[:2000]}]


ADAPTERS = {cls.agent: cls for cls in (ClaudeAdapter, CodexAdapter, CursorAdapter)}
