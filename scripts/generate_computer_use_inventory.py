#!/usr/bin/env python3
"""Audit the computer-use and related tool registrations without engine imports."""

from __future__ import annotations

import argparse
import ast
from collections import Counter
from pathlib import Path
import re
import sys

import generate_desktop_catalog as desktop_catalog


ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "computer-use/computer_use_mcp"
WINDOWS = ROOT / "windows/engine/tools_windows.py"
OUTPUT = ROOT / "docs/COMPUTER_USE_CAPABILITY_MATRIX.md"
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
MANAGED_BROWSER_TOOLS = {"browser_download", "browser_downloads", "browser_upload"}
LINUX_ADAPTER_MODULES = {
    "tools_advanced_input", "tools_screen_linux", "tools_office",
    "tools_accessibility", "tools_accessibility_linux",
}

# Record Core equivalents only where they cover the useful operation. Names
# with narrower semantics carry a short description of the relevant difference.
NATIVE_REPLACEMENTS = {
    "ask_user": "Core signed actions for authority, or ask in the conversation for clarification",
    "checkin_create": "native__schedule_create",
    "checkin_list": "native__schedule_list",
    "checkin_update": "native__schedule_update",
    "schedule_task": "native__schedule_create with a Core-managed bot profile",
    "list_schedules": "native__schedule_list",
    "cancel_schedule": "native__schedule_cancel",
    "wake_me_in": "native__schedule_create with a task-scoped delay",
    "remember": "native__memory_add for private bot memory",
    "recall": "native__memory_search for visible memory",
    "list_memories": "native__memory_list for visible memory",
    "edit_memory": "native__memory_correct for text revisions. ACL and tag changes require a separate scoped adapter.",
    "memory_correct": "native__memory_correct",
    "memory_expand": "native__memory_expand",
    "memory_timeline": "native__memory_timeline for conversation episodes",
    "memory_capture": "native__memory_add for observations. The legacy evidence and project metadata need a typed equivalent.",
    "session_search": "native__conversation_search within the current conversation",
    "history_expand": "native__conversation_search within the current conversation. Exact message sequence expansion needs a typed adapter.",
    "context_budget": "native__context_budget",
    "enter_plan_mode": "native__enter_plan_mode restricts only the originating conversation",
    "exit_plan_mode": "native__exit_plan_mode lifts only the caller's self-imposed restriction; inherited and user restrictions remain",
    "present_plan": "native__present_plan binds signed approval to the exact current task, policy revision and complete proposal",
    "todo_write": "native__todo_write persists an owned task checklist; presentation never grants authority",
    "todo_read": "native__todo_read reads the originating conversation's current-task checklist",
    "todo_clear": "native__todo_clear clears only the originating conversation's checklist",
    "session_context": "The model can use native__memory_search and native__workspace_list independently.",
    "calendar_suggest": "native__calendar_suggest",
    "connector_query": "Typed native__calendar_events, gmail_recent, drive_recent, github_pulls, github_pull, canvas_courses and canvas_assignments cover scoped reads.",
    "connector_action": "Typed native__calendar_create and github_merge use signed actions with exact targets.",
    "team_list": "native__team_directory with per-bot visibility",
    "team_hire": "team__propose_specialist for the executive with signed review",
    "team_propose_model": "team__set_specialist_model for the executive with signed review",
    "inbox_send": "native__inbox_send with exact teammate and task scope",
    "inbox_read": "native__inbox_list or native__inbox_thread",
    "inbox_ack": "native__inbox_ack",
    "briefing_now": "native__briefing_run for the executive briefing",
    "create_skill": "native__skill_create for reviewed Markdown content",
    "list_skills": "native__skills_list",
    "get_skill": "native__skill_read",
    "skill_load": "native__skill_read for guidance. Expanding arguments or executing procedures requires a scoped adapter.",
    "queue_list": "native__task_list and native__task_get for assigned tasks",
    "render_widget": "render_widget for durable conversation widgets with a validated data-only payload",
}

LEGACY_EXCEPTIONS = {
    "vault_list": ("Secure adapter needed", "Return per-bot approved origin/profile labels from Core without exposing protected profile files."),
    "vault_login": ("Secure adapter needed", "Use an isolated protected profile and credential broker. Enforce the same restrictions across script, CDP, terminal, clipboard, OCR, screenshots and accessibility."),
    "browser_profile_use": ("Secure adapter needed", "Keep protected profile selection inside the broker. Ordinary personal Chromium persistence is already available."),
    "monitor": ("Secure adapter needed", "Use a scoped durable monitor with output filtering and cancellation. bg_start/bg_wait cover bounded process execution and exit."),
    "watch": ("Secure adapter needed", "Use a scoped durable watcher with output filtering and cancellation. Recurring native tasks cover periodic observation without a command watcher."),
    "send_file": ("Secure adapter needed", "Core supports revision-checked workspace publication and screenshot sharing. Binary publication needs an exact file and recipient broker."),
    "phone_tool": ("Intentionally excluded", "Generic phone dispatcher would bypass typed per-operation, destination and action controls."),
    "request_approval_by_phone": ("Native equivalent", "Use Core's signed approval path for tool authority."),
    "video_setup": ("Intentionally excluded", "Dependency installation and global prewarming remain packaging/operator work."),
    "video_configure": ("Intentionally excluded", "Host video configuration and shared cache clearing remain operator work."),
    "agent_wait": ("Secure adapter needed", "Core owns durable continuation and worker status. A bounded worker-exit wait adapter is missing."),
    "agent_committee": ("Secure adapter needed", "Core supports explicit workers. Multi-agent fanout needs a budget and parent/child authority checks."),
    "agent_moa": ("Secure adapter needed", "Core supports explicit workers. Automatic advisor fanout needs a budget and parent/child authority checks."),
    "priority_hold": ("Secure adapter needed", "Native inbox can ask a teammate to defer. A durable hold needs overlap and expiry checks."),
    "life_update": ("Intentionally excluded", "Executive-level life model editing requires a typed Core surface and user authority."),
    "proactive_settings": ("Intentionally excluded", "Quiet hours and execution budgets are user-owned Core settings."),
    "mode_set": ("Intentionally excluded", "Personal safety and quiet modes are user-owned settings."),
    "set_goal": ("Secure adapter needed", "Scope goal changes to the originating task and authenticate the session identifier."),
    "forget": ("Secure adapter needed", "Native memory correction preserves history. Deletion needs its own ownership and policy checks."),
    "pin_skill": ("Secure adapter needed", "Native skill reads cover discovery. Changing library metadata requires authorization."),
    "list_archived_skills": ("Secure adapter needed", "Limit archived library reads to visible scopes."),
    "unarchive_skill": ("Secure adapter needed", "Reactivating dormant procedures needs a reviewed library operation."),
    "edit_skill": ("Secure adapter needed", "Native creation and read controls are available. Editing needs reviewed ownership and revision checks."),
    "remove_skill": ("Secure adapter needed", "Removal requires a typed, ownership-checked library action."),
    "queue_add": ("Secure adapter needed", "Native schedule and inbox cover deferred or delegated work. Queue writes need task ownership enforcement."),
    "queue_cancel": ("Secure adapter needed", "Native action cancellation applies to the current conversation. Task cancellation needs a scoped task authority check."),
    "task_checkpoint": ("Secure adapter needed", "Checkpoints need explicit task ownership, durable state and version checks."),
}

