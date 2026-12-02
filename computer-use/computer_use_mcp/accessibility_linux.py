"""AT-SPI client confined to one Cindro desktop's private session and accessibility buses."""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import unquote

from dbus_fast import Message, MessageType, Variant
from dbus_fast.aio import MessageBus

from computer_use_mcp import desktop_authorization, screen, screen_linux
from computer_use_mcp.desktop_control import assert_bot_access, input_guard

_ROOT = "/org/a11y/atspi/accessible/root"
_NULL = "/org/a11y/atspi/null"
_ATSPI = "org.a11y.atspi."
_DBUS = "org.freedesktop.DBus"
_PROPS = _DBUS + ".Properties"
_STATES = {
    1: "active", 4: "checked", 5: "collapsed", 6: "defunct", 7: "editable",
    8: "enabled", 9: "expandable", 10: "expanded", 11: "focusable", 12: "focused",
    16: "modal", 18: "multiselectable", 20: "pressed", 22: "selectable",
    23: "selected", 24: "sensitive", 25: "showing", 27: "stale", 30: "visible",
    32: "indeterminate", 33: "required", 41: "checkable", 42: "has_popup", 43: "read_only",
}
_ROLES = {
    "push button": "Button", "toggle button": "Button", "button": "Button",
    "check box": "CheckBox", "combo box": "ComboBox", "dialog": "Window",
    "entry": "Edit", "password text": "Edit", "text": "Edit", "frame": "Window",
    "label": "Text", "link": "Hyperlink", "list": "List", "list item": "ListItem",
    "menu": "Menu", "menu bar": "MenuBar", "menu item": "MenuItem",
    "page tab": "TabItem", "page tab list": "Tab", "radio button": "RadioButton",
    "slider": "Slider", "table": "Table", "table cell": "DataItem",
    "tree": "Tree", "tree item": "TreeItem",
}
_ROUTED_APPS = re.compile(
    r"chrom(?:e|ium)|firefox|webkit|browser|brave|msedge|vivaldi|opera|"
    r"foot|konsole|terminal|xterm|alacritty|kitty|wezterm|tilix|yakuake|ptyxis|kgx",
    re.I,
)
_ELEMENTS: OrderedDict[str, tuple] = OrderedDict()
_ELEMENTS_LOCK = threading.Lock()
_ELEMENT_TTL = 120


class AccessibilityError(RuntimeError):
    """A private application did not provide the requested AT-SPI capability."""


def _bus_path(address: str) -> Path:
    match = re.fullmatch(r"unix:path=([^,;]+)(?:,guid=[0-9a-fA-F]{32})?", address)
    if not match:
        raise PermissionError("The accessibility bus is not a private filesystem socket")
    return Path(unquote(match.group(1)))


async def _connect(address: str) -> MessageBus:
    try:
        return await asyncio.wait_for(MessageBus(bus_address=address).connect(), 2)
    except (OSError, TimeoutError) as exc:
        raise AccessibilityError("Could not connect to the private accessibility service") from exc


async def _call(bus: MessageBus, ref: tuple[str, str], interface: str, member: str,
                signature: str = "", body: list | None = None, optional: bool = False):
    assert_bot_access()
    try:
        response = await asyncio.wait_for(bus.call(Message(
            destination=ref[0], path=ref[1], interface=interface, member=member,
            signature=signature, body=body or [],
        )), 1.5)
    except TimeoutError:
        if optional:
            return None
        raise AccessibilityError(f"AT-SPI timed out during {member}") from None
    if response.message_type == MessageType.ERROR or not response.body:
        if optional:
            return None
        raise AccessibilityError(f"AT-SPI refused {member}")
    return response.body[0]


