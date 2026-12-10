"""Real-process coverage for the windows_terminal provider (Windows only).

These tests start genuine cmd.exe / powershell.exe process trees, kill them
through the Job Object and confirm with the OS that every process is gone.
The UAC prompt itself is never shown: the elevated path is exercised by
launching the same runner without "runas".
"""
from __future__ import annotations

import asyncio
import ctypes
from ctypes import wintypes
import json
import os
import secrets
import subprocess
import sys
import time

import pytest

if sys.platform != "win32":
    pytest.skip("windows_terminal executes real Windows shells", allow_module_level=True)

import windows_terminal_provider as terminal_module
from windows_terminal_provider import INTERRUPTED_NOTE, WindowsTerminal, job_pids, process_alive


class Policy:
    def __init__(self):
        self.enabled, self.revision, self.elevation = True, 1, False

    def __call__(self):
        return self.enabled, self.revision


@pytest.fixture
def terminal(tmp_path):
    policy = Policy()
    provider = WindowsTerminal(policy, lambda: policy.elevation, tmp_path / "terminal")
    provider.test_policy = policy
    yield provider
    for job in list(provider.jobs.values()):
        if job.state == "running":
            provider.stop(job, True)
    provider.close()


def call(provider, tool, arguments, revision=None, bot="bot-a", operation=None):
    auth = {"operation_expires": int(time.time() * 1000) + 30000, "bot_id": bot, "session_id": "session-1",
            "operation_id": operation or "act_" + secrets.token_hex(18),
            "args": {"environment": "windows_terminal", "tool": tool, "arguments": arguments,
                     "local_permission_revision": provider.test_policy.revision if revision is None else revision}}
    return asyncio.run(provider.invoke(auth, None)), auth


def image_name(pid: int) -> str:
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    handle = kernel32.OpenProcess(0x1000, False, pid)
    if not handle:
        return ""
    try:
        size = wintypes.DWORD(1024)
        buffer = ctypes.create_unicode_buffer(1024)
        kernel32.QueryFullProcessImageNameW(wintypes.HANDLE(handle), 0, buffer, ctypes.byref(size))
        return os.path.basename(buffer.value).lower()
    finally:
        kernel32.CloseHandle(wintypes.HANDLE(handle))


def wait_for(predicate, timeout=20.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.1)
    raise AssertionError("condition not reached")


def test_catalog_and_shell_detection(terminal):
    report = terminal.report()
    assert report["id"] == "windows_terminal" and report["type"] == "native"
    assert {tool["name"] for tool in report["tools"]} == {
        "shell_list", "shell_run", "shell_start", "shell_status", "shell_logs", "shell_input", "shell_cancel"}
    assert all(tool["available"] for tool in report["tools"])
    result, _ = call(terminal, "shell_list", {})
    shells = {shell["id"]: shell for shell in result["shells"]}
    assert {"powershell", "cmd"} <= shells.keys()
    if "bash" in shells:
        assert "system32" not in shells["bash"]["path"].lower()  # never WSL's launcher
    assert result["jobs"] == []


def test_cmd_echo_and_exit_code(terminal, tmp_path):
    result, _ = call(terminal, "shell_run", {"shell": "cmd", "command": "echo hello from cmd & exit /b 3",
                                            "cwd": str(tmp_path)})
    assert result["exit_code"] == 3 and not result["timed_out"]
    assert "hello from cmd" in result["stdout"] and result["cwd"] == str(tmp_path)
    assert result["job_id"].startswith("job_") and result["duration_ms"] >= 0
    listed, _ = call(terminal, "shell_list", {})
    assert [job["state"] for job in listed["jobs"]] == ["exited"]


def test_powershell_unicode_stderr_env_and_stdin(terminal):
    result, _ = call(terminal, "shell_run", {"shell": "powershell", "timeout_s": 60, "env": {"CINDRO_TEST": "vérifié"},
        "command": "Write-Output 'héllo ✓ 日本'; Write-Output $env:CINDRO_TEST; [Console]::Error.WriteLine('to stderr'); "
                   "$line = [Console]::In.ReadLine(); Write-Output \"read:$line\"; exit 7",
        "stdin": "piped ïnput\n"})
    assert result["exit_code"] == 7
    assert "héllo ✓ 日本" in result["stdout"] and "vérifié" in result["stdout"]
    assert "read:piped ïnput" in result["stdout"]
    assert "to stderr" in result["stderr"] and not result["stdout_truncated"]


