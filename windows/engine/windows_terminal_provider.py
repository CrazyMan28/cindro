"""Structured shell execution on the user's physical Windows PC.

Exposes PowerShell, CMD, Git Bash and WSL through the signed device-provider
protocol as the native ``windows_terminal`` environment. Every process tree is
spawned suspended, placed in a kill-on-close Job Object and only then resumed,
so cancellation, timeouts and provider exit end descendants too. Elevation is
only ever requested through a real UAC prompt (ShellExecuteEx "runas"), and
only when the local ``terminal_elevation`` setting allows it; the provider
itself never runs elevated. Nothing is retried or re-run automatically.
"""
from __future__ import annotations

import asyncio
import base64
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time

ENVIRONMENT = "windows_terminal"
SHELLS = ("powershell", "pwsh", "cmd", "bash", "wsl")
# One Windows environment variable carries the command to PowerShell/bash, so
# stay within its 32767-character limit (and therefore within 32 KiB).
MAX_COMMAND_BYTES = 32 * 1024 - 1
MAX_ELEVATED_COMMAND_BYTES = 8 * 1024  # the elevated runner's own command line carries it
MAX_RUNNING = 8
KEEP_FINISHED = 50
STREAM_TAIL = 64 * 1024
LOG_CAP = 8 * 1024 * 1024
LOG_KEEP = 6 * 1024 * 1024
RESULT_LIMIT = 170_000  # the protocol drops results above 180 000 JSON bytes
INTERRUPTED_NOTE = "provider restarted; outcome unknown — inspect before retrying"
_COMMAND_VARIABLE = "CINDRO_SHELL_COMMAND"
_ENV_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_().]{0,255}")
_CREATE_SUSPENDED = 0x00000004
_CREATE_NEW_PROCESS_GROUP = 0x00000200
_CREATE_NO_WINDOW = 0x08000000
_STILL_ACTIVE = 259
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
_SYNCHRONIZE = 0x00100000
_ERROR_CANCELLED = 1223
_PS_PREFIX = ("[Console]::InputEncoding=[Text.Encoding]::UTF8; [Console]::OutputEncoding=[Text.Encoding]::UTF8; "
              "$OutputEncoding=[Text.Encoding]::UTF8; $global:LASTEXITCODE=0; ")
_PS_RUN = (_PS_PREFIX + "Invoke-Expression $env:" + _COMMAND_VARIABLE + "; $cindroOk=$?; "
           "if ($global:LASTEXITCODE) { exit $global:LASTEXITCODE }; if (-not $cindroOk) { exit 1 }")
_BASH_RUN = f'eval "${_COMMAND_VARIABLE}"'
# `-Command -` decodes stdin with the OEM code page fixed at startup, so an
# interactive PowerShell session reads UTF-8 itself and runs each complete
# statement (multi-line input is accumulated until the parser accepts it).
_PS_SESSION = _PS_PREFIX + r"""
$cindroIn = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false))
$cindroBuffer = ''
while ($null -ne ($cindroLine = $cindroIn.ReadLine())) {
  $cindroBuffer += $cindroLine + "`n"; $cindroErrors = $null
  [void][Management.Automation.Language.Parser]::ParseInput($cindroBuffer, [ref]$null, [ref]$cindroErrors)
  if ($cindroErrors | Where-Object { $_.IncompleteInput }) { continue }
  try { Invoke-Expression $cindroBuffer } catch { [Console]::Error.WriteLine(($_ | Out-String)) }
  $cindroBuffer = ''
}
if ($global:LASTEXITCODE) { exit $global:LASTEXITCODE }
"""


class TerminalError(ValueError):
    """An argument or state problem reported to the caller before anything runs."""


def _schema(properties: dict, required: tuple = ()) -> dict:
    return {"type": "object", "properties": properties, "required": list(required), "additionalProperties": False}


_SHELL = {"type": "string", "enum": list(SHELLS)}
_ENV = {"type": "object", "additionalProperties": {"type": "string", "maxLength": 8192}, "maxProperties": 32}
_JOB = {"type": "string", "pattern": "^job_[0-9a-f]{16}$"}
_LAUNCH = {"shell": _SHELL, "command": {"type": "string", "maxLength": MAX_COMMAND_BYTES},
           "cwd": {"type": "string", "maxLength": 1024}, "env": _ENV}
_TOOLS = (
    ("shell_list", "List the shells installed on the user's Windows PC (Windows PowerShell, PowerShell 7, CMD, Git Bash, WSL) "
     "and this bot's terminal jobs.", _schema({})),
    ("shell_run", "Run one command in a shell on the user's physical Windows PC and wait for it (1-900 s, default 120). "
     "Returns exit_code, stdout and stderr tails. A timeout ends the whole process tree.",
     _schema(_LAUNCH | {"timeout_s": {"type": "integer", "minimum": 1, "maximum": 900},
                        "stdin": {"type": "string", "maxLength": 65536}, "elevated": {"type": "boolean"}},
             ("shell", "command"))),
    ("shell_start", "Start a background command, or with interactive=true a persistent shell session that reads commands "
     "from shell_input, on the user's physical Windows PC.",
     _schema(_LAUNCH | {"name": {"type": "string", "maxLength": 80}, "interactive": {"type": "boolean"},
                        "elevated": {"type": "boolean"}}, ("shell", "command"))),
    ("shell_status", "Check a terminal job; optionally wait up to 60 s for it to finish.",
     _schema({"job_id": _JOB, "wait_s": {"type": "number", "minimum": 0, "maximum": 60}}, ("job_id",))),
    ("shell_logs", "Read a terminal job's combined output incrementally from a byte offset.",
     _schema({"job_id": _JOB, "offset": {"type": "integer", "minimum": 0},
              "max_bytes": {"type": "integer", "minimum": 1, "maximum": 65536}}, ("job_id",))),
    ("shell_input", "Write text to a running terminal job's standard input; optionally close it.",
     _schema({"job_id": _JOB, "text": {"type": "string", "maxLength": 65536}, "close_stdin": {"type": "boolean"}},
             ("job_id", "text"))),
    ("shell_cancel", "Stop a terminal job and its whole process tree.",
     _schema({"job_id": _JOB, "force": {"type": "boolean"}}, ("job_id",))),
)
_READS = {"shell_list", "shell_status", "shell_logs"}