@asynccontextmanager
async def _private_bus():
    if not desktop_authorization.enabled():
        raise PermissionError("Linux semantic controls require a Cindro-isolated desktop")
    runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR")
    session_address = os.environ.get("DBUS_SESSION_BUS_ADDRESS", "")
    if not runtime or _bus_path(session_address) != Path(runtime) / ".dbus":
        raise PermissionError("The isolated desktop session bus is unavailable")
    session_bus = await _connect(session_address)
    try:
        address = await _call(session_bus, ("org.a11y.Bus", "/org/a11y/bus"),
                              "org.a11y.Bus", "GetAddress")
    finally:
        session_bus.disconnect()
    if not isinstance(address, str) or _bus_path(address) != Path(runtime) / "at-spi" / "bus":
        raise PermissionError("AT-SPI did not identify this desktop's private accessibility bus")
    bus = await _connect(address)
    try:
        yield bus
    finally:
        bus.disconnect()


def _ref(value, destination: str) -> tuple[str, str] | None:
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        return None
    name, path = value
    if not path or path == _NULL:
        return None
    return name or destination, path


async def _access(bus, ref, member, *args, **kwargs):
    return await _call(bus, ref, _ATSPI + "Accessible", member, *args, **kwargs)


async def _get(bus, ref, interface, prop, optional=False):
    result = await _call(bus, ref, _PROPS, "Get", "ss", [_ATSPI + interface, prop], optional=optional)
    return result.value if isinstance(result, Variant) else result


async def _children(bus, ref, cap):
    # GetChildren materializes entire virtual tables. Bound that case using
    # individual requests for only the prefix we can return to this caller.
    count = await _get(bus, ref, "Accessible", "ChildCount", optional=True)
    if isinstance(count, int) and count > cap:
        values = await asyncio.gather(*(
            _access(bus, ref, "GetChildAtIndex", "i", [index], optional=True)
            for index in range(cap)
        ))
    else:
        values = (await _access(bus, ref, "GetChildren", optional=True) or [])[:cap]
    return [child for value in values if (child := _ref(value, ref[0])) is not None]