def test_timeout_kills_the_whole_tree(terminal):
    names: dict[int, str] = {}

    async def scenario():
        policy = terminal.test_policy
        auth = {"operation_expires": int(time.time() * 1000) + 30000, "bot_id": "bot-a", "session_id": "s",
                "operation_id": "act_" + secrets.token_hex(18),
                "args": {"environment": "windows_terminal", "tool": "shell_run", "local_permission_revision": policy.revision,
                         "arguments": {"shell": "powershell", "timeout_s": 8, "command":
                             "powershell -NoProfile -c \"Start-Process ping -ArgumentList '-n','100','127.0.0.1' -NoNewWindow; Start-Sleep 100\""}}}
        task = asyncio.create_task(terminal.invoke(auth, None))
        while not task.done():
            for job in list(terminal.jobs.values()):
                if job.job is not None:
                    try:
                        for pid in job_pids(job.job):
                            names[pid] = names.get(pid) or image_name(pid)  # while it is still alive
                    except Exception:
                        pass
            await asyncio.sleep(0.2)
        return await task

    result = asyncio.run(scenario())
    assert result["timed_out"] and result["exit_code"] is None
    seen = set(names)
    assert "ping.exe" in names.values(), names
    assert sum(name == "powershell.exe" for name in names.values()) >= 2, names
    time.sleep(0.5)
    assert not [pid for pid in seen if process_alive(pid)], names
    status, _ = call(terminal, "shell_status", {"job_id": result["job_id"]})
    assert status["state"] == "cancelled" and status["exit_code"] is None


def test_programs_left_running_by_a_normal_exit_are_released(terminal):
    result, _ = call(terminal, "shell_run", {"shell": "powershell", "timeout_s": 60, "command":
        "$p = Start-Process ping -ArgumentList '-n','30','127.0.0.1' -WindowStyle Hidden -PassThru; Write-Output $p.Id"})
    pid = int(result["stdout"].strip().splitlines()[-1])
    try:
        assert result["exit_code"] == 0 and process_alive(pid)  # a launched app is not killed with the shell
    finally:
        subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)


def test_background_job_streams_logs_by_offset(terminal):
    started, _ = call(terminal, "shell_start", {"shell": "cmd", "name": "counter",
        "command": "for /L %i in (1,1,5) do @(echo line%i & ping -n 2 127.0.0.1 >nul)"})
    job_id = started["job_id"]
    assert started["pid"] > 0
    offset, chunks, reads = 0, [], 0
    while True:
        logs, _ = call(terminal, "shell_logs", {"job_id": job_id, "offset": offset, "max_bytes": 8})
        assert logs["offset"] == offset and logs["next_offset"] >= offset
        chunks.append(logs["data"])
        offset = logs["next_offset"]
        reads += 1
        if logs["eof"]:
            break
        time.sleep(0.05)
    text = "".join(chunks)
    assert [line.strip() for line in text.splitlines() if line.strip()] == [f"line{i}" for i in range(1, 6)]
    assert reads > 5  # really incremental, not one final read
    status, _ = call(terminal, "shell_status", {"job_id": job_id, "wait_s": 10})
    assert status["state"] == "exited" and status["exit_code"] == 0
    whole, _ = call(terminal, "shell_logs", {"job_id": job_id})
    assert whole["data"] == text and whole["eof"]


def test_interactive_cmd_session_input_and_cancel(terminal):
    started, _ = call(terminal, "shell_start", {"shell": "cmd", "command": "", "interactive": True})
    job_id = started["job_id"]
    written, _ = call(terminal, "shell_input", {"job_id": job_id, "text": "echo marker-%COMPUTERNAME%-done\r\n"})
    assert written["written"] > 0
    expected = f"marker-{os.environ['COMPUTERNAME']}-done"
    wait_for(lambda: expected in call(terminal, "shell_logs", {"job_id": job_id})[0]["data"])
    tree = job_pids(terminal.jobs[job_id].job)
    cancelled, _ = call(terminal, "shell_cancel", {"job_id": job_id, "force": True})
    assert cancelled == {"job_id": job_id, "cancelled": True, "state": "cancelled"}
    assert not [pid for pid in tree if process_alive(pid)]
    refused, _ = call(terminal, "shell_input", {"job_id": job_id, "text": "echo late\r\n"})
    assert refused["error"]["code"] == "invalid_request"


def test_interactive_powershell_session(terminal):
    started, _ = call(terminal, "shell_start", {"shell": "powershell", "command": "", "interactive": True})
    job_id = started["job_id"]
    call(terminal, "shell_input", {"job_id": job_id, "text": "Write-Output ('ab' + 'cd' + 'é')\n"})
    wait_for(lambda: "abcdé" in call(terminal, "shell_logs", {"job_id": job_id})[0]["data"])
    call(terminal, "shell_input", {"job_id": job_id, "text": "exit 5\n", "close_stdin": True})
    status, _ = call(terminal, "shell_status", {"job_id": job_id, "wait_s": 20})
    assert status["state"] == "exited" and status["exit_code"] == 5


