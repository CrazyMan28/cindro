"""Proxmox-MCP server: one FastAPI/FastMCP endpoint, localhost-only, that the
co-located jarvisd (running the scheduled ApiBrain/Mistral loop) calls.

Layout mirrors outpost-mcp/server.py, minus the pairing/websocket machinery
this service doesn't need (it only ever has one caller, on the same host).
"""

import os
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings

from proxmox_mcp import __version__, auth, config, tools_proxmox

mcp = FastMCP(
    "proxmox",
    streamable_http_path="/mcp",
    transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
)
INVENTORY_ONLY = os.environ.get("PROXMOX_MCP_INVENTORY_ONLY") == "1"
PROXMOX_TOOLS = (tools_proxmox.register_inventory(mcp) if INVENTORY_ONLY
                 else tools_proxmox.register(mcp))
mcp_app = mcp.streamable_http_app()


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with mcp.session_manager.run():
        yield


app = FastAPI(title="Proxmox MCP", version=__version__, lifespan=lifespan)


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path
    if path == "/health" or request.method == "OPTIONS":
        return await call_next(request)
    if not auth.request_ok(request, allow_query=not INVENTORY_ONLY):
        return JSONResponse(status_code=401,
                            content={"error": "Unauthorized",
                                     "message": "Invalid or missing bearer token"})
    return await call_next(request)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "proxmox-mcp", "version": __version__,
            "tools": len(PROXMOX_TOOLS)}


# Mounted last so /health wins over the MCP catch-all.
app.mount("/", mcp_app)


def main() -> None:
    h, p = config.host(), config.port()
    if INVENTORY_ONLY and h not in {"127.0.0.1", "::1"}:
        raise SystemExit("Proxmox inventory MCP must bind to loopback")
    config.get_bearer_token()  # generate + persist on first start
    print(f"proxmox-mcp v{__version__} starting on {h}:{p}/mcp")
    uvicorn.run(app, host=h, port=p, log_level="info", access_log=not INVENTORY_ONLY)


if __name__ == "__main__":
    main()
