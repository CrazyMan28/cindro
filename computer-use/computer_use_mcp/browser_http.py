"""Authenticated browser requests used by Cindro's native Browser page."""

import asyncio
import re
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request

from computer_use_mcp import desktop_authorization, policy
from computer_use_mcp.browser_bridge import BridgeNotConnected, bridge
from computer_use_mcp.tools_browser import (
    browser_context, download_arguments, redact_browser_result, upload_payload, validate_cdp_method,
)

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
    "tabs": ("browser_tabs", "tabs.list"),
    "tab_new": ("browser_tab_new", "tabs.create"),
    "tab_activate": ("browser_tab_activate", "tabs.activate"),
    "tab_close": ("browser_tab_close", "tabs.close"),
    "type": ("browser_type", "page.type"),
    "select": ("browser_select", "page.select"),
    "scroll": ("browser_scroll", "page.scroll"),
    "eval": ("browser_eval", "page.eval"),
    "console": ("browser_console", "console.read"),
    "cdp": ("browser_cdp", "cdp.send"),
    "download": ("browser_download", "downloads.start"),
    "downloads": ("browser_downloads", "downloads.list"),
    "upload": ("browser_upload", "page.upload"),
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
    return redact_browser_result(value)


@router.get("/context")
async def context(request: Request, tab_id: int | None = None, tool: str = "", arguments: str = "{}"):
    try:
        import json
        if len(arguments) > 131072:
            raise ValueError("Target arguments exceed the context observation limit")
        return await _context(request, tab_id, tool, json.loads(arguments))
    except ValueError as exc:
        raise HTTPException(400, policy.redact_text(str(exc))) from None


@router.post("/context")
async def context_post(body: dict, request: Request):
    """Keep signed input and form data out of URLs."""
    if set(body) != {"tab_id", "tool", "arguments"}:
        raise HTTPException(400, "Invalid target context request")
    return await _context(request, body["tab_id"], body["tool"], body["arguments"], http_body=await request.body())


async def _context(request: Request, tab_id: int | None, tool: str, arguments: dict, *, http_body: bytes | None = None):
    try:
        if ((tab_id is not None and type(tab_id) is not int) or not isinstance(arguments, dict)
                or not isinstance(tool, str) or not re.fullmatch(r"[a-z_]{0,80}", tool)):
            raise ValueError("Invalid target context request")
        authorization = {"tab_id": tab_id}
        if tool:
            authorization.update(tool=tool, arguments=arguments)
        with desktop_authorization.request_grant(request.headers, http_body=http_body):
            if desktop_authorization.enabled():
                await asyncio.to_thread(policy.authorize_tool_call, "browser_context", authorization,
                                        require_decision=True, allow_prompt=False)
            return await browser_context(tab_id, tool, arguments)
    except (ValueError, TypeError) as exc:
        raise HTTPException(400, policy.redact_text(str(exc))) from None
    except PermissionError as exc:
        raise HTTPException(403, policy.redact_text(str(exc))) from None
    except (RuntimeError, BridgeNotConnected) as exc:
        raise HTTPException(503, policy.redact_text(str(exc))) from None


@router.post("/{action}")
async def browser_request(action: str, body: dict, request: Request):
    with desktop_authorization.request_grant(request.headers):
        return await _browser_request(action, body)