# --------------------------------------------------------------------------- Win32 helpers

def _kernel32():
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
    kernel32.GetProcessTimes.argtypes = (wintypes.HANDLE,) + (ctypes.POINTER(ctypes.c_ulonglong),) * 4
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel32.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.GetProcessId.argtypes = (wintypes.HANDLE,)
    kernel32.GetProcessId.restype = wintypes.DWORD
    return kernel32


def _process_times(handle) -> int:
    k = _kernel32()
    created, exited, kernel, user = (ctypes.c_ulonglong() for _ in range(4))
    if not k.GetProcessTimes(handle, ctypes.byref(created), ctypes.byref(exited), ctypes.byref(kernel), ctypes.byref(user)):
        return 0
    return created.value


def process_alive(pid: int, created: int = 0) -> bool:
    """True when ``pid`` is running and (if known) is the same process instance."""
    if not pid or sys.platform != "win32":
        return False
    k = _kernel32()
    handle = k.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return False
    try:
        code = wintypes.DWORD()
        if not k.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value != _STILL_ACTIVE:
            return False
        return not created or _process_times(handle) == created
    finally:
        k.CloseHandle(handle)


def _kill_on_close_job():
    import win32job

    job = win32job.CreateJobObject(None, "")
    info = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
    info["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, info)
    return job


def _release(job) -> None:
    """Close a job handle without ending the processes still assigned to it."""
    import win32job

    try:
        info = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
        info["BasicLimitInformation"]["LimitFlags"] &= ~win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, info)
        job.Close()
    except Exception:
        pass  # keep the handle (and kill-on-close) rather than leak a half-released job


def _job_active(job) -> int:
    import win32job

    return win32job.QueryInformationJobObject(job, win32job.JobObjectBasicAccountingInformation)["ActiveProcesses"]


def job_pids(job) -> list[int]:
    import win32job

    return list(win32job.QueryInformationJobObject(job, win32job.JobObjectBasicProcessIdList))


def _resume(handle) -> None:
    ntdll = ctypes.WinDLL("ntdll")
    ntdll.NtResumeProcess.argtypes = (wintypes.HANDLE,)
    if ntdll.NtResumeProcess(int(handle)) != 0:
        raise OSError("could not resume the shell process")


def _taskkill(pid: int) -> None:
    try:
        subprocess.run(["taskkill", "/PID", str(int(pid)), "/T", "/F"], stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=_CREATE_NO_WINDOW, timeout=15)
    except Exception:
        pass


# --------------------------------------------------------------------------- shells

def _git_bash_candidates() -> list[Path]:
    roots = []
    for variable in ("ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"):
        if os.environ.get(variable):
            roots.append(Path(os.environ[variable]) / "Git")
    if os.environ.get("LOCALAPPDATA"):
        roots.append(Path(os.environ["LOCALAPPDATA"]) / "Programs" / "Git")
    git = shutil.which("git.exe")
    if git:
        # <root>\cmd\git.exe, <root>\bin\git.exe or <root>\mingw64\bin\git.exe
        for parent in Path(git).resolve().parents[:3]:
            roots.append(parent)
    return [root / "bin" / "bash.exe" for root in roots]


def _wsl_has_distribution() -> bool:
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Lxss") as key:
            index = 0
            while True:
                try:
                    name = winreg.EnumKey(key, index)
                except OSError:
                    return False
                with winreg.OpenKey(key, name) as distro:
                    try:
                        if winreg.QueryValueEx(distro, "DistributionName")[0]:
                            return True
                    except OSError:
                        pass
                index += 1
    except OSError:
        return False


def detect_shells() -> dict[str, dict]:
    """Installed shells by stable id. WSL's System32 bash.exe is never Git Bash."""
    system = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"
    found: dict[str, dict] = {}

    def add(shell: str, label: str, path) -> None:
        if shell not in found and path and Path(path).is_file():
            found[shell] = {"id": shell, "label": label, "path": str(Path(path))}

    add("powershell", "Windows PowerShell 5.1", system / "WindowsPowerShell" / "v1.0" / "powershell.exe")
    pwsh = shutil.which("pwsh.exe")
    for candidate in ([pwsh] if pwsh else []) + [Path(os.environ.get(v, "")) / "PowerShell" / "7" / "pwsh.exe"
                                                   for v in ("ProgramFiles", "ProgramW6432") if os.environ.get(v)]:
        add("pwsh", "PowerShell 7", candidate)
    add("cmd", "Command Prompt", system / "cmd.exe")
    for candidate in _git_bash_candidates():
        try:
            if candidate.resolve().parent == system.resolve():
                continue
        except OSError:
            continue
        add("bash", "Git Bash", candidate)
    if (system / "wsl.exe").is_file() and _wsl_has_distribution():
        add("wsl", "WSL", system / "wsl.exe")
    return found


def shell_command(shell: str, path: str, interactive: bool) -> tuple[list[str] | str, dict, bytes]:
    """Return (argv, extra environment, initial stdin bytes) for a shell.

    The user's command travels in an environment variable for PowerShell and
    bash, which avoids every layer of command-line re-quoting. CMD receives it
    verbatim after ``/d /s /c`` (``/s`` strips only the outer quotes).
    """
    extra = {"CHERE_INVOKING": "1"} if shell in ("bash", "wsl") else {}
    if shell in ("powershell", "pwsh"):
        base = [path, "-NoProfile", "-NoLogo", "-ExecutionPolicy", "Bypass"]
        if interactive:
            encoded = base64.b64encode(_PS_SESSION.encode("utf-16-le")).decode("ascii")
            return base + ["-NonInteractive", "-EncodedCommand", encoded], extra, b""
        return base + ["-NonInteractive", "-Command", _PS_RUN], extra, b""
    if shell == "cmd":
        if interactive:
            return f'"{path}" /d /q', extra, b"chcp 65001>nul\r\n"
        return None, extra, b""  # built by the caller around the verbatim command
    if shell == "bash":
        return ([path, "-l", "-s"] if interactive else [path, "-lc", _BASH_RUN]), extra, b""
    if shell == "wsl":
        extra["WSLENV"] = _COMMAND_VARIABLE
        return ([path, "-e", "bash", "-l", "-s"] if interactive else [path, "-e", "bash", "-lc", _BASH_RUN]), extra, b""
    raise TerminalError("Choose an installed shell from shell_list")


