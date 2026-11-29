"""Contract A control-WebSocket client for the acceptance suite.

Same wire format as scripts/e2e_ws.py and docs/ARCHITECTURE.md:

    request   {"v":1,"id":<int>,"method":"<m>","params":{...}}
    response  {"v":1,"id":<int>,"ok":true,"result":{...}} | {"v":1,"id":<int>,"ok":false,"error":{code,message}}
    event     {"v":1,"event":"<name>","data":{...}}            (unsolicited)

Where to connect (same environment variables as the other scripts, the TUI and computer-use):

    JARVIS_CONTROL_URL     full ws(s):// URL of the control socket, without the token
                           (for a remote cindro-core once E43 lets clients leave loopback)
    JARVIS_CONTROL_HOST    default 127.0.0.1      (ignored when JARVIS_CONTROL_URL is set)
    JARVIS_CONTROL_PORT    default 8795
    JARVIS_CONTROL_TOKEN   the ADMIN control token; otherwise read from JARVIS_CONTROL_TOKEN_FILE,
                           else <config>/admin/admin_token (E44.01), else <config>/control_token
                           (a pre-E44 daemon). <config> = JARVIS_CONFIG_DIR or ~/.config/jarvis.
    JARVIS_ENGINE_TOKEN    the restricted ENGINE token (E44 checks); otherwise <config>/control_token

Needs the ``websockets`` package (like every other live script):

    env -u PYTHONPATH uv run --with websockets python scripts/acceptance/run.py
"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Optional


class ConfigError(Exception):
    pass


def control_url(env: Optional[dict] = None) -> str:
    env = os.environ if env is None else env
    base = env.get("JARVIS_CONTROL_URL", "").strip()
    if not base:
        host = env.get("JARVIS_CONTROL_HOST", "127.0.0.1")
        port = env.get("JARVIS_CONTROL_PORT", "8795")
        base = f"ws://{host}:{port}/control/ws"
    return base


def _config_dir(env: dict) -> str:
    return env.get("JARVIS_CONFIG_DIR") or os.path.expanduser("~/.config/jarvis")


def _read_token(path: str) -> str:
    with open(path, "r", encoding="utf-8") as fh:
        return fh.read().strip()


def control_token(env: Optional[dict] = None) -> str:
    """The ADMIN token: the suite plays the user's own desktop client."""
    env = os.environ if env is None else env
    tok = env.get("JARVIS_CONTROL_TOKEN", "").strip()
    if tok:
        return tok
    if env.get("JARVIS_CONTROL_TOKEN_FILE"):
        candidates = [os.path.expanduser(env["JARVIS_CONTROL_TOKEN_FILE"])]
    else:
        cfg = _config_dir(env)
        candidates = [os.path.join(cfg, "admin", "admin_token"), os.path.join(cfg, "control_token")]
    errors = []
    for path in candidates:
        try:
            tok = _read_token(path)
        except OSError as exc:
            errors.append(f"{path} ({exc.__class__.__name__})")
            continue
        if tok:
            return tok
        errors.append(f"{path} (empty)")
    raise ConfigError("no control token: set JARVIS_CONTROL_TOKEN or create " + ", ".join(errors))


def engine_token(env: Optional[dict] = None) -> str:
    """The restricted ENGINE token (E44.01) — what the computer-use engine and anything a model can
    reach hold. Used only by the checks that prove it cannot grant authority."""
    env = os.environ if env is None else env
    tok = env.get("JARVIS_ENGINE_TOKEN", "").strip()
    if tok:
        return tok
    path = os.path.join(_config_dir(env), "control_token")
    try:
        tok = _read_token(path)
    except OSError as exc:
        raise ConfigError(f"no engine token: set JARVIS_ENGINE_TOKEN or create {path} ({exc})") from exc
    if not tok:
        raise ConfigError(f"engine token file {path} is empty")
    return tok


def redacted(url: str) -> str:
    return url.split("token=")[0] + ("token=***" if "token=" in url else "")


