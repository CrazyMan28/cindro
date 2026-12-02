"""Linux semantic inspection and control tools backed by private AT-SPI."""

import json

from mcp.server.fastmcp import FastMCP

from computer_use_mcp import accessibility_linux as accessibility
from computer_use_mcp.tools_browser import redact_browser_result


def _run(operation, tool, arguments):
    try:
        return json.dumps(redact_browser_result(operation(tool, arguments)))
    except Exception as exc:
        return json.dumps({"error": str(exc)})


def register(mcp: FastMCP) -> None:
    @mcp.tool()
    def ui_tree(window: str = "foreground", max_depth: int = 6, max_nodes: int = 300,
                visible_only: bool = True) -> str:
        """Inspect an application's AT-SPI controls, roles, states, values and desktop bounds.
        Use this before acting on an element ID."""
        return _run(accessibility.inspect, "ui_tree", locals())

    @mcp.tool()
    def ui_find(name: str | None = None, control_type: str | None = None,
                automation_id: str | None = None, window: str = "foreground",
                max_results: int = 20) -> str:
        """Find controls by name, role, or automation ID in one desktop application."""
        return _run(accessibility.inspect, "ui_find", locals())

    @mcp.tool()
    def ui_focused() -> str:
        """Inspect the focused semantic control in the active desktop application."""
        return _run(accessibility.inspect, "ui_focused", {})

    @mcp.tool()
    def ui_element_at(x: float, y: float, coord_space: str = "image") -> str:
        """Inspect the active application's semantic control at a screenshot or desktop point."""
        return _run(accessibility.inspect, "ui_element_at", locals())

    @mcp.tool()
    def ui_click(eid: str | None = None, name: str | None = None,
                 control_type: str | None = None, automation_id: str | None = None,
                 window: str = "foreground", method: str = "auto",
                 button: str = "left", double: bool = False) -> str:
        """Invoke a native desktop control by element ID or unambiguous name.
        Mouse fallback requires the application's hit test to confirm the same control."""
        return _run(accessibility.change, "ui_click", locals())

    @mcp.tool()
    def ui_set_value(text: str, eid: str | None = None, name: str | None = None,
                     control_type: str | None = None, automation_id: str | None = None,
                     window: str = "foreground") -> str:
        """Set and verify an editable text field or numeric control in a desktop application."""
        return _run(accessibility.change, "ui_set_value", locals())

    @mcp.tool()
    def ui_toggle(eid: str | None = None, name: str | None = None,
                  control_type: str | None = None, automation_id: str | None = None,
                  window: str = "foreground") -> str:
        """Toggle a checkbox or switch and confirm the new state."""
        return _run(accessibility.change, "ui_toggle", locals())

    @mcp.tool()
    def ui_expand(expand: bool = True, eid: str | None = None, name: str | None = None,
                  control_type: str | None = None, automation_id: str | None = None,
                  window: str = "foreground") -> str:
        """Expand or collapse a control that exposes an accessibility expansion action."""
        return _run(accessibility.change, "ui_expand", locals())

    @mcp.tool()
    def ui_select(eid: str | None = None, name: str | None = None,
                  control_type: str | None = None, automation_id: str | None = None,
                  window: str = "foreground") -> str:
        """Select a list item, tab, or radio button and verify its selection."""
        return _run(accessibility.change, "ui_select", locals())
