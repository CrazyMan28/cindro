"""AgentHub — the persistent WebSocket relay to dialed-in outpost agents.

Each agent holds one WS to /agent/ws. exec/screenshot requests are pushed down
that socket with a correlation req_id; the agent's reply resolves the awaiting
future. The socket is held by the /agent/ws endpoint loop (server.py), which
routes exec_result / screenshot_result frames back into AgentConnection.resolve."""

import asyncio
import json
import secrets
from typing import Any

from starlette.websockets import WebSocketDisconnect

from outpost_mcp import audit


class AgentConnection:
    def __init__(self, machine_id: str, ws: Any):
        self.machine_id = machine_id
        self.generation = secrets.token_hex(16)
        self.ws = ws
        self._pending: dict[str, tuple[str, asyncio.Future]] = {}
        self._counter = 0
        self._closed = False

    def _next_req_id(self) -> str:
        self._counter += 1
        return f"r{self._counter}"

    async def request(self, payload: dict[str, Any], timeout: float) -> dict[str, Any]:
        if self._closed:
            raise ConnectionError("agent socket is no longer current")
        req_id = self._next_req_id()
        fut = asyncio.get_running_loop().create_future()
        self._pending[req_id] = (payload["type"] + "_result", fut)
        try:
            async with asyncio.timeout(timeout):
                await self.ws.send_text(json.dumps({**payload, "req_id": req_id}))
                response = await fut
                if response is None:
                    raise ConnectionError("agent disconnected during the request")
                return response
        except (WebSocketDisconnect, RuntimeError) as exc:
            raise ConnectionError(f"agent socket unusable: {exc}") from exc
        except (TimeoutError, asyncio.CancelledError):
            if not self._closed:
                try:
                    async with asyncio.timeout(1):
                        await self.ws.send_text(json.dumps({"type": "cancel", "req_id": req_id}))
                except (WebSocketDisconnect, RuntimeError, TimeoutError):
                    pass
            raise
        finally:
            self._pending.pop(req_id, None)

    def resolve(self, req_id: str, result: dict[str, Any]) -> None:
        expected, fut = self._pending.get(req_id, (None, None))
        if fut is not None and not fut.done() and result.get("type") == expected:
            fut.set_result(result)

    def disconnect(self) -> None:
        self._closed = True
        for _, fut in self._pending.values():
            if not fut.done():
                fut.set_result(None)