# --------------------------------------------------------------------------- output

class _Tail:
    """Keep the last ``limit`` bytes of a stream."""

    def __init__(self, limit: int = STREAM_TAIL):
        self.limit, self.data, self.truncated = limit, bytearray(), False

    def add(self, chunk: bytes) -> None:
        self.data += chunk
        if len(self.data) > self.limit:
            del self.data[:len(self.data) - self.limit]
            self.truncated = True


class _Log:
    """Combined output file with an absolute-offset view; the head is trimmed past the cap."""

    def __init__(self, path: Path, base: int = 0, create: bool = True):
        self.path, self.base, self.lock = path, base, threading.Lock()
        self.stream = path.open("ab") if create else None

    @property
    def end(self) -> int:
        try:
            return self.base + self.path.stat().st_size
        except OSError:
            return self.base

    def write(self, chunk: bytes) -> None:
        with self.lock:
            if self.stream is None:
                return
            self.stream.write(chunk)
            self.stream.flush()
            if self.stream.tell() > LOG_CAP:
                self._trim()

    def _trim(self) -> None:
        reopen = self.stream is not None
        if reopen:
            self.stream.close()
        try:
            with self.path.open("r+b") as stream:
                size = stream.seek(0, 2)
                if size > LOG_CAP:
                    stream.seek(size - LOG_KEEP)
                    tail = stream.read()
                    stream.seek(0)
                    stream.write(tail)
                    stream.truncate()
                    self.base += size - len(tail)
        except OSError:
            pass
        if reopen:
            self.stream = self.path.open("ab")

    def trim(self) -> None:
        with self.lock:
            self._trim()

    def close(self) -> None:
        with self.lock:
            if self.stream is not None:
                self.stream.close()
                self.stream = None

    def read(self, offset: int, limit: int, final: bool) -> tuple[bytes, int, bool]:
        """Return (data, start offset actually used, more data was skipped)."""
        with self.lock:
            skipped = offset < self.base
            start = max(offset, self.base)
            try:
                with self.path.open("rb") as stream:
                    stream.seek(start - self.base)
                    data = stream.read(limit)
            except OSError:
                data = b""
        if not final or len(data) == limit:
            data = _complete_utf8(data)
        return data, start, skipped


def _complete_utf8(data: bytes) -> bytes:
    """Drop a trailing partial UTF-8 sequence so the next read starts on a boundary."""
    for back in range(1, min(4, len(data)) + 1):
        byte = data[-back]
        if byte & 0xC0 == 0x80:
            continue
        if byte & 0x80 == 0:
            return data
        need = 2 if byte & 0xE0 == 0xC0 else 3 if byte & 0xF0 == 0xE0 else 4 if byte & 0xF8 == 0xF0 else 1
        return data if back >= need else data[:-back]
    return data


def _text(data: bytes) -> str:
    return data.decode("utf-8", errors="replace")


def _size(value) -> int:
    return len(json.dumps(value, allow_nan=False).encode())


# --------------------------------------------------------------------------- jobs

class _Job:
    PERSISTED = ("id", "shell", "preview", "name", "cwd", "state", "exit_code", "started", "ended", "pid", "created",
                 "bot", "session", "interactive", "elevated", "foreground", "note", "log_base")

    def __init__(self, **values):
        for key in self.PERSISTED:
            setattr(self, key, values.get(key))
        self.log_base = self.log_base or 0
        self.proc = None
        self.job = None
        self.process = None  # elevated runner handle
        self.log: _Log | None = None
        self.out = self.err = None
        self.readers: list[threading.Thread] = []
        self.done = threading.Event()
        self.stdin_lock = threading.Lock()
        self.cancel_requested = False
        self.timed_out = False

    def record(self) -> dict:
        if self.log is not None:
            self.log_base = self.log.base
        return {key: getattr(self, key) for key in self.PERSISTED}

    def public(self) -> dict:
        return {"id": self.id, "shell": self.shell, "name": self.name or "", "command": self.preview, "state": self.state,
                "exit_code": self.exit_code, "started": self.started, "pid": self.pid,
                "interactive": bool(self.interactive), "elevated": bool(self.elevated),
                **({"note": self.note} if self.note else {})}

    def runtime_ms(self) -> int:
        return int(((self.ended or time.time() * 1000)) - self.started) if self.started else 0


