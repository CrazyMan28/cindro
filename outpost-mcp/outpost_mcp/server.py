"""Outpost-MCP server: one FastAPI/FastMCP endpoint that pairs remote machines
and relays gated exec/screenshot over each agent's dialed-out WebSocket.

Layout mirrors jarvis-mcp/server.py:
- MCP streamable-http transport mounted at /mcp (bearer-gated).
- /health + the one-shot /pair/* + /agent/download bootstrap routes are open.
- /agent/ws is the persistent per-machine-token relay socket.
"""

import asyncio
import json
import logging
import math
import re
from contextlib import asynccontextmanager
from copy import deepcopy

import uvicorn
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings

from outpost_mcp import __version__, agent_build, auth, config, tools_outpost
from outpost_mcp.agent_hub import AgentConnection, AgentHub
from outpost_mcp.pairing import PairingStore
from outpost_mcp.registry import MachineRegistry

registry = MachineRegistry()
pairing = PairingStore()
hub = AgentHub(registry)

mcp = FastMCP(
    "outpost",
    streamable_http_path="/mcp",
    transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
)
OUTPOST_TOOLS = tools_outpost.register(mcp, registry, pairing, hub)
mcp_app = mcp.streamable_http_app()

# Open (no bearer): /health, one-shot bootstrap fetch/redeem, agent download.
# The WS handshake bypasses HTTP middleware and does its own machine-token gate.
_OPEN_PREFIXES = ("/pair/", "/agent/download/")


async def _offline_sweep() -> None:
    """E04.02: 3 missed heartbeats (agent pings every 20 s) => offline, and the
    dead socket is dropped so its tools stop being offered."""
    while True:
        await asyncio.sleep(registry.HEARTBEAT_S)
        for mid in registry.sweep_offline():
            await hub.drop(mid)


@asynccontextmanager
async def lifespan(app: FastAPI):
    sweeper = asyncio.create_task(_offline_sweep())
    try:
        async with mcp.session_manager.run():
            yield
    finally:
        sweeper.cancel()


app = FastAPI(title="Outpost MCP", version=__version__, lifespan=lifespan)

# Serializes on-demand agent builds so two concurrent first-pairings for the
# same target don't race the same `go build` output file.
_agent_build_lock = asyncio.Lock()

app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_credentials=True,
    allow_methods=["*"], allow_headers=["*"],
)


def _pairing_peer_ok(request: Request) -> bool:
    """E04.06: the open bootstrap routes (install script, agent binary, redeem)
    are served only over TLS or to a peer ON the tailnet / this host — never as
    plain-HTTP curl|bash to the LAN or the internet. `tailscale serve` (TLS)
    proxies from loopback, so it passes; X-Forwarded-Proto is NOT trusted
    (any client could send it)."""
    import ipaddress
    if request.scope.get("scheme") == "https":
        return True
    host = request.client.host if request.client else ""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host in ("testclient", "localhost")
    return (ip.is_loopback or ip in ipaddress.ip_network("100.64.0.0/10")
            or ip in ipaddress.ip_network("fd7a:115c:a1e0::/48"))


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path
    if any(path.startswith(p) for p in _OPEN_PREFIXES):
        if not _pairing_peer_ok(request):
            return JSONResponse(status_code=403, content={
                "error": "pairing_needs_tailnet",
                "message": "pair over the tailnet or https (tailscale serve)"})
        return await call_next(request)
    if path == "/health" or request.method == "OPTIONS":
        return await call_next(request)
    # The model-facing token has no route to operator primitives or enrollment.
    if path == "/api/fleet" and request.method == "GET":
        authenticated = auth.operator_ok(request) or auth.request_ok(request)
    else:
        authenticated = auth.operator_ok(request) if path.startswith("/api/") else (
            auth.request_ok(request) or auth.operator_ok(request))
    if not authenticated:
        return JSONResponse(status_code=401,
                            content={"error": "Unauthorized",
                                     "message": "Invalid or missing bearer token"})
    return await call_next(request)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "outpost-mcp", "version": __version__,
            "machines": len(registry.list()), "tools": len(OUTPOST_TOOLS)}


# --- pairing (mixed open/gated) --------------------------------------------

