#!/usr/bin/env python3
"""Check the gateway's required `status` argument over the real MCP gateway.

Every listed tool must require `status`; a call's `status` must be stripped
before the tool runs (the setup card publishes its arguments verbatim, so a
leaked `status` would show up in the card).

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/tool_status_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio

from chat_widgets_smoke import events, mcp
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(daemon):
    desktop = await control(daemon)
    try:
        standing = await desktop.call("bots.standing", {"id": "exec"})
        sid = standing["session_id"]
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        await desktop.call("session.subscribe", {"session_ids": [sid]})

        status, listed = await mcp(auth, "tools/list")
        tools = listed["result"]["tools"]
        ok(status == 200 and tools, "the gateway lists tools", len(tools))
        missing = []
        for tool in tools:
            schema = tool.get("inputSchema", {})
            prop = schema.get("properties", {}).get("status", {})
            if prop.get("type") != "string" or "status" not in schema.get("required", []):
                missing.append(tool["name"])
        ok(not missing, "every listed tool requires a status string", missing[:5])

        status, shown = await mcp(auth, "tools/call", {"name": "setup__computer_card", "arguments": {
            "status": "Showing the Chrome setup card", "focus": "chrome", "purpose": "Connect Chrome so I can browse."}})
        cards = await wait_for(lambda: [e for e in events(desktop, sid, "chat_card")
                                        if e["ev"].get("card_type") == "computer_setup"], 3)
        ok(status == 200 and not shown["result"].get("isError"), "a call carrying status succeeds", shown)
        ok(cards and cards[-1]["ev"]["card"] == {"focus": "chrome", "purpose": "Connect Chrome so I can browse."},
           "the status argument never reaches the tool", cards[-1]["ev"]["card"] if cards else None)

        status, refused = await mcp(auth, "tools/call", {"name": "setup__computer_card",
                                                         "arguments": {"status": "Trying a bad focus", "focus": "registry"}})
        ok(status == 200 and refused["result"].get("isError"), "the tool's own validation still runs", refused)

        status, plain = await mcp(auth, "tools/call", {"name": "setup__computer_card",
                                                       "arguments": {"focus": "terminal", "purpose": "Share the terminal."}})
        ok(status == 200 and not plain["result"].get("isError"), "a call without status still works", plain)
    finally:
        await desktop.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")

    async def main():
        daemon = Daemon(binary, "cindro-tool-status-")
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon)
        except Exception as error:
            ok(False, f"smoke raised {type(error).__name__}: {error}")
        return finish(daemon, args.keep)

    raise SystemExit(asyncio.run(main()))