WINDOWS_GROUPS = {
    "input": "mouse_drag_smooth mouse_click_ex mouse_down mouse_up key_down key_up input_release_all mouse_hover mouse_position scroll_smooth type_text_paced",
    "visual": "wait_for_screen_change wait_for_screen_idle window_screenshot screen_ocr screen_find_text click_text",
    "clipboard": "clipboard_set_table clipboard_get_table clipboard_formats",
    "spreadsheet": "sheet_paste_table sheet_read_selection sheet_goto sheet_read_range sheet_set_cell sheet_active_cell sheet_shortcut",
    "semantic": "ui_tree ui_find ui_focused ui_element_at ui_click ui_set_value ui_toggle ui_expand ui_select",
    "office": "office_status office_open excel_read_range excel_write_range excel_run word_read word_insert word_find_replace word_save_as ppt_list_slides ppt_add_slide ppt_set_text ppt_export",
}

WINDOWS_ALTERNATIVES = {
    "input": "Use the isolated compositor's virtual pointer and keyboard. Release input when ownership ends.",
    "visual": "Use compositor-owned pixels and window bounds. OCR needs local text coordinates and click target revalidation.",
    "clipboard": "Use the private Wayland clipboard and preserve supported MIME selections.",
    "spreadsheet": "Use a verified Calc or browser spreadsheet adapter with selection and result readback.",
    "semantic": "Use a per-desktop AT-SPI bus and reject stale or foreign element IDs.",
    "office": "Use a private LibreOffice UNO connection and verify written output in the intended document.",
}

LINUX_ADAPTER_DETAILS = {
    "input": "Own Sway/Wayland virtual seat and live input lease. Pointer position tracks the virtual pointer.",
    "visual": "Own compositor and grim. OCR requires Tesseract. Clicking requires current input ownership.",
    "clipboard": "Own Wayland clipboard and wl-copy/wl-paste with an explicit MIME allowlist.",
    "spreadsheet": "Managed visible LibreOffice Calc, system PyUNO and GTK3 Wayland VCL. Browser spreadsheets use browser tools.",
    "semantic": "Per-desktop accessibility bus, supported AT-SPI application and validated object identity. Chromium and terminals use their separately scoped browser or input tools.",
    "office": "Managed visible LibreOffice Calc, Writer or Impress with system PyUNO and GTK3 Wayland VCL, private pipe and bot-owned files.",
}

