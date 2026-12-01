"""The six outpost_* MCP tools — thin wrappers over the registry, pairing store,
and agent hub. An external agent (Claude Code / Codex) uses these to pair a
machine and then run gated shell commands / grab screenshots on it by name."""

from typing import Any

from mcp.server.fastmcp import Context, FastMCP

from outpost_mcp import auth


def _operator_context(ctx: Context) -> bool:
    try:
        request = ctx.request_context.request
    except ValueError:
        return False
    return request is not None and auth.operator_ok(request)


def register(mcp: FastMCP, registry: Any, pairing: Any, hub: Any) -> list[str]:
    """Register every outpost_* tool; return their names."""

    @mcp.tool()
    async def outpost_list_machines() -> dict[str, Any]:
        """List enrolled Outpost machines and their approved fleet metadata."""
        return {"machines": registry.fleet(include_production=False)}

    @mcp.tool()
    async def outpost_pair_start(name: str = "", os_hint: str = "") -> dict[str, Any]:
        """Begin pairing a NEW machine. Returns a one-shot 10-minute bootstrap +
        ready-to-paste install one-liners for Linux/macOS and Windows. Run the
        matching one-liner ON the target machine to register it."""
        return pairing.start(name, os_hint)

    @mcp.tool()
    async def outpost_pair_status(bootstrap_id: str) -> dict[str, Any]:
        """Poll a pairing: status is pending | paired | expired | unknown
        (and machine_id once paired)."""
        return pairing.status(bootstrap_id)

    @mcp.tool()
    async def outpost_exec(machine: str, cmd: str, ctx: Context, timeout: float = 30.0,
                           shell: str = "auto") -> dict[str, Any]:
        """Run a command on an enrolled machine through the Cindro policy gateway."""
        if not _operator_context(ctx):
            return {"ok": False, "error": "fleet_grant_required"}
        if not registry.is_enrolled(machine):
            return {"ok": False, "error": "machine_not_enrolled"}
        return await hub.exec(machine, cmd, timeout, shell)

    @mcp.tool()
    async def outpost_screenshot(machine: str, ctx: Context) -> dict[str, Any]:
        """Capture an enrolled machine through the Cindro policy gateway."""
        if not _operator_context(ctx):
            return {"ok": False, "error": "fleet_grant_required"}
        if not registry.is_enrolled(machine):
            return {"ok": False, "error": "machine_not_enrolled"}
        return await hub.screenshot(machine)

    @mcp.tool()
    async def outpost_revoke(machine: str, ctx: Context) -> dict[str, Any]:
        """Unpair an Outpost machine with the operator's credential."""
        if not _operator_context(ctx):
            return {"ok": False, "revoked": False, "error": "operator_required"}
        row = registry.get(machine)
        if not row or not row.get("enrolled"):
            return {"ok": False, "revoked": False}
        await hub.drop(row["id"])
        ok = registry.revoke(row["id"])
        return {"ok": ok, "revoked": ok}

    return [
        "outpost_list_machines", "outpost_pair_start", "outpost_pair_status",
        "outpost_exec", "outpost_screenshot", "outpost_revoke",
    ]