class AgentHub:
    def __init__(self, registry: Any):
        self._registry = registry
        self._conns: dict[str, AgentConnection] = {}

    def register(self, conn: AgentConnection) -> AgentConnection | None:
        previous = self._conns.get(conn.machine_id)
        if previous is not None:
            previous.disconnect()
        self._conns[conn.machine_id] = conn
        self._registry.set_status(conn.machine_id, "online")
        return previous

    def current(self, conn: AgentConnection) -> bool:
        return self._conns.get(conn.machine_id) is conn

    def unregister(self, machine_id: str, conn: "AgentConnection | None" = None) -> None:
        """Tear down the registered connection for machine_id.

        If `conn` is given, this is a best-effort teardown from a WS loop that
        just exited (e.g. /agent/ws's `finally`) and may be stale: a newer
        connection can already have replaced it in `_conns` (reconnect/roam
        raced ahead of this one noticing its socket died). In that case we
        must NOT touch the registry — only pop/mark-offline if `_conns[machine_id]`
        is still THIS exact connection. If `conn` is None, the caller is an
        intentional forced disconnect (e.g. revoke) and should always win.
        """
        if conn is not None and self._conns.get(machine_id) is not conn:
            return
        previous = self._conns.pop(machine_id, None)
        if previous is not None:
            previous.disconnect()
        self._registry.set_status(machine_id, "offline", seen=False)

    @staticmethod
    async def close_socket(conn: AgentConnection, code: int) -> None:
        try:
            await asyncio.wait_for(conn.ws.close(code=code), timeout=2)
        except (AttributeError, OSError, RuntimeError, TimeoutError, WebSocketDisconnect):
            pass  # already gone

    async def drop(self, machine_id: str, code: int = 4408) -> None:
        """Sweep: unregister AND close the socket so the agent reconnects cleanly
        (an unregistered-but-open socket would leave a live agent unusable)."""
        conn = self._conns.get(machine_id)
        self.unregister(machine_id)
        if conn is not None:
            await self.close_socket(conn, code)

    async def revoke(self, machine: str) -> bool:
        row = self._registry.get(machine)
        if row is None:
            return False
        # Remove the pairing token before yielding to close the old connection.
        revoked = self._registry.revoke(row["id"])
        await self.drop(row["id"], code=4403)
        return revoked

    def online(self, machine_id: str) -> bool:
        return machine_id in self._conns

    def generation(self, machine_id: str) -> str:
        conn = self._conns.get(machine_id)
        return conn.generation if conn is not None else ""

    def live_rows(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        for row in rows:
            row["connection_generation"] = self.generation(row["id"])
            if not row["connection_generation"]:
                row.update(status="offline", headroom=None, caps=[])
        return rows

    async def exec(self, machine: str, cmd: str, timeout: float = 30.0,
                   shell: str = "auto", expected_generation: str = "") -> dict[str, Any]:
        m = self._registry.get(machine)
        mid, mname = (m["id"], m["name"]) if m else ("", machine)

        def _log(ok: bool, error: str = "") -> None:
            detail = f"error={error}" if error else ""
            audit.record("exec", mid, mname, ok, detail)

        if not m:
            _log(False, "unknown_machine")
            return {"ok": False, "exit_code": -1, "output": "", "error": "unknown_machine"}
        conn = self._conns.get(m["id"])
        if not conn:
            _log(False, "machine_offline")
            return {"ok": False, "exit_code": -1, "output": "", "error": "machine_offline"}
        if expected_generation and conn.generation != expected_generation:
            _log(False, "fleet_target_changed")
            return {"ok": False, "exit_code": -1, "output": "", "error": "fleet_target_changed"}
        # E04.04: pairing alone grants nothing. A machine whose agent did not
        # advertise "exec" (its local allow_exec is off — the default for a
        # client laptop) is refused here too, before anything is sent.
        if "exec" not in (m.get("caps") or []):
            _log(False, "exec_not_lent")
            return {"ok": False, "exit_code": -1, "output": "",
                    "error": "exec_not_lent: shell exec is not lent on this machine"}
        try:
            res = await conn.request(
                {"type": "exec", "cmd": cmd, "timeout": timeout, "shell": shell},
                timeout=timeout + 5,
            )
            if not self.current(conn):
                raise ConnectionError("agent connection changed")
        except asyncio.TimeoutError:
            _log(False, "agent_timeout")
            return {"ok": False, "exit_code": -1, "output": "", "error": "agent_timeout"}
        except asyncio.CancelledError:
            _log(False, "request_canceled")
            raise
        except ConnectionError:
            # The socket died mid-request (send_text failed). Tear down the
            # now-useless connection so the next call doesn't retry it.
            self.unregister(m["id"], conn)
            _log(False, "machine_offline")
            return {"ok": False, "exit_code": -1, "output": "", "error": "machine_offline"}
        self._registry.set_status(m["id"], "online")
        result = {
            "ok": bool(res.get("ok")),
            "exit_code": int(res.get("exit_code", -1)),
            "output": res.get("output", ""),
            "error": res.get("error", ""),
        }
        _log(result["ok"], result["error"])
        return result

    async def screenshot(self, machine: str, expected_generation: str = "") -> dict[str, Any]:
        m = self._registry.get(machine)
        mid, mname = (m["id"], m["name"]) if m else ("", machine)

        def _log(ok: bool, error: str = "") -> None:
            audit.record("screenshot", mid, mname, ok, f"error={error}" if error else "")

        if not m:
            _log(False, "unknown_machine")
            return {
                "ok": False, "image_base64": "", "width": 0, "height": 0,
                "captured_at": 0, "error": "unknown_machine",
            }
        conn = self._conns.get(m["id"])
        if not conn:
            _log(False, "machine_offline")
            return {
                "ok": False, "image_base64": "", "width": 0, "height": 0,
                "captured_at": 0, "error": "machine_offline",
            }
        if expected_generation and conn.generation != expected_generation:
            _log(False, "fleet_target_changed")
            return {
                "ok": False, "image_base64": "", "width": 0, "height": 0,
                "captured_at": 0, "error": "fleet_target_changed",
            }
        if "screenshot" not in (m.get("caps") or []):
            _log(False, "screenshot_not_lent")
            return {
                "ok": False, "image_base64": "", "width": 0, "height": 0,
                "captured_at": 0, "error": "screenshot_not_lent",
            }
        try:
            res = await conn.request({"type": "screenshot"}, timeout=45)
            if not self.current(conn):
                raise ConnectionError("agent connection changed")
        except asyncio.TimeoutError:
            _log(False, "agent_timeout")
            return {
                "ok": False, "image_base64": "", "width": 0, "height": 0,
                "captured_at": 0, "error": "agent_timeout",
            }
        except asyncio.CancelledError:
            _log(False, "request_canceled")
            raise
        except ConnectionError:
            self.unregister(m["id"], conn)
            _log(False, "machine_offline")
            return {
                "ok": False, "image_base64": "", "width": 0, "height": 0,
                "captured_at": 0, "error": "machine_offline",
            }
        self._registry.set_status(m["id"], "online")
        result = {
            "ok": bool(res.get("ok")),
            "image_base64": res.get("image_base64", ""),
            "width": int(res.get("width", 0)),
            "height": int(res.get("height", 0)),
            "captured_at": res.get("captured_at", 0),
            "error": res.get("error", ""),
        }
        _log(result["ok"], result["error"])
        return result