PORTED_OPERATION_TESTS = {
    "mouse_drag_smooth": "Hold and release across a timed path and verify the app received the drop at the requested point.",
    "mouse_click_ex": "Verify double-click and modifier clicks with an input listener in the intended app.",
    "mouse_down": "Observe held-button motion. Revoke ownership and confirm release without another model call.",
    "mouse_up": "Release the exact held button at the requested point and verify the resulting app state.",
    "key_down": "Observe a modifier held across calls and auto-released by timeout or revocation.",
    "key_up": "Observe a released modifier and correct subsequent unmodified typing.",
    "input_release_all": "Hold a key and button together and verify both release. Check subsequent input.",
    "mouse_hover": "Verify the requested point and dwell produce the expected tooltip.",
    "mouse_position": "Move the virtual pointer and compare the result to the compositor coordinate.",
    "scroll_smooth": "Verify both axes and fractional increments in a live scrolling view.",
    "type_text_paced": "Read back mixed Unicode, tab and newline and measure the delivered pacing.",
    "wait_for_screen_change": "Trigger a delayed visible change in a selected region and verify detection plus unchanged timeout.",
    "wait_for_screen_idle": "Start and stop animation. Verify the quiet interval before the tool returns idle.",
    "window_screenshot": "Compare actual target-window pixels, crop size and coordinate mapping with desktop capture.",
    "screen_ocr": "Verify visible text, confidence, bounding boxes and reuse on unchanged pixels.",
    "screen_find_text": "Find multiple occurrences of a visible phrase and verify desktop coordinates and exact-match behavior.",
    "click_text": "Click the selected occurrence, verify the app state and refuse a stale target.",
    "clipboard_set_table": "Paste a table with multiline cells into a real app and inspect advertised MIME alternatives.",
    "clipboard_get_table": "Copy from a real app and verify structured rows, empty cells and Unicode.",
    "clipboard_formats": "Offer text, HTML and image selections and compare the reported MIME types.",
    "sheet_paste_table": "Paste mixed values and formulas and read the exact affected cells back from Calc.",
    "sheet_read_selection": "Select a populated range and compare actual selected values with the report.",
    "sheet_goto": "Navigate to a fully qualified cell reference and check the active sheet/range.",
    "sheet_read_range": "Read a quoted sheet name and range and compare the original document values.",
    "sheet_set_cell": "Write one formula, verify formula/result and ensure surrounding cells are unchanged.",
    "sheet_active_cell": "Change the live selection in the app and verify the reported address.",
    "sheet_shortcut": "Verify supported action effects on selection, formatting or document state and explicit refusal for unsupported shortcuts.",
    "ui_tree": "Read real role, label, state and geometry for controls in an authorized native window.",
    "ui_find": "Find the intended labeled control among same-role elements and verify no unrelated window appears.",
    "ui_focused": "Focus an actual text field and verify its stable ID plus editable state.",
    "ui_element_at": "Inspect the control at a screenshot-derived point and verify its identity and bounds.",
    "ui_click": "Invoke a live button by ID, verify the resulting UI state and refuse a stale ID.",
    "ui_set_value": "Set a value through the native accessibility interface and confirm app readback.",
    "ui_toggle": "Toggle a checkbox and read its checked state after each transition.",
    "ui_expand": "Expand and collapse a supported control and verify state/readback.",
    "ui_select": "Select an accessible item and verify the new selection in the application.",
    "office_status": "Observe missing dependency and running-state detection and compare actual managed document IDs.",
    "office_open": "Open a supported file in a visible Office window and confirm content and document identity.",
    "excel_read_range": "Read true spreadsheet values and formulas from a named worksheet.",
    "excel_write_range": "Write a block and verify its formulas, values and unaffected neighboring cells.",
    "excel_run": "Run workbook and worksheet operations. Check actual output for saves and actual state for navigation and recalc.",
    "word_read": "Read a real document containing known Unicode text and compare text and truncation.",
    "word_insert": "Insert at known positions in a live Writer document and verify content readback.",
    "word_find_replace": "Replace requested matches and verify match count, nonmatches and resulting document.",
    "word_save_as": "Save to DOCX or ODT and independently reopen the file to verify the edited text.",
    "ppt_list_slides": "Compare live slide and shape indexes with a known presentation.",
    "ppt_add_slide": "Create a slide at the requested index and verify new title/body as well as adjacent slides.",
    "ppt_set_text": "Edit one named or indexed shape and verify adjacent shapes are unchanged.",
    "ppt_export": "Reopen an exported ODP/PPTX and verify content. Check PDF structure and visible output.",
}

PORTED_OPERATION_LIMITS = {
    "sheet_shortcut": "Only commands with verified Calc effects are accepted. Use authorized interactive keyboard input for other shortcuts.",
    "ui_element_at": "Target lookup is foreground-bound because a window list cannot prove stacking.",
    "type_text_paced": "Release held keys before loading a separate Unicode keymap.",
    "window_screenshot": "The crop reflects visible composited pixels, including overlapping windows.",
}

NATIVE_POLICIES = {
    "Memory": "Bot ownership and memory visibility/ACLs",
    "History": "Own conversation",
    "Team": "Teammate grants, inbox ownership and trust domains",
    "Schedule": "Own schedule and scoped action policy",
    "Briefing": "Executive identity and action policy",
    "Skill": "Visible Core library with reviewed writes",
    "Workspace": "Workspace ACL, broker and exact file revision",
    "Coding": "Workspace grant, offline snapshot and action policy",
    "Connector": "Connected account, per-bot scope and exact target. Writes may require signed approval.",
    "Desktop": "Own computer or executive Core metrics scope",
    "Tasks": "Assigned task ownership",
    "Actions": "Originating conversation and live action authorization",
    "Communication": "Active managed worker and verified parent conversation; scoped, rate-limited updates",
    "Clock": "Authenticated conversation",
    "Permissions": "Authenticated bot with signed authorization for grant changes",
    "Planning": "Own conversation and current signed task; inherited restrictions remain. Plan approval binds the exact task, proposal and policy revision. Checklists grant no authority.",
}


def is_decorator(node: ast.AST, name: str) -> bool:
    if not isinstance(node, ast.Call):
        return False
    if isinstance(node.func, ast.Name):
        return node.func.id == name
    return isinstance(node.func, ast.Attribute) and node.func.attr == name


def registration_name(decorator: ast.Call, fallback: str) -> str:
    for keyword in decorator.keywords:
        if keyword.arg == "name":
            return ast.literal_eval(keyword.value)
    if decorator.args:
        return ast.literal_eval(decorator.args[0])
    return fallback


def registrations(path: Path, decorator: str = "tool") -> dict[str, ast.FunctionDef | ast.AsyncFunctionDef]:
    """Recognize decorated tools and direct mcp.tool()(function) calls."""
    nodes = list(ast.walk(ast.parse(path.read_text())))
    definitions = {node.name: node for node in nodes if isinstance(node, FUNCTIONS)}
    tools = {}

    def record(name, function):
        if name in tools:
            raise ValueError(f"{path}: duplicate registration for {name}")
        tools[name] = function

    for function in definitions.values():
        for node in function.decorator_list:
            if is_decorator(node, decorator):
                record(registration_name(node, function.name), function)
    for node in nodes:
        if (isinstance(node, ast.Call) and is_decorator(node.func, "tool")
                and len(node.args) == 1 and isinstance(node.args[0], ast.Name)):
            function = definitions[node.args[0].id]
            record(registration_name(node.func, function.name), function)
    return tools


def engine_registrations() -> dict[str, dict[str, ast.FunctionDef | ast.AsyncFunctionDef]]:
    """Follow registration imports, including browser visual's nested call."""
    sources = [(ENGINE / "server.py", "")]
    result = {}
    while sources:
        path, module = sources.pop(0)
        if module:
            if module in result:
                continue
            result[module] = registrations(path)
        for node in ast.walk(ast.parse(path.read_text())):
            if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                    and node.func.attr == "register" and isinstance(node.func.value, ast.Name)
                    and node.func.value.id.startswith("tools_")):
                name = node.func.value.id
                sources.append((ENGINE / f"{name}.py", name))
    return result


