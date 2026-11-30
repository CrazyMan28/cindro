"""Authenticated browser requests used by Cindro's native Browser page."""

import asyncio
import re
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException

from computer_use_mcp import policy
from computer_use_mcp.browser_bridge import BridgeNotConnected, bridge

router = APIRouter(prefix="/browser")
_OPERATIONS = {
    "status": ("browser_tabs", "nav.status"),
    "navigate": ("browser_navigate", "nav.goto"),
    "back": ("browser_navigate", "nav.goto"),
    "forward": ("browser_navigate", "nav.goto"),
    "reload": ("browser_navigate", "nav.reload"),
    "click": ("browser_click", "page.click"),
    "screenshot": ("browser_screenshot", "page.screenshot"),
    "snapshot": ("browser_snapshot", "page.snapshot"),
}


def _http_url(value: str) -> str:
    url = value.strip()
    if url == "about:blank":
        return url
    if not url or len(url) > 4096 or re.search(r"[\x00-\x20\\]", url):
        raise HTTPException(400, "Enter an HTTP or HTTPS address")
    if "://" not in url and ":" not in url.split("/", 1)[0]:
        url = "https://" + url
    try:
        parsed = urlsplit(url)
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname or
                parsed.username is not None or parsed.port == 0):
            raise ValueError()
    except ValueError:
        raise HTTPException(400, "Enter an HTTP or HTTPS address") from None
    return url


def _redact(value):
    if isinstance(value, str):
        return policy.redact_text(value)
    if isinstance(value, dict):
        return {key: _redact(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_redact(item) for item in value]
    return value


@router.post("/{action}")
async def browser_request(action: str, body: dict):
    operation = _OPERATIONS.get(action)
    if operation is None:
        raise HTTPException(404, "Unknown browser action")
    tool, command = operation
    args = {}
    if action == "navigate":
        url = body.get("url")
        if not isinstance(url, str):
            raise HTTPException(400, "Enter an HTTP or HTTPS address")
        args["url"] = _http_url(url)
    elif action in {"back", "forward"}:
        args["url"] = action
    elif action == "click":
        ref = body.get("ref")
        if not isinstance(ref, str) or not re.fullmatch(r"n[a-f0-9]{32}\.[1-9][0-9]{0,3}", ref):
            raise HTTPException(400, "Choose an element from the current page")
        args["ref"] = ref

    try:
        await asyncio.to_thread(policy.authorize_tool_call, tool, args, require_decision=True,
                                allow_prompt=action not in {"status", "snapshot", "screenshot"})
        if action == "snapshot":
            args["structured"] = True
        elif action == "click":
            args["native"] = True
        result = await bridge.send_command(command, args)
        if not isinstance(result, dict):
            raise RuntimeError("Invalid response from the browser extension")
        if result.get("error"):
            raise RuntimeError(str(result["error"]))
        if action == "screenshot":
            image = result.get("dataUrl", "")
            prefix = "data:image/png;base64,"
            if not isinstance(image, str) or not image.startswith(prefix):
                raise RuntimeError("The browser did not return an image")
            return {"image_b64": image[len(prefix):]}
        if action == "snapshot":
            nodes = result.get("nodes")
            if not isinstance(nodes, list):
                raise RuntimeError("Update the browser extension to view the page snapshot")
            return {"nodes": _redact(nodes)}
        if action != "status":
            tab_id = result.get("id")
            result = await bridge.send_command("nav.status", {"tabId": tab_id} if tab_id is not None else {})
        return _redact(result)
    except PermissionError as exc:
        raise HTTPException(403, policy.redact_text(str(exc))) from None
    except BridgeNotConnected:
        raise HTTPException(503, "Connect the computer-use browser extension") from None
    except (RuntimeError, TimeoutError) as exc:
        raise HTTPException(502, policy.redact_text(str(exc))) from None