class WindowsTerminal:
    def __init__(self, policy, elevation, root: Path, reconcile: bool = False):
        """``policy`` returns (lend_terminal available, revision); ``elevation`` returns the local UAC opt-in."""
        self.policy = policy
        self.elevation = elevation
        self.root = Path(root)
        self.jobs: dict[str, _Job] = {}
        self.lock = threading.RLock()
        self.inflight: dict[str, _Job] = {}
        self.runner = None  # override the elevated-runner launcher in tests
        self._shells: tuple[float, dict] | None = None
        if reconcile:
            self.reconcile()

    # ----------------------------------------------------------- catalog
    def report(self) -> dict:
        available, revision = self.policy()
        if not available:
            self._withdraw()
        tools = [{"name": name, "description": description, "schemaVersion": 1, "inputSchema": schema,
                  "outputSchema": {"type": "object"}, "permissions": ["terminal.execute"], "available": available,
                  "constraints": ["Runs on the user's physical Windows PC with the user's own rights.",
                                  "Administrator elevation needs the local opt-in and a real UAC approval on that PC."]}
                 for name, description, schema in _TOOLS]
        return {"id": ENVIRONMENT, "type": "native", "permission_revision": revision, "tools": tools}

    def shells(self) -> dict:
        now = time.monotonic()
        if self._shells is None or now - self._shells[0] > 30:
            self._shells = (now, detect_shells())
        return self._shells[1]

    # ----------------------------------------------------------- persistence
    @property
    def index(self) -> Path:
        return self.root / "jobs.json"

    def _save(self) -> None:
        with self.lock:
            records = [job.record() for job in self.jobs.values()]
        try:
            self.root.mkdir(parents=True, exist_ok=True)
            temporary = self.index.with_suffix(".new")
            temporary.write_text(json.dumps({"jobs": records}), encoding="utf-8")
            os.replace(temporary, self.index)
        except OSError:
            pass

    def reconcile(self) -> None:
        """Mark jobs that died with an earlier provider as interrupted; never re-run them."""
        try:
            records = json.loads(self.index.read_text(encoding="utf-8")).get("jobs", [])
        except (OSError, ValueError, AttributeError):
            records = []
        for record in records if isinstance(records, list) else []:
            if not isinstance(record, dict) or not isinstance(record.get("id"), str):
                continue
            job = _Job(**{key: record.get(key) for key in _Job.PERSISTED})
            if job.state == "running":
                exit_file = self.root / f"{job.id}.exit"
                if job.elevated and exit_file.is_file():
                    self._elevated_outcome(job)
                elif process_alive(job.pid or 0, job.created or 0):
                    job.note = "provider restarted; output capture and input stopped"
                    if job.elevated:
                        threading.Thread(target=self._watch_elevated, args=(job,), daemon=True).start()
                    else:
                        threading.Thread(target=self._watch_orphan, args=(job,), daemon=True).start()
                else:
                    job.state, job.exit_code, job.note = "interrupted", None, INTERRUPTED_NOTE
                    job.ended = job.ended or int(time.time() * 1000)
                    job.done.set()
            else:
                job.done.set()
            self.jobs[job.id] = job
        self._prune()
        self._save()

    def _prune(self) -> None:
        with self.lock:
            finished = sorted((job for job in self.jobs.values() if job.state not in ("running", "starting")),
                              key=lambda job: job.ended or job.started or 0)
            for job in finished[:max(0, len(finished) - KEEP_FINISHED)]:
                self.jobs.pop(job.id, None)
                for suffix in (".log", ".exit", ".cancel"):
                    try:
                        (self.root / f"{job.id}{suffix}").unlink(missing_ok=True)
                    except OSError:
                        pass

    # ----------------------------------------------------------- invocation
    async def invoke(self, auth: dict, progress) -> dict:
        call = auth["args"]
        binding = (True, call["local_permission_revision"])

        def check():
            if self.policy() != binding:
                raise PermissionError("The local Windows terminal grant is no longer current")

        check()
        # The signed request bounds when a call may start, not how long it runs.
        if auth["operation_expires"] <= int(time.time() * 1000):
            raise PermissionError("The signed terminal request expired")
        if call["environment"] != ENVIRONMENT:
            raise PermissionError("Choose the Windows terminal environment")
        name, args = call["tool"], call["arguments"]
        if not isinstance(args, dict):
            raise ValueError("invalid terminal arguments")
        owner = str(auth.get("bot_id", ""))
        try:
            if name == "shell_list":
                _keys(args, set())
                shells = await asyncio.to_thread(self.shells)
                check()
                with self.lock:
                    jobs = [job.public() for job in self.jobs.values() if job.bot == owner]
                return _fit_list({"shells": [{"id": s["id"], "label": s["label"], "path": s["path"]} for s in shells.values()],
                                  "jobs": jobs})
            if name == "shell_run":
                return await self._run(auth, args, owner, check)
            if name == "shell_start":
                job = await self._start(auth, args, owner, check, foreground=False)
                try:
                    check()
                except PermissionError:
                    await asyncio.to_thread(self.stop, job, True)
                    raise
                return {"job_id": job.id, "pid": job.pid}
            if name == "shell_status":
                _keys(args, {"job_id"}, {"wait_s"})
                job = self._owned(args["job_id"], owner)
                wait = args.get("wait_s", 0)
                if type(wait) not in (int, float) or not 0 <= wait <= 60:
                    raise TerminalError("wait_s must be between 0 and 60")
                deadline = time.monotonic() + wait
                while not job.done.is_set() and time.monotonic() < deadline:
                    await asyncio.sleep(0.1)
                    check()
                return {"job_id": job.id, "state": job.state, "exit_code": job.exit_code, "runtime_ms": job.runtime_ms(),
                        **({"note": job.note} if job.note else {})}
            if name == "shell_logs":
                _keys(args, {"job_id"}, {"offset", "max_bytes"})
                job = self._owned(args["job_id"], owner)
                offset, limit = args.get("offset", 0), args.get("max_bytes", 65536)
                if type(offset) is not int or offset < 0 or type(limit) is not int or not 0 < limit <= 65536:
                    raise TerminalError("offset must be >= 0 and max_bytes 1..65536")
                result = await asyncio.to_thread(self._logs, job, offset, limit)
                check()
                return result
            if name == "shell_input":
                _keys(args, {"job_id", "text"}, {"close_stdin"})
                job = self._owned(args["job_id"], owner)
                text, close = args["text"], args.get("close_stdin", False)
                if not isinstance(text, str) or len(text) > 65536 or type(close) is not bool:
                    raise TerminalError("text must be a string of at most 65536 characters")
                written = await asyncio.to_thread(self._input, job, text.encode("utf-8"), close)
                check()
                return {"job_id": job.id, "written": written, "stdin_closed": close, "state": job.state}
            if name == "shell_cancel":
                _keys(args, {"job_id"}, {"force"})
                job = self._owned(args["job_id"], owner)
                force = args.get("force", False)
                if type(force) is not bool:
                    raise TerminalError("force must be a boolean")
                cancelled = await asyncio.to_thread(self.stop, job, force)
                return {"job_id": job.id, "cancelled": cancelled, "state": job.state}
        except TerminalError as error:
            return {"error": {"code": "invalid_request", "message": str(error)}}
        raise ValueError("unsupported Windows terminal operation")

    def _owned(self, job_id, owner: str) -> _Job:
        with self.lock:
            job = self.jobs.get(job_id) if isinstance(job_id, str) else None
        if job is None or job.bot != owner:
            raise TerminalError("Unknown job_id for this bot; call shell_list")
        return job

    def _launch_args(self, args: dict, allowed: set) -> dict:
        _keys(args, {"shell", "command"}, allowed)
        shell, command = args["shell"], args["command"]
        if shell not in SHELLS:
            raise TerminalError("Choose one of: " + ", ".join(SHELLS))
        if not isinstance(command, str) or "\x00" in command or len(command.encode("utf-8")) > MAX_COMMAND_BYTES:
            raise TerminalError("command must be text of at most 32 KiB without NUL characters")
        cwd = args.get("cwd") or os.environ.get("USERPROFILE") or str(Path.home())
        if (not isinstance(cwd, str) or "\x00" in cwd or not os.path.isabs(cwd) or not os.path.isdir(cwd) or
                not (len(cwd) > 2 and cwd[1] == ":" or cwd.startswith("\\\\"))):
            raise TerminalError("cwd must be an existing absolute directory")
        env = args.get("env", {})
        if (not isinstance(env, dict) or len(env) > 32 or any(
                not isinstance(k, str) or not isinstance(v, str) or not _ENV_NAME.fullmatch(k) or len(v) > 8192 or
                "\x00" in v or k.upper() in (_COMMAND_VARIABLE, "WSLENV") for k, v in env.items())):
            raise TerminalError("env must map at most 32 variable names to string values")
        elevated = args.get("elevated", False)
        if type(elevated) is not bool:
            raise TerminalError("elevated must be a boolean")
        installed = self.shells()
        if shell not in installed:
            raise TerminalError(f"{shell} is not installed on this PC; call shell_list")
        return {"shell": shell, "path": installed[shell]["path"], "command": command, "cwd": os.path.normpath(cwd),
                "env": env, "elevated": elevated}

    def _environment(self, extra: dict, launch: dict) -> dict:
        env = {k: v for k, v in os.environ.items()
               if k.upper() not in ("PYTHONPATH", "PYTHONHOME") and not k.upper().startswith(("_MEI", "_PYI"))}
        env.update(launch["env"])
        env.update(extra)
        env[_COMMAND_VARIABLE] = launch["command"]
        if "WSLENV" in extra:
            env["WSLENV"] = _wslenv(extra, launch, os.environ.get("WSLENV", ""))
        return env

    async def _start(self, auth: dict, args: dict, owner: str, check, foreground: bool, stdin: bytes | None = None) -> _Job:
        allowed = {"cwd", "env", "elevated"} | ({"timeout_s", "stdin"} if foreground else {"name", "interactive"})
        launch = await asyncio.to_thread(self._launch_args, args, allowed)
        check()  # nothing has run yet; refuse if the local grant changed meanwhile
        name, interactive = args.get("name", ""), args.get("interactive", False)
        if not isinstance(name, str) or len(name) > 80 or "\x00" in name or type(interactive) is not bool:
            raise TerminalError("name must be short text and interactive a boolean")
        if not interactive and not launch["command"].strip():
            raise TerminalError("command must not be empty")
        if launch["elevated"]:
            if not self.elevation():
                raise TerminalError("Administrator requests are off on this PC. The user can allow them in "
                                    "Settings → This computer → Terminal.")
            if interactive or stdin:
                raise TerminalError("Elevated commands cannot take standard input")
            if len(launch["command"].encode("utf-8")) > MAX_ELEVATED_COMMAND_BYTES:
                raise TerminalError("Elevated commands are limited to 8 KiB")
        with self.lock:
            if sum(job.state in ("running", "starting") for job in self.jobs.values()) >= MAX_RUNNING:
                raise TerminalError(f"At most {MAX_RUNNING} terminal jobs may run at once; cancel one first")
            job = _Job(id="job_" + secrets.token_hex(8), shell=launch["shell"], name=name, cwd=launch["cwd"],
                       preview=" ".join(launch["command"].split())[:200], state="starting", exit_code=None,
                       started=int(time.time() * 1000), bot=owner, session=str(auth.get("session_id", "")),
                       interactive=interactive, elevated=launch["elevated"], foreground=foreground)
            self.jobs[job.id] = job
        self.root.mkdir(parents=True, exist_ok=True)
        spawn = asyncio.ensure_future(asyncio.to_thread(self._spawn_elevated, job, launch) if launch["elevated"] else
                                      asyncio.to_thread(self._spawn, job, launch, interactive, foreground, stdin))
        try:
            await asyncio.shield(spawn)
        except asyncio.CancelledError:
            # The worker thread cannot be interrupted: let it finish creating the
            # process, then end that tree instead of leaving it untracked.
            try:
                await spawn
            except BaseException:
                pass
            if job.state == "running":
                await asyncio.to_thread(self.stop, job, True)
            else:
                with self.lock:
                    self.jobs.pop(job.id, None)
            raise
        except BaseException:
            with self.lock:
                self.jobs.pop(job.id, None)
            raise
        self._prune()
        self._save()
        return job

    # ----------------------------------------------------------- spawning
    def _spawn(self, job: _Job, launch: dict, interactive: bool, foreground: bool, stdin: bytes | None) -> None:
        argv, extra, preamble = shell_command(launch["shell"], launch["path"], interactive)
        if argv is None:  # cmd: the command follows /c verbatim
            argv = f'"{launch["path"]}" /d /s /c "{launch["command"]}"'
        env = self._environment(extra, launch)
        job.log = _Log(self.root / f"{job.id}.log")
        try:
            assignable = True
            try:
                job.job = _kill_on_close_job()
            except Exception:
                assignable = False
            flags = _CREATE_NO_WINDOW | _CREATE_NEW_PROCESS_GROUP | (_CREATE_SUSPENDED if assignable else 0)
            wants_stdin = interactive or stdin is not None
            job.proc = subprocess.Popen(argv, cwd=launch["cwd"], env=env, creationflags=flags,
                                        stdin=subprocess.PIPE if wants_stdin else subprocess.DEVNULL,
                                        stdout=subprocess.PIPE, stderr=subprocess.PIPE if foreground else subprocess.STDOUT)
        except OSError as error:
            job.log.close()
            if job.job is not None:
                job.job.Close()
                job.job = None
            raise TerminalError(f"Windows could not start {launch['shell']}: {error.strerror or error}") from None
        if assignable:
            import win32job
            try:
                win32job.AssignProcessToJobObject(job.job, int(job.proc._handle))
            except Exception:
                job.job.Close()
                job.job = None  # fall back to taskkill /T for this tree
            try:
                _resume(job.proc._handle)
            except OSError:
                job.proc.kill()
                job.log.close()
                raise TerminalError("Windows could not resume the shell process") from None
        job.pid = job.proc.pid
        job.created = _process_times(int(job.proc._handle))
        job.state = "running"
        if foreground:
            job.out, job.err = _Tail(), _Tail()
            streams = ((job.proc.stdout, job.out), (job.proc.stderr, job.err))
        else:
            streams = ((job.proc.stdout, None),)
        for stream, tail in streams:
            reader = threading.Thread(target=self._pump, args=(job, stream, tail), daemon=True)
            reader.start()
            job.readers.append(reader)
        initial = preamble + (launch["command"].encode("utf-8") + b"\r\n" if interactive and launch["command"].strip() else b"")
        if interactive:
            try:
                self._input(job, initial, False)  # the session shell reads stdin continuously
            except TerminalError:
                pass  # it already exited; its status and logs say why
        elif stdin is not None:
            # A child that never reads must not block the caller on a full pipe.
            def feed():
                try:
                    self._input(job, stdin, True)
                except TerminalError:
                    pass
            threading.Thread(target=feed, daemon=True).start()
        threading.Thread(target=self._wait, args=(job,), daemon=True).start()

    def _pump(self, job: _Job, stream, tail: _Tail | None) -> None:
        try:
            while chunk := stream.read1(65536) if hasattr(stream, "read1") else stream.read(65536):
                if tail is not None:
                    tail.add(chunk)
                job.log.write(chunk)
        except (OSError, ValueError):
            pass

    def _wait(self, job: _Job) -> None:
        code = job.proc.wait()
        for reader in job.readers:
            reader.join(timeout=3)
        self._finish(job, code)

    def _finish(self, job: _Job, code) -> None:
        with self.lock:
            if job.state != "running":
                return
            job.ended = int(time.time() * 1000)
            if job.cancel_requested:
                job.state, job.exit_code = "cancelled", None
                job.note = job.note or ("timed out" if job.timed_out else None)
            else:
                job.state, job.exit_code = "exited", code
        if job.log is not None:
            job.log.close()
            job.log.trim()
        if job.proc is not None and job.proc.stdin:
            try:
                job.proc.stdin.close()
            except OSError:
                pass
        if job.job is not None and not job.cancel_requested:
            # The shell exited by itself: programs it deliberately left running
            # (for example a launched app) are released rather than killed.
            _release(job.job)
            job.job = None
        self._save()
        job.done.set()

    def _watch_orphan(self, job: _Job) -> None:
        while process_alive(job.pid or 0, job.created or 0):
            time.sleep(0.25)
        with self.lock:
            if job.state == "running":
                job.ended = int(time.time() * 1000)
                if job.cancel_requested:
                    job.state, job.exit_code = "cancelled", None
                else:
                    job.state, job.exit_code, job.note = "interrupted", None, INTERRUPTED_NOTE
        self._save()
        job.done.set()

    # ----------------------------------------------------------- elevation
    def _runner_argv(self, spec: str) -> tuple[str, str]:
        if getattr(sys, "frozen", False):
            return sys.executable, f"--terminal-elevated-runner {spec}"
        return sys.executable, subprocess.list2cmdline([os.path.abspath(__file__), "--terminal-elevated-runner", spec])

    def _spawn_elevated(self, job: _Job, launch: dict) -> None:
        argv, extra, _ = shell_command(launch["shell"], launch["path"], False)
        if argv is None:
            argv = f'"{launch["path"]}" /d /s /c "{launch["command"]}"'
        env = dict(launch["env"]) | extra | {_COMMAND_VARIABLE: launch["command"]}
        if "WSLENV" in extra:
            env["WSLENV"] = _wslenv(extra, launch, "")
        spec = base64.urlsafe_b64encode(json.dumps({
            "argv": argv, "cwd": launch["cwd"], "env": env, "root": str(self.root), "id": job.id}).encode()).decode()
        executable, parameters = self._runner_argv(spec)
        if self.runner is not None:
            handle = self.runner(executable, parameters)
        else:
            from win32com.shell import shell, shellcon
            import pythoncom
            import pywintypes

            try:
                pythoncom.CoInitializeEx(pythoncom.COINIT_APARTMENTTHREADED)
            except pywintypes.com_error:
                pass  # this worker thread already chose a COM apartment
            try:
                # A real consent prompt on the user's desktop; never bypassed.
                info = shell.ShellExecuteEx(fMask=shellcon.SEE_MASK_NOCLOSEPROCESS | shellcon.SEE_MASK_FLAG_NO_UI,
                                            lpVerb="runas", lpFile=executable, lpParameters=parameters, nShow=0)
            except pywintypes.error as error:
                if error.winerror == _ERROR_CANCELLED:
                    from computer_use_mcp.device_provider import OperationRefused
                    raise OperationRefused("local_consent_denied") from None
                raise TerminalError("Windows could not request administrator approval") from None
            handle = info["hProcess"]
        job.process = handle
        job.pid = _kernel32().GetProcessId(int(handle))
        job.created = _process_times(int(handle))
        job.log = _Log(self.root / f"{job.id}.log", create=False)
        job.state = "running"
        threading.Thread(target=self._watch_elevated, args=(job,), daemon=True).start()

    def _watch_elevated(self, job: _Job) -> None:
        if job.process is not None:
            _kernel32().WaitForSingleObject(int(job.process), 0xFFFFFFFF)
        else:
            while process_alive(job.pid or 0, job.created or 0):
                time.sleep(0.25)
        self._elevated_outcome(job)

    def _elevated_outcome(self, job: _Job) -> None:
        try:
            outcome = json.loads((self.root / f"{job.id}.exit").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            outcome = {}
        with self.lock:
            if job.state == "running":
                job.ended = int(time.time() * 1000)
                if outcome.get("cancelled") or job.cancel_requested:
                    job.state, job.exit_code = "cancelled", None
                    job.note = job.note or ("timed out" if job.timed_out else None)
                elif isinstance(outcome.get("exit_code"), int):
                    job.state, job.exit_code = "exited", outcome["exit_code"]
                else:
                    job.state, job.exit_code, job.note = "interrupted", None, "the elevated runner ended without reporting an outcome"
        if job.log is None:
            job.log = _Log(self.root / f"{job.id}.log", job.log_base, create=False)
        job.log.trim()
        self._save()
        job.done.set()

    # ----------------------------------------------------------- operations
    async def _run(self, auth: dict, args: dict, owner: str, check) -> dict:
        timeout = args.get("timeout_s", 120)
        stdin = args.get("stdin")
        if type(timeout) is not int or not 1 <= timeout <= 900:
            raise TerminalError("timeout_s must be an integer from 1 to 900")
        if stdin is not None and (not isinstance(stdin, str) or len(stdin) > 65536):
            raise TerminalError("stdin must be text of at most 65536 characters")
        if args.get("interactive") is not None or args.get("name") is not None:
            raise TerminalError("Use shell_start for named or interactive jobs")
        job = await self._start(auth, args, owner, check, foreground=True,
                                stdin=stdin.encode("utf-8") if isinstance(stdin, str) else None)
        operation = auth.get("operation_id")
        if operation:
            self.inflight[operation] = job
        try:
            deadline = time.monotonic() + timeout
            while not job.done.is_set():
                if time.monotonic() >= deadline:
                    job.timed_out = True
                    await asyncio.to_thread(self.stop, job, True)
                    break
                await asyncio.sleep(0.05)
                try:
                    check()
                except PermissionError:
                    await asyncio.to_thread(self.stop, job, True)
                    raise
            await asyncio.to_thread(job.done.wait, 10)
        finally:
            if operation:
                self.inflight.pop(operation, None)
        if job.elevated:
            # The elevated runner writes one combined stream; report it as stdout.
            out, err = _Tail(), _Tail()
            if job.log is not None:
                end = job.log.end
                start = max(job.log.base, end - STREAM_TAIL)
                out.add(job.log.read(start, STREAM_TAIL, True)[0])
                out.truncated = start > 0
        else:
            out, err = job.out, job.err
        return _fit_run({"job_id": job.id, "shell": job.shell, "cwd": job.cwd, "exit_code": job.exit_code,
                         "timed_out": job.timed_out, "duration_ms": job.runtime_ms(), "elevated": bool(job.elevated)},
                        out, err)

    def _logs(self, job: _Job, offset: int, limit: int) -> dict:
        log = job.log or _Log(self.root / f"{job.id}.log", job.log_base, create=False)
        final = job.done.is_set()
        while True:
            data, start, skipped = log.read(offset, limit, final)
            result = {"job_id": job.id, "data": _text(data), "offset": start, "next_offset": start + len(data),
                      "eof": final and start + len(data) >= log.end, "state": job.state}
            if skipped:
                result["skipped"] = True  # older output was dropped by the 8 MiB cap
            if _size(result) <= RESULT_LIMIT or limit <= 64:
                return result
            limit //= 2

    def _input(self, job: _Job, data: bytes, close: bool) -> int:
        if job.state != "running" or job.proc is None or job.proc.stdin is None:
            raise TerminalError("This job is not accepting input (start it with interactive=true)")
        with job.stdin_lock:
            try:
                if data:
                    job.proc.stdin.write(data)
                    job.proc.stdin.flush()
                if close:
                    job.proc.stdin.close()
            except (OSError, ValueError):
                raise TerminalError("The job's standard input is closed") from None
        return len(data)

    def stop(self, job: _Job, force: bool = True) -> bool:
        """End the job's whole process tree. True only when it is confirmed gone."""
        if job.done.is_set():
            return job.state == "cancelled"
        job.cancel_requested = True
        if not force and job.proc is not None and job.proc.stdin is not None:
            try:
                job.proc.stdin.close()
            except OSError:
                pass
            if job.done.wait(3):
                return True
        confirmed = False
        if job.elevated:
            try:
                (self.root / f"{job.id}.cancel").write_text("cancel", encoding="utf-8")
            except OSError:
                pass
            if job.process is not None:
                confirmed = _kernel32().WaitForSingleObject(int(job.process), 10000) == 0
            else:
                deadline = time.monotonic() + 10
                while process_alive(job.pid or 0, job.created or 0) and time.monotonic() < deadline:
                    time.sleep(0.1)
                confirmed = not process_alive(job.pid or 0, job.created or 0)
        elif (handle := job.job) is not None:
            import win32job

            try:
                win32job.TerminateJobObject(handle, 1)
            except Exception:
                pass
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                try:
                    if _job_active(handle) == 0:
                        confirmed = True
                        break
                except Exception:
                    break
                time.sleep(0.05)
            if confirmed:
                job.job = None
                handle.Close()  # the tree is gone; this only frees the handle
        elif job.pid:
            _taskkill(job.pid)
            deadline = time.monotonic() + 10
            while process_alive(job.pid, job.created or 0) and time.monotonic() < deadline:
                time.sleep(0.1)
            confirmed = not process_alive(job.pid, job.created or 0)
        if job.proc is not None:
            try:
                job.proc.wait(5)
            except subprocess.TimeoutExpired:
                confirmed = False
        job.done.wait(5)  # every running job has a watcher thread that records the outcome
        return confirmed and job.state == "cancelled"

    def _withdraw(self) -> None:
        with self.lock:
            running = [job for job in self.jobs.values() if job.state == "running" and not job.cancel_requested]
        for job in running:
            job.note = "local terminal lending was withdrawn"
            threading.Thread(target=self.stop, args=(job, True), daemon=True).start()

    # ----------------------------------------------------------- protocol hooks
    async def cancel(self, auth: dict) -> bool:
        call = auth.get("args", {})
        job = self.inflight.get(auth.get("operation_id", ""))
        if job is not None:
            return await asyncio.to_thread(self.stop, job, True)
        # Reads have no effects to stop; a start or input may already have happened.
        return call.get("tool") in _READS

    async def revoked(self, session_id: str) -> None:
        with self.lock:
            running = [job for job in self.jobs.values() if job.state == "running" and
                       (not session_id or job.session == session_id)]
        for job in running:
            job.note = "Core revoked the session that started this job"
            await asyncio.to_thread(self.stop, job, True)

    def close(self) -> None:
        """Provider shutdown: closing each job handle ends its whole tree (kill-on-close)."""
        with self.lock:
            jobs = list(self.jobs.values())
        for job in jobs:
            if job.job is not None:
                try:
                    job.job.Close()
                except Exception:
                    pass
                job.job = None


def _wslenv(extra: dict, launch: dict, existing: str) -> str:
    """Forward the command and the caller's variables into WSL."""
    return ":".join(part for part in [existing, extra["WSLENV"], *launch["env"]] if part)


def _keys(args: dict, required: set, optional: set = frozenset()) -> None:
    if not required <= args.keys() or args.keys() - required - set(optional):
        raise TerminalError("Unexpected or missing arguments: expected " + ", ".join(sorted(required | set(optional))))


def _fit_list(result: dict) -> dict:
    while _size(result) > RESULT_LIMIT and result["jobs"]:
        result["jobs"] = result["jobs"][len(result["jobs"]) // 2 or 1:]
        result["jobs_truncated"] = True
    return result


def _fit_run(result: dict, out: _Tail, err: _Tail) -> dict:
    limit = STREAM_TAIL
    while True:
        stdout, stderr = bytes(out.data[-limit:]), bytes(err.data[-limit:])
        result.update(stdout=_text(stdout), stderr=_text(stderr),
                      stdout_truncated=out.truncated or len(out.data) > limit,
                      stderr_truncated=err.truncated or len(err.data) > limit)
        if _size(result) <= RESULT_LIMIT or limit <= 256:
            return result
        limit //= 2


# --------------------------------------------------------------------------- elevated runner

def _create_new(path: Path):
    """Open a new file for the elevated runner, refusing pre-placed links and junctions."""
    import win32con
    import win32file

    handle = win32file.CreateFile(str(path), win32con.GENERIC_WRITE, win32con.FILE_SHARE_READ, None,
                                  win32con.CREATE_NEW, win32con.FILE_ATTRIBUTE_NORMAL, None)
    final = win32file.GetFinalPathNameByHandle(handle, 0)
    final = final[4:] if final.startswith("\\\\?\\") else final
    if os.path.normcase(final) != os.path.normcase(str(path)):
        handle.Close()
        raise PermissionError("terminal output path was redirected")
    return handle


def elevated_runner(spec: str) -> int:
    """Run inside the UAC-approved process: capture output, honour cancellation, record the outcome."""
    import msvcrt
    import win32job

    request = json.loads(base64.urlsafe_b64decode(spec.encode()))
    root = Path(request["root"])
    job_id = request["id"]
    if not (isinstance(job_id, str) and job_id.startswith("job_") and len(job_id) == 20 and job_id[4:].isalnum()):
        return 2
    root_final = os.path.realpath(root)
    if os.path.normcase(root_final) != os.path.normcase(str(root)):
        return 2
    log = _create_new(root / f"{job_id}.log")
    fd = msvcrt.open_osfhandle(log.Detach(), os.O_WRONLY | os.O_APPEND)
    env = dict(os.environ) | request["env"]
    job = _kill_on_close_job()
    cancelled = False
    try:
        process = subprocess.Popen(request["argv"], cwd=request["cwd"], env=env, stdin=subprocess.DEVNULL, stdout=fd,
                                   stderr=subprocess.STDOUT, creationflags=_CREATE_NO_WINDOW | _CREATE_SUSPENDED)
        win32job.AssignProcessToJobObject(job, int(process._handle))
        _resume(process._handle)
        cancel = root / f"{job_id}.cancel"
        while process.poll() is None:
            if cancel.exists():
                cancelled = True
                win32job.TerminateJobObject(job, 1)
                process.wait()
                break
            time.sleep(0.25)
        code = process.returncode
        if not cancelled:
            _release(job)  # like the unelevated path, deliberately launched programs survive
    except OSError:
        code = None
    finally:
        os.close(fd)
    outcome = {"cancelled": cancelled, "exit_code": None if cancelled else code}
    exit_file = _create_new(root / f"{job_id}.exit")
    try:
        import win32file

        win32file.WriteFile(exit_file, json.dumps(outcome).encode())
    finally:
        exit_file.Close()
    return code if isinstance(code, int) else 1


if __name__ == "__main__" and len(sys.argv) == 3 and sys.argv[1] == "--terminal-elevated-runner":
    sys.exit(elevated_runner(sys.argv[2]))