def c_string(pattern: str) -> str:
    return r'"(' + pattern + r')"'


def native_registrations() -> list[tuple[str, str, str, str]]:
    path = ROOT / "daemon/src/ControlServerNativeTools.cpp"
    source = path.read_text().split("static const QList<NativeTool> tools = {", 1)[1].split("return tools;", 1)[0]
    literal = r'"(?:[^"\\]|\\.)*"'
    pattern = (
        r'^        \{' + c_string(r"\w+") + r", " + literal + r",\s*" +
        c_string(r'(?:[^"\\]|\\.)*') + r",\s*" +
        c_string(r"[\w.]+") + r", Family::(\w+)"
    )
    rows = re.findall(pattern, source, re.M)
    if len(rows) != source.count("Family::"):
        raise ValueError("Could not parse the whole native registry")
    return rows


def cell_text(value: str) -> str:
    return value.replace("|", r"\|").replace("<", "&lt;").replace(">", "&gt;")


def concise(description: str) -> str:
    opening = " ".join(description.split("\n\n", 1)[0].split())
    sentence = re.split(r"(?<=[.?!]) (?=[A-Z])|;", opening, maxsplit=1)[0]
    return cell_text(sentence)


def item(name: str) -> str:
    return f"`{name}`"


def purpose(function: ast.FunctionDef | ast.AsyncFunctionDef) -> str:
    return concise(ast.get_docstring(function) or function.name.replace("_", " "))


def table(headers: tuple[str, ...], rows) -> str:
    cells = ["| " + " | ".join(headers) + " |", "| " + " | ".join(["---"] * len(headers)) + " |"]
    for row in rows:
        cells.append("| " + " | ".join(row) + " |")
    return "\n".join(cells) + "\n"


def legacy_disposition(name: str, module: str) -> tuple[str, str]:
    if name in NATIVE_REPLACEMENTS:
        return "Native equivalent", NATIVE_REPLACEMENTS[name]
    if name in LEGACY_EXCEPTIONS:
        return LEGACY_EXCEPTIONS[name]
    if name.startswith("proxmox_"):
        return "Intentionally excluded", "Requires an independently authorized Proxmox operator with infrastructure authority."
    if name.startswith("hooks_"):
        return "Intentionally excluded", "Host lifecycle hooks can run commands under the daemon identity. Use an explicitly scoped desktop action when appropriate."
    if module == "tools_tui_ops":
        return "Platform-specific", "Applies only to the frozen legacy terminal-client layout."
    if module == "tools_commands":
        return "Secure adapter needed", "Use a user-reviewed Core skill for reusable guidance. Writing shared slash commands requires its own scoped library operation."
    if module == "tools_todo":
        return "Secure adapter needed", "Core assigned tasks and chat widgets cover narrower cases. Standalone checklist mutations need owned task-local persistence."
    if module == "tools_widgets":
        return "Secure adapter needed", "Validated conversation render_widget covers presentation. Canvas, archive, home and live-job state need typed scopes."
    if module == "tools_plan":
        return "Secure adapter needed", "Core already controls Observe/Plan/Auto and signed permissions. Publishing a plan or changing modes needs a typed Core operation."
    if module == "tools_workflows":
        return "Secure adapter needed", "Native schedules cover time triggers. Webhooks and other triggers need exact task scope and credential handling."
    if module == "tools_video":
        return "Secure adapter needed", "Authorize the exact local file or source, provision optional transcode dependencies and report actual media processing."
    if module == "tools_phone":
        if name in {"red_alert", "twilio_register_inbound_agent", "twilio_screening_enable",
                    "twilio_screening_disable", "twilio_allowlist_add", "twilio_set_user_number",
                    "set_voice_profile", "twilio_allowlist_list"}:
            return "Intentionally excluded", "Phone operator settings or special escalation need their separate local authority."
        return "Secure adapter needed", "Use a typed phone operation with exact call/thread/destination scope and Phone Permissions."
    if name in {"agent_create", "agent_list", "agent_get", "agent_remove"}:
        return "Secure adapter needed", "Standalone agent-library management needs separate scopes from Core worker templates."
    raise ValueError(f"Missing disposition for {module}.{name}")


def engine_verification(name: str, module: str) -> str:
    if module in LINUX_ADAPTER_MODULES:
        return PORTED_OPERATION_TESTS.get(name, "Real isolated application state and an invalid or foreign target")
    if module in {"tools_browser", "tools_browser_visual"}:
        return "Chromium bridge, tab/origin binding and visible effect"
    if module == "tools_desktop":
        if name.startswith("clipboard_"):
            return "Private selection round-trip and host noninterference"
        if name.startswith(("window_", "workspace_")):
            return "Real compositor window/workspace state and stale target refusal"
        if name.startswith(("mouse_", "key_", "scroll", "type_text")):
            return "Real input recipient, visible effect and lease cancellation"
        return "Live compositor/application state and gateway authorization"
    if module == "tools_bg":
        return "Real process exit/output, cancellation and restart reconciliation"
    if module == "tools_lsp":
        return "Real language server result for an authorized path"
    if module == "tools_jarvis_ops":
        return "Authenticated MCP and per-role Core state or explicit denial"
    return "Live platform and authorized service state or explicit denial"


def exposed(name: str) -> str:
    return "computer_use__" + ("inspect_desktop" if name == "desktop_screenshot" else name)