async def _browser_request(action: str, body: dict):
    operation = _OPERATIONS.get(action)
    if operation is None:
        raise HTTPException(404, "Unknown browser action")
    tool, command = operation
    args = {}
    tool_args = {}
    tab_id = body.get("tab_id")
    if tab_id is not None:
        if not isinstance(tab_id, int) or isinstance(tab_id, bool) or tab_id < 0:
            raise HTTPException(400, "Choose a valid browser tab")
        args["tabId"] = tab_id
        tool_args["tab_id"] = tab_id
    if action in {"navigate", "tab_new", "download"}:
        url = body.get("url")
        if not isinstance(url, str):
            raise HTTPException(400, "Enter an HTTP or HTTPS address")
        args["url"] = _http_url(url)
        tool_args["url"] = args["url"]
    elif action in {"back", "forward"}:
        args["url"] = action
        tool_args["url"] = action
    elif action == "click":
        ref = body.get("ref")
        if not isinstance(ref, str) or not re.fullmatch(r"n[a-f0-9]{32}\.[1-9][0-9]{0,3}", ref):
            raise HTTPException(400, "Choose an element from the current page")
        args["ref"] = ref
        tool_args["ref"] = ref
    elif action in {"tab_activate", "tab_close"}:
        if tab_id is None:
            raise HTTPException(400, "Choose a browser tab")
    elif action in {"type", "select", "upload"}:
        selector, ref = body.get("selector"), body.get("ref")
        if (not isinstance(selector, str) or not selector) and (not isinstance(ref, str) or not ref):
            raise HTTPException(400, "Choose a page element")
        for key in ("selector", "ref"):
            if body.get(key) is not None:
                args[key] = tool_args[key] = body[key]
        if action == "type":
            if not isinstance(body.get("text"), str):
                raise HTTPException(400, "Enter text to type")
            for key, default in (("text", ""), ("clear", True), ("submit", False)):
                args[key] = tool_args[key] = body.get(key, default)
        elif action == "select":
            if not isinstance(body.get("value"), str):
                raise HTTPException(400, "Choose a form value")
            args["value"] = tool_args["value"] = body["value"]
        else:
            if not isinstance(body.get("paths"), list) or not selector:
                raise HTTPException(400, "Choose desktop files and an upload selector")
            tool_args["paths"] = body["paths"]
    elif action == "scroll":
        direction, amount = body.get("direction", "down"), body.get("amount", 600)
        if direction not in {"up", "down"} or not isinstance(amount, int) or not 0 <= amount <= 100000:
            raise HTTPException(400, "Choose a valid scroll direction and distance")
        args.update(direction=direction, amount=amount)
        tool_args.update(direction=direction, amount=amount)
        if body.get("ref") is not None:
            args["ref"] = tool_args["ref"] = body["ref"]
    elif action == "eval":
        if not isinstance(body.get("js"), str):
            raise HTTPException(400, "Supply a script")
        args["js"] = tool_args["js"] = body["js"]
    elif action == "console":
        limit = body.get("limit", 50)
        if not isinstance(limit, int) or not 1 <= limit <= 500:
            raise HTTPException(400, "Choose a console limit between 1 and 500")
        args["limit"] = tool_args["limit"] = limit
    elif action == "cdp":
        import json
        if not isinstance(body.get("method"), str) or not isinstance(body.get("params", {}), dict):
            raise HTTPException(400, "Supply a CDP method and parameter object")
        args.update(method=body["method"], params=body.get("params", {}))
        tool_args.update(method=body["method"], params_json=json.dumps(args["params"]))
    elif action == "downloads":
        download_id = body.get("download_id")
        if download_id is not None and (not isinstance(download_id, int) or download_id < 0):
            raise HTTPException(400, "Choose a valid download")
        args["id"] = download_id
        tool_args["download_id"] = download_id

    if action == "download" and body.get("filename") is not None:
        tool_args["filename"] = body["filename"]
    if action == "tab_new":
        args["active"] = tool_args["activate"] = body.get("activate", True)

    try:
        await asyncio.to_thread(policy.authorize_tool_call, tool, tool_args, require_decision=True,
                                allow_prompt=action not in {"status", "snapshot", "screenshot"})
        if action == "download":
            args.update(download_arguments(args["url"], body.get("filename")))
        elif action == "upload":
            args["files"] = upload_payload(body["paths"])
        elif action == "cdp":
            validate_cdp_method(args["method"])
        if action == "snapshot":
            args["structured"] = True
        elif action == "click":
            args["native"] = True
        result = await bridge.send_command(command, args)
        if not isinstance(result, (dict, list)):
            raise RuntimeError("Invalid response from the browser extension")
        if isinstance(result, dict) and result.get("error"):
            raise RuntimeError(str(result["error"]))
        if action in {"tabs", "downloads"}:
            if not isinstance(result, list):
                raise RuntimeError(f"The browser did not return its {action}")
            return {action: _redact(result)}
        if action in {"tabs", "tab_new", "tab_activate", "tab_close", "type", "select", "scroll", "eval",
                      "console", "cdp", "download", "downloads", "upload"}:
            return _redact(result)
        if not isinstance(result, dict):
            raise RuntimeError("Invalid browser response")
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
            # The authorized navigation may have changed origin. Observe its
            # actual result without treating this metadata read as a second
            # page action under the previous document's authorization.
            result = await bridge.send_command("nav.status", {"tabId": tab_id} if tab_id is not None else {},
                                               bind_context=False)
        if (not isinstance(result, dict) or result.get("error") or
                not isinstance(result.get("url"), str) or not isinstance(result.get("title"), str)):
            raise RuntimeError("The browser did not report its actual page state")
        return _redact(result)
    except PermissionError as exc:
        raise HTTPException(403, policy.redact_text(str(exc))) from None
    except BridgeNotConnected:
        raise HTTPException(503, "Connect the computer-use browser extension") from None
    except (RuntimeError, TimeoutError) as exc:
        raise HTTPException(502, policy.redact_text(str(exc))) from None
    except (TypeError, ValueError, OSError) as exc:
        raise HTTPException(400, policy.redact_text(str(exc))) from None