class ControlClient:
    """Minimal async Contract A client: request/response by id, unsolicited events buffered by name."""

    def __init__(self, ws):
        self.ws = ws
        self._next_id = 0
        self._pending: dict = {}
        self._events: dict = {}       # name -> list of data dicts (in arrival order)
        self._waiters: list = []      # (name, predicate, future)
        self._reader = asyncio.get_running_loop().create_task(self._read())
        self.closed_reason: Optional[str] = None

    @classmethod
    async def connect(cls, env: Optional[dict] = None, timeout: float = 10.0,
                      token: Optional[str] = None) -> "ControlClient":
        try:
            import websockets
        except ImportError as exc:
            raise ConfigError("missing 'websockets'. Run via: env -u PYTHONPATH uv run --with websockets "
                              "python scripts/acceptance/run.py") from exc
        base = control_url(env)
        sep = "&" if "?" in base else "?"
        url = f"{base}{sep}token={token if token is not None else control_token(env)}"
        ws = await asyncio.wait_for(websockets.connect(url, max_size=None), timeout=timeout)
        return cls(ws)

    async def _read(self) -> None:
        try:
            async for raw in self.ws:
                try:
                    msg = json.loads(raw)
                except (TypeError, ValueError):
                    continue
                name = msg.get("event")
                if name is not None:
                    data = msg.get("data", {})
                    self._events.setdefault(name, []).append(data)
                    for w in list(self._waiters):
                        wname, pred, fut = w
                        if wname == name and not fut.done():
                            try:
                                hit = pred(data)
                            except Exception:  # noqa: BLE001 -- a bad predicate just doesn't match
                                hit = False
                            if hit:
                                fut.set_result(data)
                                self._waiters.remove(w)
                    continue
                fut = self._pending.pop(msg.get("id"), None)
                if fut is not None and not fut.done():
                    fut.set_result(msg)
        except Exception as exc:  # noqa: BLE001
            self.closed_reason = f"{type(exc).__name__}: {exc}"
        finally:
            self.closed_reason = self.closed_reason or "socket closed"
            for fut in self._pending.values():
                if not fut.done():
                    fut.set_exception(ConnectionError(self.closed_reason))
            self._pending.clear()

    async def request(self, method: str, params: Optional[dict] = None, timeout: float = 30.0) -> dict:
        """Send one request and return the raw response frame ({ok, result|error})."""
        if self._reader.done():
            raise ConnectionError(self.closed_reason or "socket closed")
        self._next_id += 1
        mid = self._next_id
        fut = asyncio.get_running_loop().create_future()
        self._pending[mid] = fut
        try:
            await self.ws.send(json.dumps({"v": 1, "id": mid, "method": method, "params": params or {}}))
        except Exception:
            # The daemon closed us (e.g. a refused token): drop the future so it isn't left
            # holding an exception nobody retrieves.
            self._pending.pop(mid, None)
            fut.cancel()
            raise
        try:
            return await asyncio.wait_for(fut, timeout=timeout)
        finally:
            self._pending.pop(mid, None)

    def events(self, name: str) -> list:
        return list(self._events.get(name, []))

    def clear_events(self, name: str) -> None:
        self._events.pop(name, None)

    async def wait_event(self, name: str, predicate=lambda d: True, timeout: float = 15.0):
        """Return the first buffered or future ``name`` event matching ``predicate``, or None."""
        for data in self._events.get(name, []):
            try:
                if predicate(data):
                    return data
            except Exception:  # noqa: BLE001
                pass
        fut = asyncio.get_running_loop().create_future()
        entry = (name, predicate, fut)
        self._waiters.append(entry)
        try:
            return await asyncio.wait_for(fut, timeout=timeout)
        except asyncio.TimeoutError:
            return None
        finally:
            if entry in self._waiters:
                self._waiters.remove(entry)

    async def close(self) -> None:
        self._reader.cancel()
        try:
            await self.ws.close()
        except Exception:  # noqa: BLE001
            pass