def engine_rows(modules, catalog):
    for module, tools in sorted(modules.items()):
        for name, function in sorted(tools.items()):
            if name in catalog:
                gateway = exposed(name)
                state = "Supported"
                if name in desktop_catalog.CORE_WORKERS:
                    policy = "Parent identity, task/worker ownership and delegated scope"
                    platform = "Core worker adapter and standalone daemon proxy"
                elif name in desktop_catalog.CORE_PHONE:
                    policy = "Phone Permissions, connected service and destination authorization"
                    platform = "Core phone adapter and standalone service proxy"
                else:
                    policy = "Signed own-desktop grant, current task and input lease"
                    platform = "Linux Core and standalone engines on Linux and Windows"
                group = next((key for key, names in WINDOWS_GROUPS.items() if name in names.split()), "")
                if module in LINUX_ADAPTER_MODULES:
                    platform = "Linux adapter with any Windows counterpart listed below"
                    if group:
                        policy += ". " + LINUX_ADAPTER_DETAILS[group]
                elif name in MANAGED_BROWSER_TOOLS:
                    platform = "Managed Linux Chromium bridge"
                if name.startswith("browser_"):
                    policy += ", exact browser/tab/origin"
                if name in {"bg_start", "browser_eval", "browser_cdp", "browser_upload", "browser_dialog_respond", "desktop_reset"}:
                    policy += ". Sensitive action policy applies."
                if name == "app_launch":
                    policy += ". Arbitrary command arguments use action policy."
            else:
                state, policy = legacy_disposition(name, module)
                gateway = "—"
                platform = "Standalone Linux/Windows registration subject to dependencies and policy"
                if state == "Native equivalent":
                    gateway = "See equivalent"
            yield (item(name), purpose(function), platform, item(gateway) if gateway.startswith("computer_use__") else gateway,
                   state, cell_text(policy), engine_verification(name, module))


def windows_rows(tools, shared, catalog):
    for name, function in sorted(tools.items()):
        group = next((key for key, names in WINDOWS_GROUPS.items() if name in names.split()), "")
        if name in shared and name in {"desktop_calibrate", "desktop_reset"}:
            yield (item(name), purpose(function), "Separate Windows and shared Linux backends",
                   item(exposed(name)), "Supported by both backends", "Own desktop scope. Reset requires action policy.",
                   "Real coordinate mapping or verified reset of authorized windows")
            continue
        if not group:
            raise ValueError(f"Missing Windows disposition for {name}")
        if name in catalog:
            platform = "Windows standalone and Linux Core"
            gateway = item(exposed(name))
            disposition = "Linux adapter registered. Runtime evidence required."
        elif name in shared:
            platform = "Windows and Linux engine registrations"
            gateway = "—"
            disposition = "Gateway integration needed"
        else:
            platform = "Windows standalone"
            gateway = "—"
            disposition = "Linux implementation and gateway integration needed"
        details = LINUX_ADAPTER_DETAILS[group] if name in catalog else WINDOWS_ALTERNATIVES[group]
        if name in catalog and name in PORTED_OPERATION_LIMITS:
            details += " " + PORTED_OPERATION_LIMITS[name]
        yield (item(name), purpose(function), platform, gateway, disposition, details,
               PORTED_OPERATION_TESTS[name] + " Repeat on Windows and Linux.")


def native_rows(natives):
    for name, purpose, method, family in natives:
        operating_system = ("Linux Core" if family == "Coding" else
                            "Unix Core" if name == "github_submit_changes" else "Linux/Windows Core")
        yield (item("native__" + name), concise(purpose), operating_system, item(method), "Supported by Core",
               NATIVE_POLICIES[family], "Authenticated MCP, actual Core/resource state and denied role")


BRIDGE_OPERATIONS = {
    "ping": ("Extension health and reconnect probe", "Internal transport"),
    "control.cancel": ("Cancel in-flight bridge commands and release held input", "Internal lifecycle"),
    "control.user": ("Pause automation when the human holds input", "Internal lifecycle"),
    "tabs.list": ("List tabs visible to the authorized browser instance", "browser_tabs"),
    "tabs.document": ("Identify the active Chrome document, tab and window for paired-device action authorization", "browser_bind_tab"),
    "tabs.create": ("Open a tab", "browser_tab_new"),
    "tabs.activate": ("Focus a chosen tab and its window", "browser_tab_activate"),
    "tabs.close": ("Close a chosen tab", "browser_tab_close"),
    "nav.status": ("Read tab load status and document readiness", "browser_status"),
    "nav.reload": ("Reload a chosen tab and wait for load", "browser_reload where registered"),
    "nav.goto": ("Navigate and optionally wait for load", "browser_navigate"),
    "nav.history": ("Inspect entries in the selected tab's navigation history", "browser_history"),
    "windows.list": ("List browser windows and their bounds", "browser_windows"),
    "windows.create": ("Open a normal browser window in the authorized browser", "browser_window_new"),
    "page.context": ("Describe the current browser action target and fingerprint", "Internal policy lookup"),
    "page.snapshot": ("Read structured DOM and element references", "browser_snapshot"),
    "page.click": ("Resolve and activate a DOM element", "browser_click"),
    "page.type": ("Enter text in a DOM control", "browser_type"),
    "page.select": ("Choose an HTML select option", "browser_select"),
    "page.scroll": ("Scroll a page or reveal an element", "browser_scroll"),
    "page.screenshot": ("Capture the attached tab's pixels", "browser_screenshot"),
    "page.driving": ("Display driving state for the standalone extension", "Internal user visibility"),
    "page.eval": ("Evaluate explicitly authorized script in a browser tab", "browser_eval"),
    "console.read": ("Read bounded captured diagnostic messages", "browser_console"),
    "cdp.send": ("Send an explicitly authorized debugger operation", "browser_cdp"),
    "downloads.start": ("Start a browser-managed download", "browser_download"),
    "downloads.list": ("Read browser-managed download state", "browser_downloads"),
    "page.upload": ("Select approved file snapshots through a file input", "browser_upload"),
    "page.inspect": ("Capture visual geometry, focus and screenshot data", "browser_visual_inspect"),
    "page.surfaces": ("Enumerate visual surfaces and frame geometry", "Internal visual inspection"),
    "page.focus": ("Read focus and frame metadata", "Internal visual inspection"),
    "page.wait": ("Wait for document readiness or a bounded selector condition", "browser_wait"),
    "page.accessibility": ("Inspect the selected document's Chromium accessibility nodes", "browser_accessibility_snapshot"),
    "dialogs.status": ("Observe and identify a JavaScript dialog", "browser_dialog_status"),
    "dialogs.respond": ("Resolve an identified JavaScript dialog", "browser_dialog_respond"),
    "input.sequence": ("Deliver visual pointer, keyboard and trusted text events", "browser_*_xy, browser_key_press, browser_type_trusted and browser_input_release"),
}

