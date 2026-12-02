"""Shared Windows-compatible tool schemas for the private Wayland backend."""
import json

from mcp.server.fastmcp import FastMCP

from computer_use_mcp import advanced_input, clipboard, policy


def _call(function, *args):
    try:
        return json.dumps(function(*args))
    except Exception as exc:
        return json.dumps({"error": str(exc)})


def register(mcp: FastMCP):
    policy._PLAN_SAFE_TOOLS |= {"mouse_position", "clipboard_get_table", "clipboard_formats"}

    @mcp.tool()
    def mouse_drag_smooth(
        from_x: int, from_y: int, to_x: int, to_y: int,
        steps: int = 12, step_delay_ms: int = 30,
        coord_space: str = "desktop", button: str = "left", which: str = "active",
    ) -> str:
        """Hold the button through a timed path for real drag and drop, selection, or resizing."""
        return _call(advanced_input.mouse_drag_smooth, from_x, from_y, to_x, to_y,
                     steps, step_delay_ms, coord_space, button, which)

    @mcp.tool()
    def mouse_click_ex(
        x: float | None = None, y: float | None = None, button: str = "left",
        clicks: int = 1, modifiers: str = "", hold_ms: int = 0,
        coord_space: str = "image", which: str = "active",
    ) -> str:
        """Click one to three times with optional modifiers or a press duration."""
        return _call(advanced_input.mouse_click_ex, x, y, button, clicks, modifiers,
                     hold_ms, coord_space, which)

    @mcp.tool()
    def mouse_down(x: float | None = None, y: float | None = None, button: str = "left",
                   coord_space: str = "image", which: str = "active") -> str:
        """Hold an owned button for up to 15 seconds. Pair with mouse_move and mouse_up."""
        return _call(advanced_input.mouse_down, x, y, button, coord_space, which)

    @mcp.tool()
    def mouse_up(x: float | None = None, y: float | None = None, button: str = "left",
                 coord_space: str = "image", which: str = "active") -> str:
        """Release your held mouse button, optionally moving to the final drop point first."""
        return _call(advanced_input.mouse_up, x, y, button, coord_space, which)

    @mcp.tool()
    def key_down(combo: str) -> str:
        """Hold a key or chord for up to 15 seconds across calls. Release with key_up."""
        return _call(advanced_input.key_down, combo)

    @mcp.tool()
    def key_up(combo: str) -> str:
        """Release owned keys held by key_down, in reverse chord order."""
        return _call(advanced_input.key_up, combo)

    @mcp.tool()
    def input_release_all() -> str:
        """Release all keys and buttons held by this task on its private desktop."""
        return _call(advanced_input.input_release_all)

    @mcp.tool()
    def mouse_hover(x: float, y: float, dwell_ms: int = 600, coord_space: str = "image",
                    which: str = "active") -> str:
        """Move to a point and dwell there for tooltips, menus, and other hover controls."""
        return _call(advanced_input.mouse_hover, x, y, dwell_ms, coord_space, which)

    @mcp.tool()
    def mouse_position() -> str:
        """Return the last acknowledged private pointer position, if known in this control session."""
        return _call(advanced_input.mouse_position)

    @mcp.tool()
    def scroll_smooth(amount: float = 1, direction: str = "down",
                      x: float | None = None, y: float | None = None,
                      delta_per_step: int = 40, coord_space: str = "image",
                      which: str = "active") -> str:
        """Scroll by fine-grained vertical or horizontal deltas, including fractional wheel notches."""
        return _call(advanced_input.scroll_smooth, amount, direction, x, y,
                     delta_per_step, coord_space, which)

    @mcp.tool()
    def type_text_paced(text: str, delay_ms: int = 12) -> str:
        """Type Unicode text as paced key events. Newline presses Enter and tab presses Tab."""
        return _call(advanced_input.type_text_paced, text, delay_ms)

    @mcp.tool()
    def clipboard_set_table(rows: list[list], include_html: bool = False) -> str:
        """Put a structured table on this desktop's clipboard as TSV with optional HTML."""
        return _call(clipboard.set_table, rows, include_html)

    @mcp.tool()
    def clipboard_get_table() -> str:
        """Read spreadsheet cells or an HTML table from this desktop's clipboard."""
        def read_table():
            rows = clipboard.get_table()
            return {"rows": rows, "row_count": len(rows)}
        return _call(read_table)

    @mcp.tool()
    def clipboard_formats() -> str:
        """List available clipboard MIME types in this isolated desktop."""
        return _call(lambda: {"formats": clipboard.formats()})