def _states(bits) -> list[str]:
    return [value for bit, value in _STATES.items()
            if bit // 32 < len(bits) and bits[bit // 32] & (1 << (bit % 32))]


def _protected_role(role: str, name: str = "") -> bool:
    return "password" in role or bool(re.search(
        r"\b(?:pass(?:word|code|phrase)|secret|security token|one[- ]time (?:code|password))\b",
        name, flags=re.I,
    ))


def _native_window(selector="foreground", point=None, changing=False):
    info = screen_linux.desktop("agent")
    if point is not None:
        # Target the foreground only. Sway's window list alone does not give
        # reliable frame stacking when a second window occludes this point.
        selector = "foreground"
    window = screen_linux.resolve_window(selector, info)
    if not window.get("pid"):
        raise AccessibilityError("The compositor did not identify this window's application process")
    if _ROUTED_APPS.search(window.get("app") or ""):
        raise PermissionError("Use browser tools or authorized desktop input in this application")
    if changing and not window["active"]:
        raise AccessibilityError("Activate the target window before changing a semantic control")
    return window


async def _root_for(bus, window: dict):
    root = ("org.a11y.atspi.Registry", _ROOT)
    applications = await _children(bus, root, 64)

    async def pid_is(ref):
        if not ref[0].startswith(":"):
            return False
        pid = await _call(bus, (_DBUS, "/org/freedesktop/DBus"), _DBUS,
                          "GetConnectionUnixProcessID", "s", [ref[0]], optional=True)
        return pid == window["pid"]

    matches = await asyncio.gather(*(pid_is(app) for app in applications))
    refs = [app for app, match in zip(applications, matches) if match]
    if len(refs) != 1:
        raise AccessibilityError("This window has no private AT-SPI application; use visual tools")
    candidates = [ref for ref in await _children(bus, refs[0], 32) if ref[0] == refs[0][0]]
    names = await asyncio.gather(*(_get(bus, ref, "Accessible", "Name", optional=True) for ref in candidates))
    matching = [ref for ref, name in zip(candidates, names) if name == window.get("title")]
    if len(matching) == 1:
        return matching[0]
    states = await asyncio.gather(*(_access(bus, ref, "GetState", optional=True) for ref in candidates))
    active = [ref for ref, bits in zip(candidates, states) if "active" in _states(bits or [])]
    if window["active"] and len(active) == 1:
        return active[0]
    raise AccessibilityError("AT-SPI could not bind an exact accessible window; use visual tools")


async def _box(bus, ref, window) -> list[int] | None:
    # Wayland clients cannot reliably know global coordinates. Convert the
    # AT-SPI window-relative bounds using Sway's actual client surface.
    extent = await _call(bus, ref, _ATSPI + "Component", "GetExtents", "u", [1], optional=True)
    client = window.get("client_rect") or window["rect"]
    if not extent or extent[2] <= 0 or extent[3] <= 0:
        return None
    return [client["x"] + extent[0], client["y"] + extent[1], extent[2], extent[3]]


def _hash(body: dict) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _eid(node: dict, ref, root, window) -> str:
    return _hash({
        "app": ref[0], "object": ref[1], "tree": root[1],
        "window": window["id"], "pid": window["pid"],
        "role": node["role"], "name": node["name"], "automation_id": node["automation_id"],
    })


def _remember(eid: str, window_id: str, ref, root):
    with _ELEMENTS_LOCK:
        _ELEMENTS[eid] = (window_id, ref, root, time.monotonic())
        _ELEMENTS.move_to_end(eid)
        if len(_ELEMENTS) > 2048:
            _ELEMENTS.popitem(last=False)


def _lookup(eid: str):
    with _ELEMENTS_LOCK:
        value = _ELEMENTS.get(eid)
        if value and time.monotonic() - value[3] < _ELEMENT_TTL:
            return value[:3]
    raise AccessibilityError("Stale element ID; use ui_tree or ui_find again")


async def _node(bus, ref, root, window, *, details=True) -> dict | None:
    values = await asyncio.gather(
        _call(bus, ref, _PROPS, "GetAll", "s", [_ATSPI + "Accessible"], optional=True),
        _access(bus, ref, "GetRoleName", optional=True),
        _access(bus, ref, "GetState", optional=True),
        _access(bus, ref, "GetInterfaces", optional=True),
    )
    properties, role, raw_state, interfaces = values
    if properties is None or role is None or raw_state is None:
        return None
    state = _states(raw_state)
    if set(state) & {"defunct", "stale"}:
        return None
    interfaces = [value.removeprefix(_ATSPI) for value in (interfaces or [])]
    name = str(properties.get("Name", Variant("s", "")).value)[:500]
    automation_id = str(properties.get("AccessibleId", Variant("s", "")).value)[:500]
    protected = _protected_role(role, name)
    result = {"name": "Protected field" if protected else name, "role": role,
              "type": _ROLES.get(role, role), "automation_id": "" if protected else automation_id,
              "states": state, "protected": protected,
              "_child_count": properties.get("ChildCount", Variant("i", 0)).value}
    result["eid"] = _eid(result, ref, root, window)
    if details:
        result["rect"] = await _box(bus, ref, window) if "Component" in interfaces else None
    actions = []
    if not protected:
        if "Action" in interfaces:
            actions.append("invoke")
        if "EditableText" in interfaces or "Value" in interfaces:
            actions.append("value")
        if "checkable" in state or role in {"check box", "toggle button", "switch"}:
            actions.append("toggle")
        if "expandable" in state or "has_popup" in state or role == "combo box":
            actions.append("expand")
        if "selectable" in state or role == "radio button":
            actions.append("select")
    result["actions"] = actions
    if details and not protected:
        if "EditableText" in interfaces and "Text" in interfaces:
            result["value"] = await _read_text(bus, ref, 800)
        elif "Value" in interfaces:
            result["value"] = await _get(bus, ref, "Value", "CurrentValue", optional=True)
        if "Table" in interfaces:
            rows, columns = await asyncio.gather(
                _get(bus, ref, "Table", "NRows", optional=True),
                _get(bus, ref, "Table", "NColumns", optional=True),
            )
            result["table"] = {"rows": rows, "columns": columns}
    return result


async def _read_text(bus, ref, limit):
    length = await _get(bus, ref, "Text", "CharacterCount", optional=True)
    if not isinstance(length, int) or length < 0:
        return None
    return await _call(bus, ref, _ATSPI + "Text", "GetText", "ii", [0, min(length, limit)], optional=True)


async def _walk(bus, root, window, depth, count, visible_only, details):
    queue = [(root, 0, None)]
    seen = {root}
    rows = []
    truncated = False
    while queue:
        batch, queue = queue[:12], queue[12:]
        nodes = await asyncio.gather(*(_node(bus, ref, root, window, details=details) for ref, _, _ in batch))
        for node, (ref, level, parent) in zip(nodes, batch):
            if node and (not visible_only or "showing" in node["states"] or level == 0):
                node["depth"] = level
                node["parent"] = parent
                rows.append((node, ref))
        children = await asyncio.gather(*(
            _children(bus, ref, min(64, count - len(seen))) if node and level < depth and len(seen) < count
            else asyncio.sleep(0, result=[])
            for node, (ref, level, _) in zip(nodes, batch)
        ))
        for (node, (ref, level, parent)), entries in zip(zip(nodes, batch), children):
            if node and len(entries) < node["_child_count"]:
                truncated = True
            for child in entries:
                if child[0] == root[0] and child not in seen and len(seen) < count:
                    queue.append((child, level + 1, node["eid"] if node else parent))
                    seen.add(child)
    return rows, truncated or len(seen) >= count


def _visible_rows(rows, root, window) -> list[dict]:
    output = []
    for node, ref in rows:
        _remember(node["eid"], window["id"], ref, root)
        output.append(_public_node(node))
    return output


def _public_node(node: dict) -> dict:
    return {key: value for key, value in node.items() if not key.startswith("_")}


def _matches(node: dict, criteria: dict) -> bool:
    name = criteria.get("name")
    kind = criteria.get("control_type")
    item_id = criteria.get("automation_id")
    normalize = lambda value: re.sub(r"[^a-z0-9]", "", value.casefold()).removesuffix("control")
    return ((name is None or name.casefold() in node["name"].casefold())
            and (kind is None or normalize(kind) in {normalize(node["type"]), normalize(node["role"])})
            and (item_id is None or item_id == node["automation_id"]))


def _contains(box: list[int] | None, point: tuple[int, int]) -> bool:
    return bool(box and box[0] <= point[0] < box[0] + box[2] and box[1] <= point[1] < box[1] + box[3])


async def _at_point(bus, root, window, point):
    client = window.get("client_rect") or window["rect"]
    x, y = point[0] - client["x"], point[1] - client["y"]
    if not 0 <= x < client["w"] or not 0 <= y < client["h"]:
        raise AccessibilityError("The point is outside the active application")
    ref = root
    seen = {root}
    for _ in range(24):
        item = await _call(bus, ref, _ATSPI + "Component", "GetAccessibleAtPoint",
                           "iiu", [x, y, 1], optional=True)
        child = _ref(item, root[0])
        if child is None or child[0] != root[0] or child in seen:
            break
        seen.add(child)
        ref = child
    return ref


async def _inspect(tool: str, args: dict) -> dict:
    if tool == "ui_find" and not any(args.get(key) for key in ("name", "control_type", "automation_id")):
        raise ValueError("Supply a name, control type, or automation ID")
    point = None
    if tool == "ui_element_at":
        point = screen.map_to_desktop(args["x"], args["y"], args.get("coord_space", "image"), "agent")
    window = _native_window(args.get("window", "foreground"), point)
    async with _private_bus() as bus:
        root = await _root_for(bus, window)
        if point:
            ref = await _at_point(bus, root, window, point)
            if ref == root:
                entries, truncated = await _walk(bus, root, window, 18, 400, True, True)
                entries = [entry for entry in entries if _contains(entry[0]["rect"], point)]
                if not entries:
                    raise AccessibilityError("No accessibility element reports bounds at this point")
                rows = [max(entries, key=lambda entry: entry[0]["depth"])]
            else:
                node = await _node(bus, ref, root, window)
                if node is None:
                    raise AccessibilityError("The accessible control at this point changed")
                rows, truncated = [(node, ref)], False
        else:
            tree = tool == "ui_tree"
            depth = min(24, max(0, args.get("max_depth", 6))) if tree else 24
            count = min(500, max(1, args.get("max_nodes", 300))) if tree else 500
            rows, truncated = await _walk(bus, root, window, depth, count,
                                          args.get("visible_only", True), tree)
            if not tree:
                if tool == "ui_focused":
                    rows = [entry for entry in rows if "focused" in entry[0]["states"]][:1]
                else:
                    rows = [entry for entry in rows if _matches(entry[0], args)]
                    rows = rows[:max(1, min(100, args.get("max_results", 20)))]
                values = await asyncio.gather(*(_node(bus, ref, root, window) for _, ref in rows))
                rows = [(node, ref) for node, (_, ref) in zip(values, rows) if node]
        elements = _visible_rows(rows, root, window)
        output = {"window": window["id"], "backend": "AT-SPI", "truncated": truncated}
        if point:
            output["desktop_pos"] = list(point)
        if tool in {"ui_focused", "ui_element_at"}:
            return {**output, "element": elements[0] if elements else None}
        return {**output, "elements": elements, "count": len(elements)}


def inspect(tool: str, args: dict) -> dict:
    return asyncio.run(asyncio.wait_for(_inspect(tool, args), 12))


async def _belongs_to(bus, ref, root):
    visited = set()
    while ref and ref[0] == root[0] and ref not in visited and len(visited) < 24:
        if ref == root:
            return True
        visited.add(ref)
        ref = _ref(await _get(bus, ref, "Accessible", "Parent", optional=True), ref[0])
    return False


async def _resolve(bus, args, window):
    root = await _root_for(bus, window)
    if eid := args.get("eid"):
        identifier, ref, prior_root = _lookup(eid)
        if identifier != window["id"] or prior_root != root or not await _belongs_to(bus, ref, root):
            raise AccessibilityError("Stale or moved element; use ui_tree or ui_find again")
        node = await _node(bus, ref, root, window)
        if node is None or eid != node["eid"]:
            raise AccessibilityError("The accessible element changed; inspect it again")
    else:
        if not any(args.get(key) for key in ("name", "control_type", "automation_id")):
            raise ValueError("Supply an element ID or an unambiguous name, type, or automation ID")
        rows, truncated = await _walk(bus, root, window, 24, 500, True, False)
        candidates = [(item, ref) for item, ref in rows if _matches(item, args)]
        if len(candidates) != 1 or truncated:
            raise AccessibilityError("Selector does not identify one control; use a fresh element ID")
        old, ref = candidates[0]
        node = await _node(bus, ref, root, window)
        if node is None or old["eid"] != node["eid"]:
            raise AccessibilityError("The accessible element changed; inspect it again")
    if node["protected"]:
        raise PermissionError("Protected fields are unavailable through semantic control")
    if not {"showing", "enabled"}.issubset(node["states"]):
        raise AccessibilityError("The selected control is hidden or disabled")
    return root, ref, node


async def _action_names(bus, ref, node, tool):
    if "invoke" not in node["actions"] or tool == "ui_set_value":
        return []
    records = await _call(bus, ref, _ATSPI + "Action", "GetActions", optional=True) or []
    return [record[0].casefold() for record in records[:50]]


def _target(tool, window, node, actions):
    fingerprint = _hash({
        "tool": tool, "window": window["id"], "pid": window["pid"], "app": window.get("app"),
        "element": node["eid"], "rect": node["rect"], "actions": node["actions"],
        "native_actions": actions,
        "states": [value for value in node["states"] if value in {
            "checked", "collapsed", "expanded", "pressed", "selected", "read_only"
        }],
    })
    return {"fingerprint": fingerprint, "native_window": window, "control": {
        "label": node["name"], "role": node["role"], "target_id": node["eid"],
        "editable": "value" in node["actions"], "unknown": False,
    }}


def _selected_window(args):
    selector = args.get("window", "foreground")
    if args.get("eid") and selector == "foreground":
        selector = _lookup(args["eid"])[0]
    return _native_window(selector, changing=True)


async def _preflight(tool, args) -> dict:
    window = _selected_window(args)
    async with _private_bus() as bus:
        _, ref, node = await _resolve(bus, args, window)
        return _target(tool, window, node, await _action_names(bus, ref, node, tool))


def action_target(tool: str, arguments: dict) -> dict:
    return asyncio.run(asyncio.wait_for(_preflight(tool, arguments), 8))


async def _invoke(bus, ref, actions, names) -> bool:
    for preferred in names:
        for index, action in enumerate(actions):
            if action == preferred:
                return bool(await _call(bus, ref, _ATSPI + "Action", "DoAction", "i", [index]))
    return False


async def _verify(bus, ref, predicate) -> None:
    for _ in range(8):
        bits = await _access(bus, ref, "GetState", optional=True)
        if bits is not None and predicate(set(_states(bits))):
            return
        await asyncio.sleep(0.06)
    raise AccessibilityError("The application did not confirm the requested state")


async def _click(bus, ref, root, window, node, actions, args):
    method = args.get("method", "auto")
    button, double = args.get("button", "left"), args.get("double", False)
    if method not in {"auto", "invoke", "mouse"}:
        raise ValueError("method must be auto, invoke, or mouse")
    if method == "invoke" and (button != "left" or double):
        raise ValueError("Only a single left click can invoke a semantic action")
    if method != "mouse" and button == "left" and not double:
        if await _invoke(bus, ref, actions, ("click", "press", "activate", "invoke", "open", "jump")):
            return "invoke"
        if method == "invoke":
            raise AccessibilityError("The control does not expose an invoke action")
    box = node["rect"]
    if not box:
        raise AccessibilityError("The control has no verified desktop bounds")
    point = box[0] + box[2] // 2, box[1] + box[3] // 2
    hit = await _at_point(bus, root, window, point)
    if hit != ref:
        raise AccessibilityError("The accessibility hit test did not confirm this control; use visual tools")
    from computer_use_mcp import advanced_input
    advanced_input.mouse_click_ex(*point, button=button, clicks=2 if double else 1,
                                  coord_space="desktop", which="agent")
    return "mouse"


async def _set_value(bus, ref, node, text):
    if len(text) > 8000 or "\x00" in text or "read_only" in node["states"]:
        raise ValueError("The field is read-only or the text is invalid or too long")
    changed = await _call(bus, ref, _ATSPI + "EditableText", "SetTextContents", "s", [text], optional=True)
    if changed:
        if await _read_text(bus, ref, len(text) + 1) == text:
            return "editable_text"
        raise AccessibilityError("The application did not confirm the new text")
    value = await _get(bus, ref, "Value", "CurrentValue", optional=True)
    if value is None:
        raise AccessibilityError("The control does not support setting its value")
    numeric = float(text)
    if not math.isfinite(numeric):
        raise ValueError("Use a finite number for this control")
    # Properties.Set has an empty success reply.
    assert_bot_access()
    reply = await asyncio.wait_for(bus.call(Message(
        destination=ref[0], path=ref[1], interface=_PROPS, member="Set",
        signature="ssv", body=[_ATSPI + "Value", "CurrentValue", Variant("d", numeric)],
    )), 1.5)
    if (reply.message_type == MessageType.ERROR
            or await _get(bus, ref, "Value", "CurrentValue") != numeric):
        raise AccessibilityError("The application did not confirm the new numeric value")
    return "numeric_value"


async def _change(tool, args, window):
    async with _private_bus() as bus:
        root, ref, node = await _resolve(bus, args, window)
        actions = await _action_names(bus, ref, node, tool)
        target = _target(tool, window, node, actions)
        if target["fingerprint"] != desktop_authorization.browser_context().get("native_resolution"):
            raise PermissionError("The accessibility control changed or was not authorized")
        current = _selected_window(args)
        if current["id"] != window["id"] or current["rect"] != window["rect"]:
            raise AccessibilityError("The target window changed after authorization")
        if tool == "ui_click":
            method = await _click(bus, ref, root, window, node, actions, args)
        elif tool == "ui_set_value":
            method = await _set_value(bus, ref, node, args["text"])
        elif tool == "ui_toggle":
            if "toggle" not in node["actions"]:
                raise AccessibilityError("This control does not expose a toggle state")
            state = set(node["states"]) & {"checked", "pressed", "indeterminate"}
            if not await _invoke(bus, ref, actions, ("toggle", "click", "press", "activate")):
                raise AccessibilityError("This control does not expose a toggle action")
            await _verify(bus, ref, lambda value: value & {"checked", "pressed", "indeterminate"} != state)
            method = "toggle"
        elif tool == "ui_expand":
            expand = args.get("expand", True)
            state = "expanded" in node["states"]
            if state is expand and {"expandable", "expanded", "collapsed"}.intersection(node["states"]):
                method = "already_in_requested_state"
            else:
                names = ("expand", "show-menu", "popup", "open") if expand else ("collapse", "close")
                if "expandable" in node["states"]:
                    names += ("toggle", "press", "click", "activate")
                if not await _invoke(bus, ref, actions, names):
                    raise AccessibilityError("This control does not expose the requested expansion action")
                await _verify(bus, ref, lambda value: ("expanded" in value) is expand)
                method = "expand" if expand else "collapse"
        elif tool == "ui_select":
            parent = _ref(await _get(bus, ref, "Accessible", "Parent", optional=True), ref[0])
            index = await _access(bus, ref, "GetIndexInParent", optional=True)
            selected = False
            if parent and parent[0] == ref[0] and isinstance(index, int) and index >= 0:
                child = await _access(bus, parent, "GetChildAtIndex", "i", [index], optional=True)
                if _ref(child, parent[0]) != ref:
                    raise AccessibilityError("The selectable control moved; inspect it again")
                selected = await _call(bus, parent, _ATSPI + "Selection", "SelectChild",
                                       "i", [index], optional=True)
                if selected:
                    selected = await _call(bus, parent, _ATSPI + "Selection", "IsChildSelected",
                                           "i", [index], optional=True)
                    if selected is not True:
                        await _verify(bus, ref, lambda value: "selected" in value)
                    selected = True
            if not selected:
                if node["role"] != "radio button" or not await _invoke(bus, ref, actions, ("click", "press", "activate")):
                    raise AccessibilityError("This control does not expose a selection action")
                await _verify(bus, ref, lambda value: "checked" in value or "selected" in value)
            method = "select"
        else:
            raise ValueError("Unknown semantic operation")
        result = {"performed": method, "eid": node["eid"], "window": window["id"]}
        if tool == "ui_click":
            return {**result, "clicked": _public_node(node), "via": method}
        latest = await _node(bus, ref, root, current)
        key = {
            "ui_set_value": "set", "ui_toggle": "toggled", "ui_select": "selected",
            "ui_expand": "expanded" if args.get("expand", True) else "collapsed",
        }[tool]
        return {**result, key: _public_node(latest) if latest else None}


def change(tool: str, arguments: dict) -> dict:
    with input_guard():
        window = _selected_window(arguments)
        return asyncio.run(asyncio.wait_for(_change(tool, arguments, window), 12))