CONTENT_OPERATIONS = {
    "sensitiveSurface": "Refuse observation while a visible credential field is present",
    "context": "Resolve control metadata for policy and fingerprint binding",
    "snapshot": "Serialize relevant page elements and stable references for the current snapshot",
    "clickPoint": "Resolve and scroll a targeted element before providing viewport coordinates",
    "verifyPoint": "Revalidate that a click point still targets the intended visible element",
    "click": "Focus and activate the selected DOM element",
    "type": "Enter text while preserving input/change semantics",
    "select": "Change the selected HTML option and emit DOM events",
    "upload": "Select verified file bytes using a bound paired Chrome input",
    "readExpression": "Evaluate limited read-only paired Chrome document expressions",
    "scroll": "Reveal a referenced control or scroll the document",
    "pointAt": "Move the visible takeover cursor to a dispatched event",
    "driving": "Set explicit active driving state",
    "__jarvis_driving": "Latch the standalone driving banner across document loads",
}

MESSAGES = {
    "cu-reconnect": "Refresh the extension's engine WebSocket",
    "cu-status": "Read bridge connection and endpoint status for extension UI",
    "cu-tabs": "Render the standalone side panel's current tab picker",
    "jarvis-driving-query": "Read the driving banner's current latch",
    "jarvis-driving": "Set driving state and notify the standalone content script",
    "hello": "Announce bridge version and capabilities for an authenticated socket",
}

EXTENSIONS = ("computer-use/extension", "extension")


def presence(members) -> str:
    return "Both copies" if len(members) == len(EXTENSIONS) else ("Core bridge" if EXTENSIONS[0] in members else "Standalone extension")


def extension_inventory() -> str:
    commands, content, messages = {}, {}, {}
    for directory in EXTENSIONS:
        source = ROOT / directory
        worker = (source / "sw.js").read_text()
        visual = (source / "visual.js").read_text().split("const VISUAL_HANDLERS = {", 1)[1].split("};", 1)[0]
        names = re.findall(r'^  async (?:"([\w.]+)"|(\w+))\(', worker, re.M)
        if (source / "page_tools.js").is_file():
            page_handlers = (source / "page_tools.js").read_text().split("const PAGE_TOOL_HANDLERS = {", 1)[1]
            names.extend(re.findall(r'^  async (?:"([\w.]+)"|(\w+))\(', page_handlers, re.M))
        local = re.findall(r'msg\.method === "([\w.]+)"', worker)
        for name in {quoted or plain for quoted, plain in names} | set(local) | set(re.findall(r'^  "([\w.]+)":', visual, re.M)):
            commands.setdefault(name, set()).add(directory)
        js = (source / "content.js").read_text()
        handlers = js.split("const ACTIONS = {", 1)[1].split("\n  };", 1)[0]
        names = re.findall(r'^    (\w+):', handlers, re.M) + re.findall(r'msg\.type === "([^"]+)"', js)
        for name in names:
            content.setdefault(name, set()).add(directory)
        names = re.findall(r'msg\.type === "([^"]+)"', worker) + re.findall(r'event:\s*"([^"]+)"', worker)
        for name in names:
            messages.setdefault(name, set()).add(directory)

    rows = [(item(name), presence(members), *BRIDGE_OPERATIONS[name])
            for name, members in sorted(commands.items())]
    result = [table(("Bridge command", "Platform", "Purpose", "MCP operation or disposition"), rows)]
    rows = [(item(name), presence(members), CONTENT_OPERATIONS[name], "Internal content-script operation")
            for name, members in sorted(content.items())]
    result.append(table(("Content message", "Platform", "Purpose", "Disposition"), rows))
    rows = [(item(name), presence(members), MESSAGES[name], "Internal transport or UI operation")
            for name, members in sorted(messages.items())]
    result.append(table(("Runtime message or event", "Platform", "Purpose", "Disposition"), rows))
    side_panel = (ROOT / "extension/sidepanel.js").read_text()
    rpc = sorted(set(re.findall(r'\brpc\("([\w.]+)"', side_panel)))
    result.append(
        "The standalone side panel uses these separate authenticated Contract A operations for its UI "
        "and user decisions. Its browser picker and driving indicator use the local runtime messages above. "
        + ", ".join(map(item, rpc)) + ".\n"
    )
    return "\n".join(result)


def auxiliary_matrix() -> str:
    servers = {
        "jarvis-mcp/jarvis_mcp/tools_jarvis.py": ("_tool", "External orchestration token for a scoped agent/repository subset or owner"),
        "outpost-mcp/outpost_mcp/tools_outpost.py": ("tool", "Enrolled Outpost and brokered operator identity for execution, capture and revoke"),
        "proxmox-mcp/proxmox_mcp/tools_proxmox.py": ("tool", "Independent Proxmox service identity and restricted inventory or full mode"),
        "proxmox-mcp/proxmox_mcp/tools_operator.py": ("tool", "Independent Proxmox operator identity and local run level"),
    }
    rows = []
    for path, (decorator, permission) in servers.items():
        for name, function in sorted(registrations(ROOT / path, decorator).items()):
            rows.append((item(name), purpose(function), f"[{Path(path).stem}](../{path})", permission,
                         "Separate MCP server with independent authorization"))
    phone_path = "phone/server/src/mcp/tools.ts"
    source = (ROOT / phone_path).read_text().split("const TOOL_DEFINITIONS:", 1)[1]
    phone_tools = re.findall(r'^    name: "(\w+)",\n    description:\s+"((?:[^"\\]|\\.)*)",', source, re.M)
    if len(phone_tools) != len(re.findall(r'^    name: "', source, re.M)):
        raise ValueError("Could not parse the whole phone registry")
    for name, description in sorted(phone_tools):
        gateway = item(exposed(name)) if name in desktop_catalog.CORE_PHONE else "Separate phone service"
        rows.append((item(name), concise(description), f"[phone server](../{phone_path})",
                     "Phone service agent/admin token or explicit loopback development endpoint", gateway))
    return table(("Operation", "Purpose", "Server implementation", "Permission boundary", "Disposition"), rows)