def test_protocol_cancel_kills_inflight_run(terminal):
    async def scenario():
        auth = {"operation_expires": int(time.time() * 1000) + 30000, "bot_id": "bot-a", "session_id": "s",
                "operation_id": "act_" + secrets.token_hex(18),
                "args": {"environment": "windows_terminal", "tool": "shell_run", "local_permission_revision": 1,
                         "arguments": {"shell": "cmd", "command": "ping -n 100 127.0.0.1", "timeout_s": 120}}}
        task = asyncio.create_task(terminal.invoke(auth, None))
        while auth["operation_id"] not in terminal.inflight:
            await asyncio.sleep(0.05)
        job = terminal.inflight[auth["operation_id"]]
        pids = await asyncio.to_thread(wait_for, lambda: len(job_pids(job.job)) >= 2 and job_pids(job.job))
        assert await terminal.cancel(auth) is True
        result = await task
        return pids, result

    pids, result = asyncio.run(scenario())
    assert result["exit_code"] is None and not result["timed_out"]
    assert not [pid for pid in pids if process_alive(pid)]


def test_revision_mismatch_and_withdrawal_are_refused(terminal):
    with pytest.raises(PermissionError):
        call(terminal, "shell_run", {"shell": "cmd", "command": "echo should-not-run"}, revision=2)
    assert terminal.jobs == {}
    started, _ = call(terminal, "shell_start", {"shell": "cmd", "command": "ping -n 100 127.0.0.1"})
    job = terminal.jobs[started["job_id"]]
    terminal.test_policy.enabled = False
    with pytest.raises(PermissionError):
        call(terminal, "shell_list", {})
    report = terminal.report()  # heartbeat sees the withdrawal and ends running jobs
    assert not any(tool["available"] for tool in report["tools"])
    assert job.done.wait(15) and job.state == "cancelled"
    terminal.test_policy.enabled, terminal.test_policy.revision = True, 3
    with pytest.raises(PermissionError):
        call(terminal, "shell_status", {"job_id": job.id}, revision=1)


def test_revision_change_during_run_stops_it(terminal):
    async def scenario():
        auth = {"operation_expires": int(time.time() * 1000) + 30000, "bot_id": "bot-a", "session_id": "s",
                "operation_id": "act_" + secrets.token_hex(18),
                "args": {"environment": "windows_terminal", "tool": "shell_run", "local_permission_revision": 1,
                         "arguments": {"shell": "cmd", "command": "ping -n 100 127.0.0.1"}}}
        task = asyncio.create_task(terminal.invoke(auth, None))
        while auth["operation_id"] not in terminal.inflight:
            await asyncio.sleep(0.05)
        job = terminal.inflight[auth["operation_id"]]
        terminal.test_policy.revision = 2
        with pytest.raises(PermissionError):
            await task
        return job

    job = asyncio.run(scenario())
    assert job.state == "cancelled" and not process_alive(job.pid, job.created)


def test_jobs_are_private_to_their_bot_and_validated(terminal, tmp_path):
    started, _ = call(terminal, "shell_start", {"shell": "cmd", "command": "ping -n 100 127.0.0.1"})
    other, _ = call(terminal, "shell_status", {"job_id": started["job_id"]}, bot="bot-b")
    assert other["error"]["code"] == "invalid_request"
    assert call(terminal, "shell_list", {}, bot="bot-b")[0]["jobs"] == []
    for arguments in ({"shell": "cmd", "command": "echo x", "cwd": "relative"},
                      {"shell": "cmd", "command": "echo x", "cwd": str(tmp_path / "missing")},
                      {"shell": "cmd", "command": "x" * (32 * 1024)},
                      {"shell": "cmd", "command": "echo x", "env": {"A=B": "c"}},
                      {"shell": "cmd", "command": "echo x", "env": {f"V{i}": "x" for i in range(33)}},
                      {"shell": "cmd", "command": "echo x", "timeout_s": 901},
                      {"shell": "fish", "command": "echo x"},
                      {"shell": "cmd", "command": "echo x", "elevated": True},
                      {"shell": "cmd", "command": "echo x", "unexpected": 1}):
        result, _ = call(terminal, "shell_run", arguments)
        assert result["error"]["code"] == "invalid_request", arguments
    call(terminal, "shell_cancel", {"job_id": started["job_id"]})


