"""Linux screen observation and exact text-targeted input for MCP."""

import json

from mcp.server.fastmcp import FastMCP, Image

from computer_use_mcp import desktop_authorization, screen_linux
from computer_use_mcp.desktop_control import input_guard
from computer_use_mcp.tools_browser import redact_browser_result


def _result(operation, *args, **kwargs) -> str:
    try:
        return json.dumps(redact_browser_result(operation(*args, **kwargs)))
    except Exception as exc:
        return json.dumps({"error": str(exc)})


def register(mcp: FastMCP) -> None:
    @mcp.tool()
    def wait_for_screen_change(timeout_s: float = 10, interval_s: float = 0.4,
                               region_x: int | None = None, region_y: int | None = None,
                               region_w: int | None = None, region_h: int | None = None,
                               which: str = "active") -> str:
        """Wait for the screen or a desktop-pixel region to visibly change."""
        return _result(lambda: screen_linux.wait_screen(timeout_s, interval_s,
                       screen_linux.region(region_x, region_y, region_w, region_h), which))

    @mcp.tool()
    def wait_for_screen_idle(quiet_s: float = 1.0, timeout_s: float = 15,
                             interval_s: float = 0.3,
                             region_x: int | None = None, region_y: int | None = None,
                             region_w: int | None = None, region_h: int | None = None,
                             which: str = "active") -> str:
        """Wait for the screen or a desktop-pixel region to stay visually stable."""
        return _result(lambda: screen_linux.wait_screen(timeout_s, interval_s,
                       screen_linux.region(region_x, region_y, region_w, region_h), which, quiet_s))

    @mcp.tool()
    def window_screenshot(window: str = "foreground", max_width: int | None = None,
                          include_cursor: bool = False) -> list:
        """Capture the visible screen area of one window by window_list ID, title, or foreground.
        Set max_width=0 for native resolution. Image coordinates work with mouse tools.
        Overlapping windows may cover part of the requested window."""
        try:
            if max_width is not None and not 0 <= max_width <= 8192:
                raise ValueError("max_width must be between 0 and 8192")
            png, metadata = screen_linux.capture(window=window, max_width=max_width,
                                                include_cursor=include_cursor,
                                                update_image_coordinates=True)
            return [Image(data=png, format="png"), json.dumps(metadata)]
        except Exception as exc:
            return [json.dumps({"error": str(exc)})]

    @mcp.tool()
    def screen_ocr(window: str | None = None, region_x: int | None = None,
                   region_y: int | None = None, region_w: int | None = None,
                   region_h: int | None = None, scale: float = 2.0,
                   include_words: bool = False, lang: str | None = None) -> str:
        """Read visible screen text using local OCR. Returns desktop-pixel line boxes and confidence.
        Narrow the capture to one window or region. Set include_words for word boxes."""
        def recognize():
            result = screen_linux.read_ocr(window, screen_linux.region(
                region_x, region_y, region_w, region_h), scale, lang)
            if not include_words:
                for line in result["lines"]:
                    line.pop("words")
            return result
        return _result(recognize)

    @mcp.tool()
    def screen_find_text(text: str, window: str | None = None, exact: bool = False,
                         region_x: int | None = None, region_y: int | None = None,
                         region_w: int | None = None, region_h: int | None = None,
                         scale: float = 2.0, lang: str | None = None) -> str:
        """Find visible words or phrases, case-insensitively, with desktop-pixel boxes and centers."""
        return _result(lambda: screen_linux.find_text(text, window, exact,
                       screen_linux.region(region_x, region_y, region_w, region_h), scale, lang))

    @mcp.tool()
    def click_text(text: str, occurrence: int = 1, window: str | None = None,
                   exact: bool = False, button: str = "left", clicks: int = 1,
                   modifiers: str = "",
                   region_x: int | None = None, region_y: int | None = None,
                   region_w: int | None = None, region_h: int | None = None,
                   scale: float = 2.0) -> str:
        """Click the selected occurrence of visible text, ordered from top to bottom then left to right."""
        arguments = locals().copy()

        def click():
            from computer_use_mcp import advanced_input

            if clicks not in {1, 2, 3}:
                raise ValueError("clicks must be between 1 and 3")
            with input_guard():
                target = screen_linux.text_target(arguments)
                if (desktop_authorization.enabled() and target["fingerprint"] !=
                        desktop_authorization.browser_context().get("native_resolution")):
                    raise PermissionError("The OCR target changed or was not authorized")
                x, y = target["center"]
                outcome = advanced_input.mouse_click_ex(
                    x, y, button=button, clicks=clicks, modifiers=modifiers,
                    coord_space="desktop", which=screen_linux.desktop().kind,
                )
            return {**outcome, "clicked_text": target["text"], "matches": target["matches"],
                    "target": {key: target[key] for key in
                                          ("text", "rect", "center", "confidence", "window_id")}}
        return _result(click)