GATEWAY_AUXILIARY = {
    "computer_use__desktop_wake": ("Start or wake the bot's personal desktop", "Own computer and task on Linux Core"),
    "computer_use__share_desktop_screenshot": ("Publish actual desktop pixels to the authorized conversation", "Own desktop, standing identity and conversation attachment policy"),
    "render_widget": ("Publish validated chat widgets", "Standing conversation and widget policy"),
    "team__configure_connectors": ("Show a trusted account setup card", "Executive or setup eligibility"),
    "team__list_bots": ("Read standing bot configuration", "Executive or setup eligibility"),
    "team__propose_specialist": ("Propose an editable specialist", "Executive and signed approval"),
    "team__set_specialist_model": ("Propose a specialist model profile", "Executive and signed approval"),
    "team__configure_specialist": ("Propose a personality change", "Executive and signed approval"),
    "team__setup_card": ("Present a trusted setup card", "Setup eligibility and reviewed writes"),
    "fleet__route": ("Select an enrolled destination", "Matching fleet grant for selection. Execution requires separate authority."),
}


def render() -> str:
    modules = engine_registrations()
    old_overrides = {"desktop_calibrate", "desktop_reset"}
    shared = set().union(*(tools.keys() for tools in modules.values()))
    if sum(map(len, modules.values())) != len(shared):
        raise ValueError("Duplicate tools in the shared engine registration path")
    windows = registrations(WINDOWS)
    native = native_registrations()
    catalog = {tool["name"] for tool in desktop_catalog.catalog()}
    if missing := catalog - shared:
        raise ValueError(f"Gateway schemas without a shared engine registration: {sorted(missing)}")
    linux_adapters = {
        name: function for module, tools in modules.items() if module in LINUX_ADAPTER_MODULES
        for name, function in tools.items()
    }
    compatible = linux_adapters.keys() & windows.keys()
    for name in compatible:
        linux_schema = desktop_catalog.tool_schema(linux_adapters[name])["inputSchema"]
        windows_schema = desktop_catalog.tool_schema(windows[name])["inputSchema"]
        if linux_schema != windows_schema:
            raise ValueError(f"Windows and Linux argument schemas differ for {name}")
    windows_registry = (shared - linux_adapters.keys() - MANAGED_BROWSER_TOOLS) | windows.keys()
    gateway_count = len(catalog) + 2
    without_phone = gateway_count - len(desktop_catalog.CORE_PHONE & catalog)

    counts = [
        ("Linux/shared Python engine source registrations", "226", str(len(shared))),
        ("Distinct Windows registrations, with Linux-only tools omitted", "272", str(len(windows_registry))),
        ("Source union across Windows and Linux", "275", str(len(shared | windows.keys()))),
        ("Windows-specific registrations", "51", str(len(windows))),
        ("Windows operations absent from the shared engine", "49", str(len(windows.keys() - shared))),
        ("Windows operations with matching Linux adapter argument schemas", "0", str(len(compatible))),
        ("Personal computer gateway without phone service", "68", str(without_phone)),
        ("Personal computer gateway including conditional phone", "73", str(gateway_count)),
        ("Typed Core registry on Linux", "55", str(len(native))),
        ("Typed Core registry on Windows", "54", str(len(native) - 1)),
    ]
    source_names = ("Operation", "Purpose", "Platform implementation", "Core gateway", "Disposition", "Permission, gap or equivalent", "Real acceptance criterion")
    by_module = [
        (module, str(len(tools)), str(len(tools.keys() & catalog)))
        for module, tools in sorted(modules.items())
    ]
    if not old_overrides <= windows.keys() & shared:
        raise ValueError("The documented Windows overrides changed")
    heading = """<!-- Generated by scripts/generate_computer_use_inventory.py. -->
# Cross-platform computer-use capability matrix

Baseline is `0bad3670` on main. It includes [#758](https://github.com/CrazyMan28/cindro/pull/758),
[#763](https://github.com/CrazyMan28/cindro/pull/763), [#764](https://github.com/CrazyMan28/cindro/pull/764),
[#765](https://github.com/CrazyMan28/cindro/pull/765) and [#766](https://github.com/CrazyMan28/cindro/pull/766).
Regenerate with `env -u PYTHONPATH python3 scripts/generate_computer_use_inventory.py`.
Add `--check` to verify the checked-in matrix. The current column counts source
registrations. A listed implementation can still require an application, a service or a
current permission.

"""
    parts = [heading, table(("Catalog", "Baseline", "Current source"), counts), """
The Windows totals combine the applicable shared server operations and Windows
additions. Windows re-registers `desktop_calibrate` and `desktop_reset`. The source
union includes managed Linux Chromium transfer tools that do not register on
Windows. Authenticated loopback MCP `tools/list` against baseline source returned
223 standard Linux schemas and 226 in managed-browser mode. Adding the Windows
registry to the standard Linux engine in the same protocol probe returned 272
names. Windows application and OS behavior requires a real Windows run.
In the parity source engine the same Linux protocol probe returned 280
standard schemas and 283 managed schemas. The probe checks live discovery.
Desktop and application results have separate functional acceptance criteria.
The approved Linux computer descriptions and model-facing schemas belong to the Linux Core
gateway, even when a Windows or Android client displays the same conversation.
The baseline gateway total is 61 engine operations, five worker adapters, five
conditional phone adapters and two Core wrappers. Tool discovery can filter
these per bot, task, provider, dependency and authorization.

## Source, permission and acceptance notes

- [Personal desktop isolation](adr/0006-personal-desktop-isolation.md) defines
  the namespace, filesystem, network, signing and input lease boundaries.
- [Windows runtime](../windows/engine/server_windows.py) replaces shared desktop
  backends and adds [Windows tools](../windows/engine/tools_windows.py). Windows
  and Linux acceptance requires each operation to produce the stated real effect.
- [Core gateway](../daemon/src/ControlServerDesktopGateway.cpp) owns signed
  dispatch and uses the [native action manager](../daemon/src/ControlServerActions.cpp).
  [Desktop MCP Studio](../desktop/qml/McpPage.qml) reads the policy matrix.
  [Android](../android/app/src/main/java/com/cindro/app/net/JarvisRepository.kt)
  reads the native matrix and uses paired desktop viewing/input RPCs.
- [Device transport](adr/0002-device-transport.md) distinguishes advertised
  capabilities from user-authorized lending. [E22.02](redesign/DECISIONS.md#e2202-what-the-pc-lends-and-routing-to-it)
  distinguishes isolated laptop applications, real-screen and file access.
  [TaskRouter](../core/src/TaskRouter.cpp) selects a device based on grants and
  availability. The baseline Outpost agent advertises its local command and
  screenshot capabilities. Core personal desktop schemas default to Linux Core.
  See [#571](https://github.com/CrazyMan28/cindro/issues/571) and
  [#585](https://github.com/CrazyMan28/cindro/issues/585) for physical execution
  and authorization acceptance.
- [E23 acceptance](E23_ACCEPTANCE.md) records real Linux Sway/Chromium and MCP
  tests, protocol fixtures, historical per-bot discovery and outstanding
  installed-device testing. The criteria below are a test matrix. A live pass
  must be recorded against a revision and target. Windows, Fedora laptop,
  Office, authorized vault and authenticated-model acceptance require their
  corresponding live environments.

## Shared engine sources

""", table(("Registration module", "Tools", "Generated gateway schemas"), by_module), """
## Shared Python engine

""", table(source_names, engine_rows(modules, catalog)), """
## Windows additions and replacements

""", table(source_names, windows_rows(windows, shared, catalog)), """
## Typed Core registry

""", table(source_names, native_rows(native)), """
## Gateway wrappers and other built-ins

""", table(("Gateway operation", "Purpose", "Permission and platform"),
           [(item(name), *details) for name, details in GATEWAY_AUXILIARY.items()]), """
## Browser extension protocol

[Core's computer-use bridge](../computer-use/extension/sw.js) and the
[standalone side-panel extension](../extension/sw.js) are separate trees.
Both include visual input. Core binds capability use to its managed browser,
current tab and origin. The standalone extension uses its separately authorized
browser/engine connection. Script evaluation, raw CDP, uploads and
side-effecting actions require the relevant current authorization. A missing
counterpart is a platform integration gap if the operation is relevant there.
Test managed reconnect, command cancellation, held input release, tab/origin
changes during an action, and permanent explicit target selection in addition
to testing actual visible browser effects.

""", extension_inventory(), """
The `managed.js` session watcher authenticates and reconciles local bridge
sockets. Core's browser engine sends command IDs and receives either structured
results or errors. The side panel separately speaks the daemon's authenticated
conversation RPC, with editing and chat routes scoped to that surface.
Baseline main lacked first-class history inspection, browser window management,
dialog handling and accessibility tree operations. The tables show current
handlers and their corresponding schemas. Managed profiles are a browser boundary.
Downloads and uploads use the managed Core bridge. A standalone browser transfer
needs a separate authorized file broker.
The standalone vault tools need a separate protected Core integration.

## Laptop and Outpost execution targets

| Operation | Advertised route | Local and Core prerequisites | Acceptance |
| --- | --- | --- | --- |
| Fleet selection | `fleet__route` | Online enrolled identity and current fleet grants | Disconnect and reconnect, then verify that the old connection grant cannot select or execute on its replacement |
| Terminal command | `outpost_exec` and Outpost `exec` | Local shell support and explicit exec opt-in, exact enrolled connection and Core action authority | Execute a real bounded command, inspect its output, revoke permission and verify process-tree cancellation |
| Real screen observation | `outpost_screenshot` and Outpost `screenshot` | Local active capture support and separate screen-lend opt-in, live selected connection and Core signed approval | Capture actual approved pixels, revoke during capture and verify reconnect requires current authority |
| Isolated laptop GUI and browser | Dedicated desktop route needed | Separate isolated desktop supervisor, per-target input lease, engine discovery and signed execution | Exercise Windows Sandbox and Fedora isolation, native/extension tools, cancellation and explicit target selection |
| Physical laptop input | Dedicated real-screen route needed | Visible local takeover indicator, separate approval, input ownership and immediate stop | Verify user-visible control, explicit hand-back and held-input release on both laptop operating systems |

The agent uses `hello` to identify the paired OS and supported, locally
permitted operations. `ping` and `pong` maintain connection state. The two
current operation kinds respond with exact request identifiers and typed
`exec_result` or `screenshot_result`. `cancel` ends a live request. A changed
configuration or lost connection invalidates that offer. An online laptop
can offer command execution or screenshot capture according to its settings
and active operating system.

## Independently authorized administration and orchestration tools

Jarvis, Outpost, Proxmox and the phone service expose separate registrations.
The owner-token-only Jarvis MCP bridge also mirrors upstream engine tools as
`jarvis_cu_<name>` when the configured upstream is reachable on startup. That
mirror uses the engine operations documented above and their own authorization.
Machine enrollment, operator credentials and service scopes require their own
grants.

""", auxiliary_matrix()]
    return "\n".join(parts).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    generated = render()
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_text() != generated:
            print("Regenerate the stale computer-use capability matrix", file=sys.stderr)
            return 1
    else:
        OUTPUT.write_text(generated)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
