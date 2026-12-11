#!/usr/bin/env python3
"""A stand-in for `claude`, `codex` and `cursor-agent` that prints their real
stream shapes (recorded formats), so tests and the Docker setup run the whole
loop without accounts. Which CLI it plays comes from its file name.

Prompt keywords: PERMISSION (asks before running a command), SLOW (each step
takes 1.5 s, so Stop can be tested), FAIL (the turn ends with an error).
Every run writes `fake-<cli>.txt` in its working directory.
"""
import json
import os
from pathlib import Path
import sys
import time
import uuid

NAME = Path(sys.argv[0]).name.lower().removesuffix(".py").removesuffix(".exe")
CLI = "claude" if "claude" in NAME else "codex" if "codex" in NAME else "cursor"
ARGS = sys.argv[1:]


def out(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def pause(prompt):
    time.sleep(1.5 if "SLOW" in prompt else 0.05)


def touch(prompt):
    Path(f"fake-{CLI}.txt").write_text(prompt[:200] + "\n", encoding="utf-8")


if "--version" in ARGS or "-V" in ARGS:
    print({"claude": "2.1.345 (Claude Code)", "codex": "codex-cli 0.177.1", "cursor": "2026.12.01-fake"}[CLI])
    sys.exit(0)
if "--help" in ARGS or "-h" in ARGS:
    print("--permission-prompts <target>  Who answers permission prompts\n--mode <mode>")
    sys.exit(0)
if os.environ.get("FAKE_CLI_LOG"):
    with open(os.environ["FAKE_CLI_LOG"], "a", encoding="utf-8") as log:
        log.write(json.dumps({"cli": CLI, "argv": ARGS, "cwd": os.getcwd()}) + "\n")


def claude():
    sid = ARGS[ARGS.index("--session-id") + 1] if "--session-id" in ARGS else \
        ARGS[ARGS.index("--resume") + 1] if "--resume" in ARGS else str(uuid.uuid4())
    first = True
    for raw in sys.stdin:
        msg = json.loads(raw)
        if msg.get("type") != "user":
            continue
        prompt = " ".join(b.get("text", "") for b in msg["message"]["content"] if isinstance(b, dict))
        if first:
            out({"type": "system", "subtype": "init", "session_id": sid, "model": "claude-fake",
                 "permissionMode": "default", "cwd": os.getcwd(), "tools": ["Bash", "Read", "Edit"]})
            first = False
        out({"type": "assistant", "message": {"content": [{"type": "text", "text": "I'll look at the repo first."}]},
             "session_id": sid})
        pause(prompt)
        out({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "toolu_1", "name": "Read",
                                                           "input": {"file_path": "README.md"}}]}, "session_id": sid})
        pause(prompt)
        out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "toolu_1",
                                                      "content": "# Project\nfake readme"}]}, "session_id": sid})
        command = {"command": "npm test", "description": "Run the tests"}
        out({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "toolu_2", "name": "Bash",
                                                           "input": command}]}, "session_id": sid})
        allowed = True
        if "PERMISSION" in prompt:
            out({"type": "control_request", "request_id": "req_perm_1",
                 "request": {"subtype": "can_use_tool", "tool_name": "Bash", "input": command}})
            for line in sys.stdin:
                answer = json.loads(line)
                if answer.get("type") == "control_response":
                    allowed = answer["response"]["response"]["behavior"] == "allow"
                    break
        pause(prompt)
        out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "toolu_2",
                                                      "content": "3 passing" if allowed else "Denied by the user",
                                                      "is_error": not allowed}]}, "session_id": sid})
        touch(prompt)
        failed = "FAIL" in prompt
        text = "Fixed it: the tests pass." if allowed else "I could not run the tests (denied)."
        out({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}, "session_id": sid})
        out({"type": "result", "subtype": "error_during_execution" if failed else "success", "is_error": failed,
             "result": "Something broke." if failed else text, "session_id": sid, "num_turns": 3,
             "usage": {"input_tokens": 120, "output_tokens": 40}})


def codex():
    prompt = ARGS[-1] if ARGS else ""
    thread = ARGS[ARGS.index("resume") + 2] if "resume" in ARGS and "--last" not in ARGS else str(uuid.uuid4())
    out({"type": "thread.started", "thread_id": thread})
    out({"type": "turn.started"})
    pause(prompt)
    out({"type": "item.started", "item": {"id": "item_0", "type": "command_execution", "command": "bash -lc ls",
                                          "aggregated_output": "", "status": "in_progress"}})
    pause(prompt)
    out({"type": "item.completed", "item": {"id": "item_0", "type": "command_execution", "command": "bash -lc ls",
                                            "aggregated_output": "README.md\n", "exit_code": 0, "status": "completed"}})
    out({"type": "item.completed", "item": {"id": "item_1", "type": "file_change",
                                            "changes": [{"path": "fake-codex.txt", "kind": "add"}], "status": "completed"}})
    touch(prompt)
    if "FAIL" in prompt:
        out({"type": "turn.failed", "error": {"message": "Something broke."}})
        sys.exit(1)
    out({"type": "item.completed", "item": {"id": "item_2", "type": "agent_message", "text": "Done: added the file."}})
    out({"type": "turn.completed", "usage": {"input_tokens": 100, "cached_input_tokens": 0, "output_tokens": 20}})


def cursor():
    prompt = ARGS[-1] if ARGS else ""
    chat = ARGS[ARGS.index("--resume") + 1] if "--resume" in ARGS else str(uuid.uuid4())
    out({"type": "system", "subtype": "init", "apiKeySource": "login", "cwd": os.getcwd(), "session_id": chat,
         "model": "auto", "permissionMode": "default"})
    out({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": prompt}]}, "session_id": chat})
    pause(prompt)
    out({"type": "tool_call", "subtype": "started", "call_id": "call_1",
         "tool_call": {"shellToolCall": {"args": {"command": "ls"}}}, "session_id": chat})
    pause(prompt)
    out({"type": "tool_call", "subtype": "completed", "call_id": "call_1",
         "tool_call": {"shellToolCall": {"args": {"command": "ls"},
                                         "result": {"success": {"stdout": "README.md\n", "exitCode": 0}}}},
         "session_id": chat})
    touch(prompt)
    failed = "FAIL" in prompt
    out({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": "Done with the task."}]},
         "session_id": chat})
    out({"type": "result", "subtype": "error" if failed else "success", "is_error": failed,
         "result": "Something broke." if failed else "Done with the task.", "session_id": chat, "duration_ms": 1200})


{"claude": claude, "codex": codex, "cursor": cursor}[CLI]()