@app.post("/api/pair/start")
async def api_pair_start(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    name = body.get("name", "")
    previous = registry.get(name) if name else None
    return pairing.start(name, body.get("os_hint", ""), replacement_id=previous["id"] if previous else "")


@app.get("/api/pair/status/{bootstrap_id}")
async def api_pair_status(bootstrap_id: str):
    return pairing.status(bootstrap_id)


@app.get("/pair/{bootstrap_id}/sh")
async def pair_sh(bootstrap_id: str):
    if not pairing.valid(bootstrap_id):
        return PlainTextResponse("echo 'outpost: pairing code invalid or expired' >&2; exit 1",
                                 status_code=410)
    return PlainTextResponse(pairing.render_sh(bootstrap_id), media_type="text/x-shellscript")


@app.get("/pair/{bootstrap_id}/ps1")
async def pair_ps1(bootstrap_id: str):
    if not pairing.valid(bootstrap_id):
        return PlainTextResponse("Write-Error 'outpost: pairing code invalid or expired'",
                                 status_code=410)
    return PlainTextResponse(pairing.render_ps1(bootstrap_id))


@app.get("/agent/download/{bootstrap_id}/{os_name}/{arch}")
async def agent_download(bootstrap_id: str, os_name: str, arch: str):
    if not pairing.valid(bootstrap_id):
        return JSONResponse({"error": "invalid_bootstrap"}, status_code=403)
    # Enforce the target allow-list BEFORE touching the filesystem so a caller-
    # supplied os_name/arch can never select an on-disk filename (a stray/manual
    # binary in agent-bin/ must not be servable via the cache-hit fast path).
    if not agent_build.is_known_target(os_name, arch):
        return JSONResponse({"error": "unknown_target", "os": os_name, "arch": arch},
                            status_code=404)
    name = agent_build.binary_name(os_name, arch)
    path = config.agent_bin_dir() / name
    if not path.exists():
        # Self-heal: a freshly-checked-out hub has an empty agent-bin/. Build the
        # one target on demand from the Go source if a toolchain is present.
        # Offload the blocking `go build` to a worker thread (and serialize builds
        # with a lock) so a first pairing's on-demand compile never freezes the
        # single-worker event loop for every other request.
        async with _agent_build_lock:
            if not path.exists():  # re-check under the lock (another request may have built it)
                built = await asyncio.to_thread(agent_build.ensure_agent_binary, os_name, arch)
                if built is None:
                    return JSONResponse(
                        {"error": "agent_binary_unavailable", "name": name,
                         "hint": "populate outpost-mcp/agent-bin/ (run outpost-agent/build.sh) "
                                 "or install a Go toolchain so the server can build it on demand"},
                        status_code=404)
                path = built
    return FileResponse(str(path), filename=name)


@app.post("/pair/{bootstrap_id}/complete")
async def pair_complete(bootstrap_id: str, request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    b = pairing.redeem(bootstrap_id, body.get("pairing_code", ""))
    if b is None:
        return JSONResponse({"error": "invalid_or_used"}, status_code=403)
    name = body.get("name") or b.get("name") or ""
    previous = registry.get(name) if name else None
    replacement_id = b.get("replacement_id")
    if previous and previous.get("enrolled") and replacement_id != previous["id"]:
        return JSONResponse({"error": "operator_repair_required"}, status_code=409)
    if replacement_id and (not previous or previous["id"] != replacement_id):
        return JSONResponse({"error": "replacement_target_changed"}, status_code=409)
    if previous and previous.get("enrolled"):
        created = registry.repair(previous["id"], body.get("os", ""))
        if created is None:
            return JSONResponse({"error": "replacement_target_changed"}, status_code=409)
        await hub.drop(previous["id"])
    else:
        if previous:
            await hub.revoke(previous["id"])
        created = registry.add(name=name, os_name=body.get("os", ""))
    row = created["row"]
    pairing.mark_paired(bootstrap_id, row["id"])
    return {"machine_id": row["id"], "token": created["token"],
            "ws_url": f"ws://{config.resolve_advertise_host()}:{config.port()}/agent/ws"}


# --- machine ops (bearer-gated) --------------------------------------------

@app.get("/api/machines")
async def api_machines():
    return {"machines": hub.live_rows(registry.list())}


@app.get("/api/fleet")
async def api_fleet(request: Request):
    operator = auth.operator_ok(request)
    rows = registry.fleet(include_production=operator)
    if operator:
        for row in rows:
            row["last_known_caps"] = row.get("caps", [])
    return {"machines": hub.live_rows(rows)}


@app.put("/api/fleet/{machine_id}")
async def api_fleet_enroll(machine_id: str, request: Request):
    previous = registry.get(machine_id)
    try:
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError("enrollment metadata must be an object")
        row = registry.enroll(machine_id, purpose=body.get("purpose"), domain=body.get("domain"),
                              labels=body.get("labels", []), groups=body.get("groups", []),
                              approved_dirs=body.get("approved_dirs", []))
    except KeyError:
        return JSONResponse({"error": "unknown_machine"}, status_code=404)
    except ValueError as exc:
        return JSONResponse({"error": "invalid_enrollment", "message": str(exc)}, status_code=400)
    except OSError:
        return JSONResponse({"error": "enrollment_write_failed"}, status_code=500)
    authority_fields = ("enrolled", "domain", "groups", "approved_dirs")
    if (previous is not None and hub.online(row["id"])
            and any(previous.get(field) != row.get(field) for field in authority_fields)):
        await hub.drop(row["id"])
    return {"machine": row}


@app.delete("/api/fleet/{machine_id}")
async def api_fleet_unenroll(machine_id: str):
    if not registry.unenroll(machine_id):
        return JSONResponse({"error": "unknown_machine"}, status_code=404)
    if hub.online(machine_id):
        await hub.drop(machine_id)
    return {"unenrolled": True}

@app.post("/api/machines/{machine_id}/revoke")
async def api_revoke_id(machine_id: str):
    ok = await hub.revoke(machine_id)
    return {"ok": ok, "revoked": ok}


def _fleet_target_changed(body):
    scope = body.get("fleet_scope")
    if scope is None:  # The native operator console has its own authorization.
        return False
    row = registry.get(body.get("machine", ""))
    return (not isinstance(scope, dict) or row is None or not row.get("enrolled") or
            body.get("machine") != row["id"] or scope.get("domain") != row.get("domain") or
            scope.get("groups") != row.get("groups") or
            not scope.get("connection_generation") or
            scope["connection_generation"] != hub.generation(row["id"]))


async def _until_client_disconnect(request, operation):
    async def disconnected():
        while True:
            if (await request.receive())["type"] == "http.disconnect":
                return

    call = asyncio.create_task(operation)
    client = asyncio.create_task(disconnected())
    try:
        done, _ = await asyncio.wait({call, client}, return_when=asyncio.FIRST_COMPLETED)
        if call in done:
            return call.result()
        return JSONResponse({"error": "client_disconnected"}, status_code=499)
    finally:
        call.cancel()
        client.cancel()
        await asyncio.gather(call, client, return_exceptions=True)


@app.post("/api/exec")
async def api_exec(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    if not isinstance(body, dict) or not isinstance(body.get("machine"), str) or not body["machine"]:
        return JSONResponse({"error": "bad_request", "message": "missing 'machine'"},
                             status_code=400)
    if not isinstance(body.get("cmd"), str) or not body["cmd"]:
        return JSONResponse({"error": "bad_request", "message": "missing 'cmd'"},
                             status_code=400)
    if _fleet_target_changed(body):
        return JSONResponse({"error": "fleet_target_changed"}, status_code=409)
    try:
        timeout = float(body.get("timeout", 30.0))
    except (TypeError, ValueError, OverflowError):
        timeout = 0
    if not math.isfinite(timeout) or not 0 < timeout <= 3600:
        return JSONResponse({"error": "bad_request", "message": "timeout must be above 0 and at most 3600"},
                            status_code=400)
    scope = body.get("fleet_scope") or {}
    return await _until_client_disconnect(request, hub.exec(
        body["machine"], body["cmd"], timeout, body.get("shell", "auto"),
        expected_generation=scope.get("connection_generation", "")))


@app.post("/api/screenshot")
async def api_screenshot(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    if not isinstance(body, dict) or not isinstance(body.get("machine"), str) or not body["machine"]:
        return JSONResponse({"error": "bad_request", "message": "missing 'machine'"},
                             status_code=400)
    if _fleet_target_changed(body):
        return JSONResponse({"error": "fleet_target_changed"}, status_code=409)
    scope = body.get("fleet_scope") or {}
    return await _until_client_disconnect(request, hub.screenshot(
        body["machine"], expected_generation=scope.get("connection_generation", "")))


@app.post("/api/revoke")
async def api_revoke(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    if not body.get("machine"):
        return JSONResponse({"error": "bad_request", "message": "missing 'machine'"},
                             status_code=400)
    ok = await hub.revoke(body["machine"])
    return {"ok": ok, "revoked": ok}


# --- the persistent relay socket -------------------------------------------

@app.websocket("/agent/ws")
async def agent_ws(ws: WebSocket):
    header = ws.headers.get("authorization", "")
    token = header.removeprefix("Bearer ") if header.startswith("Bearer ") else ws.query_params.get("token", "")
    m = registry.by_token(token)
    if not m:
        await ws.close(code=4401)
        return
    await ws.accept()
    conn = AgentConnection(m["id"], ws)
    try:
        # There is no live capability until this exact pairing completes hello.
        async with asyncio.timeout(10):
            hello = json.loads(await ws.receive_text())
        current_pairing = registry.by_token(token)
        if (not current_pairing or current_pairing["id"] != m["id"]
                or not isinstance(hello, dict) or hello.get("type") != "hello"
                or hello.get("machine_id") != m["id"] or hello.get("os") != m["os"]):
            await ws.close(code=4403)
            return
        announced = hello.get("caps")
        announced = announced if isinstance(announced, list) else []
        lend = hello.get("lend")
        lend = lend if isinstance(lend, dict) else {}
        caps = []
        if "exec" in announced and lend.get("exec") is True:
            caps.append("exec")
        if ("screenshot" in announced and lend.get("screenshot") is True
                and lend.get("screenshot_opt_in") is True):
            caps.append("screenshot")
        registry.set_meta(m["id"], caps=caps, version=hello.get("version"), lend={
            "exec": "exec" in caps,
            "screenshot": "screenshot" in caps,
        })
        registry.heartbeat(m["id"], headroom=hello.get("headroom"))
        previous = hub.register(conn)
        if previous is not None:
            await hub.close_socket(previous, code=4409)
        while True:
            msg = json.loads(await ws.receive_text())
            if not hub.current(conn):
                return
            if not isinstance(msg, dict):
                await ws.close(code=4400)
                return
            kind = msg.get("type")
            if kind in ("exec_result", "screenshot_result"):
                req_id = msg.get("req_id")
                if isinstance(req_id, str):
                    conn.resolve(req_id, msg)
            elif kind == "ping":
                registry.heartbeat(m["id"], pinged=True, headroom=msg.get("headroom"))
                await ws.send_text(json.dumps({"type": "pong", "ts": msg.get("ts")}))
    except WebSocketDisconnect:
        pass
    except (TimeoutError, ValueError):
        await hub.close_socket(conn, code=4400)
    except Exception as exc:
        print(f"outpost-mcp: agent ws error for machine {m['id']}: {exc}")
    finally:
        hub.unregister(m["id"], conn)


# Mounted last so explicit routes win over the MCP catch-all.
app.mount("/", mcp_app)


class _RelayCredentialFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        if "/agent/ws?" in message:
            record.msg = re.sub(r"/agent/ws\?[^\s\x22\x27]*", "/agent/ws", message)
            record.args = ()
        return True


def main() -> None:
    h, p = config.host(), config.port()
    config.get_bearer_token()  # generate + print the token path on first start
    if not config.get_operator_bearer_token():
        raise SystemExit("Outpost operator credential must be private and non-empty")
    print(f"outpost-mcp v{__version__} starting on {h}:{p}/mcp "
          f"(advertise {config.advertise_base_url()})")
    log_config = deepcopy(uvicorn.config.LOGGING_CONFIG)
    log_config.setdefault("filters", {})["relay_credentials"] = {"()": _RelayCredentialFilter}
    for handler in log_config["handlers"].values():
        handler.setdefault("filters", []).append("relay_credentials")
    uvicorn.run(app, host=h, port=p, log_level="info", log_config=log_config)


if __name__ == "__main__":
    main()