def test_running_job_limit(terminal):
    for _ in range(terminal_module.MAX_RUNNING):
        call(terminal, "shell_start", {"shell": "cmd", "command": "ping -n 100 127.0.0.1"})
    refused, _ = call(terminal, "shell_start", {"shell": "cmd", "command": "ping -n 100 127.0.0.1"})
    assert "At most" in refused["error"]["message"]


def test_restart_marks_lost_jobs_interrupted_and_never_reruns(tmp_path):
    root = tmp_path / "terminal"
    root.mkdir()
    finished = subprocess.Popen(["cmd.exe", "/c", "exit 0"], creationflags=0x08000000)
    finished.wait()
    survivor = subprocess.Popen(["ping", "-n", "100", "127.0.0.1"], stdout=subprocess.DEVNULL, creationflags=0x08000000)
    created = terminal_module._process_times(int(survivor._handle))
    marker = tmp_path / "rerun-marker.txt"
    common = {"shell": "cmd", "state": "running", "exit_code": None, "started": 1, "bot": "bot-a",
              "interactive": False, "elevated": False, "foreground": False, "log_base": 0}
    (root / "jobs.json").write_text(json.dumps({"jobs": [
        common | {"id": "job_" + "1" * 16, "pid": finished.pid, "created": 1, "preview": f"echo x > {marker}"},
        common | {"id": "job_" + "2" * 16, "pid": survivor.pid, "created": created, "preview": "ping"},
        common | {"id": "job_" + "3" * 16, "state": "exited", "exit_code": 0, "pid": 1, "preview": "done"}]}))
    policy = Policy()
    provider = WindowsTerminal(policy, lambda: False, root, reconcile=True)
    provider.test_policy = policy
    try:
        lost, _ = call(provider, "shell_status", {"job_id": "job_" + "1" * 16})
        assert lost["state"] == "interrupted" and lost["exit_code"] is None and lost["note"] == INTERRUPTED_NOTE
        assert not marker.exists()
        alive, _ = call(provider, "shell_status", {"job_id": "job_" + "2" * 16})
        assert alive["state"] == "running"
        stopped, _ = call(provider, "shell_cancel", {"job_id": "job_" + "2" * 16})
        assert stopped["cancelled"] and stopped["state"] == "cancelled"
        assert survivor.wait(10) is not None
        saved = {job["id"]: job for job in json.loads((root / "jobs.json").read_text())["jobs"]}
        assert saved["job_" + "1" * 16]["state"] == "interrupted"
        assert saved["job_" + "3" * 16]["state"] == "exited"
    finally:
        if survivor.poll() is None:
            survivor.kill()
        provider.close()


def test_elevated_runner_captures_output_exit_and_cancel(terminal):
    """Exercise the elevated wrapper end to end, minus the UAC prompt itself."""
    launched = []

    def runner(executable, parameters):
        process = subprocess.Popen(f'"{executable}" {parameters}', creationflags=0x08000000)
        launched.append(process)
        return process._handle

    terminal.runner = runner
    terminal.test_policy.elevation = True
    result, _ = call(terminal, "shell_run", {"shell": "cmd", "command": "echo elevated-ok & exit /b 4",
                                            "elevated": True, "timeout_s": 60})
    assert result["exit_code"] == 4 and result["elevated"] and "elevated-ok" in result["stdout"]
    assert "--terminal-elevated-runner" in launched[0].args
    started, _ = call(terminal, "shell_start", {"shell": "cmd", "command": "ping -n 100 127.0.0.1", "elevated": True})
    wait_for(lambda: "127.0.0.1" in call(terminal, "shell_logs", {"job_id": started["job_id"]})[0]["data"])
    cancelled, _ = call(terminal, "shell_cancel", {"job_id": started["job_id"]})
    assert cancelled["cancelled"] and cancelled["state"] == "cancelled"
    refused, _ = call(terminal, "shell_start", {"shell": "cmd", "command": "", "interactive": True, "elevated": True})
    assert refused["error"]["code"] == "invalid_request"


def test_git_bash_and_wsl_when_installed(terminal, tmp_path):
    shells = terminal.shells()
    if "bash" not in shells and "wsl" not in shells:
        pytest.skip("Neither Git Bash nor a WSL distribution is installed")
    for shell in ("bash", "wsl"):
        if shell not in shells:
            continue
        result, _ = call(terminal, "shell_run", {"shell": shell, "cwd": str(tmp_path), "timeout_s": 120,
                                                "command": "echo \"answer=$((6*7))\"; echo \"dir=$(basename \"$PWD\")\"; exit 2"})
        assert result["exit_code"] == 2, result
        assert "answer=42" in result["stdout"] and f"dir={tmp_path.name}" in result["stdout"], result
