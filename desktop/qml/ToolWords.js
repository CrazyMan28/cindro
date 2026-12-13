.pragma library
// One plain sentence per tool row in Detailed chat: a verb and an object taken
// from the tool name and its key argument ("Ran a command on office pc
// (PowerShell): Get-ChildItem", "Opened Chrome", "Read README.md"). The raw
// name and JSON stay behind the row's expander.
//
// Pure and shared: Linux and Windows load this file; Android's
// ui/chat/ToolWords.kt is a line-for-line port. Both must reproduce
// design/tool-words.json (node design/test_tool_words_qml.mjs, ToolWordsTest.kt).
// Change the words there and here and in Kotlin together.

// Flat `<group>__<tool>` prefixes that are not devices. Must include every
// ControlServer::isGatewayGroupPrefix name (design/test_design.py checks).
var GROUPS = ["native", "team", "computer_use", "computer-use", "real_screen", "remote", "setup",
              "render_widget", "fleet", "notes", "ask_user"]

// Cindro's own MCP servers. Only their `<device>__` / `<group>__` prefixes
// and execute_tool wrappers are trusted; any other server stays named in the
// sentence ("(via <server>)") so it can't pass for a Cindro device or action.
var SERVERS = ["cindro_gateway", "cindro", "gateway", "jarvis", "computer-use", "computer_use"]

var SHELLS = { "powershell": "PowerShell", "pwsh": "PowerShell", "cmd": "CMD", "gitbash": "Git Bash",
               "git_bash": "Git Bash", "git-bash": "Git Bash", "wsl": "WSL", "bash": "Bash", "zsh": "zsh", "sh": "sh" }

// Kinds: "cmd"  verb + where + (shell) + ": command"
//        "say"  verb + where + ": text"
//        "do"   verb + where
//        "file" / "url" / "find" / "what": "{x}" in the verb is the file name,
//               the web host, the quoted search, or the plain value.
// words: [present, past] for cmd/say/do; [present {x}, present, past {x}, past] otherwise.
var TABLE = {}
function add(names, kind, keys, words, format) {
    for (var i = 0; i < names.length; i++)
        TABLE[names[i]] = { kind: kind, keys: keys, words: words, format: format || "" }
}
var CMD_KEYS = ["command", "cmd", "script"]
var FILE_KEYS = ["file_path", "path", "file", "filename", "notebook_path"]
add(["shell_run", "Bash", "bash", "shell", "exec_command", "run_command", "run_shell"], "cmd", CMD_KEYS,
    ["Running a command", "Ran a command"])
add(["shell_start"], "cmd", CMD_KEYS, ["Starting a command", "Started a command"])
add(["shell_logs"], "do", [], ["Reading command output", "Read command output"])
add(["shell_status"], "do", [], ["Checking a command", "Checked a command"])
add(["shell_cancel"], "do", [], ["Stopping a command", "Stopped a command"])
add(["shell_input"], "do", [], ["Typing into a command", "Typed into a command"])
add(["shell_list"], "do", [], ["Listing shells", "Listed shells"])
add(["app_launch", "open_app", "launch_app"], "what", ["app", "name", "application"],
    ["Opening {x}", "Opening an app", "Opened {x}", "Opened an app"], "app")
add(["app_list"], "do", [], ["Listing apps", "Listed apps"])
add(["Read", "read_file", "file_read", "fs_read", "view_file"], "file", FILE_KEYS,
    ["Reading {x}", "Reading a file", "Read {x}", "Read a file"])
add(["Write", "write_file", "file_write", "create_file"], "file", FILE_KEYS,
    ["Writing {x}", "Writing a file", "Wrote {x}", "Wrote a file"])
add(["Edit", "MultiEdit", "edit_file", "str_replace", "NotebookEdit"], "file", FILE_KEYS,
    ["Editing {x}", "Editing a file", "Edited {x}", "Edited a file"])
add(["LS", "list_dir", "list_directory"], "file", FILE_KEYS,
    ["Listing {x}", "Listing a folder", "Listed {x}", "Listed a folder"])
add(["send_file"], "file", FILE_KEYS.concat(["name"]),
    ["Sending you {x}", "Sending you a file", "Sent you {x}", "Sent you a file"])
add(["apply_patch"], "do", [], ["Editing files", "Edited files"])
add(["Glob", "glob", "find_files"], "what", ["pattern", "glob"],
    ["Finding files matching {x}", "Finding files", "Found files matching {x}", "Found files"])
add(["Grep", "grep", "search_code"], "find", ["pattern", "query"],
    ["Searching for {x}", "Searching the code", "Searched for {x}", "Searched the code"])
add(["WebSearch", "web_search"], "find", ["query", "q"],
    ["Searching the web for {x}", "Searching the web", "Searched the web for {x}", "Searched the web"])
add(["search_memory", "recall"], "find", ["query", "q"],
    ["Searching memories for {x}", "Searching memories", "Searched memories for {x}", "Searched memories"])
add(["session_search"], "find", ["query", "q"],
    ["Searching past chats for {x}", "Searching past chats", "Searched past chats for {x}", "Searched past chats"])
add(["WebFetch", "web_fetch", "fetch_url", "browser_navigate", "open_url"], "url", ["url", "uri"],
    ["Opening {x}", "Opening a web page", "Opened {x}", "Opened a web page"])
add(["ask_user"], "say", ["question", "prompt", "text"], ["Asking you", "Asked you"])
add(["start_job"], "say", ["title", "task", "goal", "instructions", "prompt"], ["Starting a job", "Started a job"])
add(["message_job"], "say", ["message", "text"], ["Messaging a job", "Messaged a job"])
add(["notify_user"], "say", ["title", "message", "text"], ["Notifying you", "Notified you"])
add(["Task", "Agent"], "say", ["description"], ["Handing work to a helper", "Handed work to a helper"])
add(["key_press"], "what", ["keys", "key"], ["Pressing {x}", "Pressing a key", "Pressed {x}", "Pressed a key"], "keys")
add(["send_message"], "do", [], ["Sending a message", "Sent a message"])
add(["check_job"], "do", [], ["Checking on a job", "Checked on a job"])
add(["cancel_job"], "do", [], ["Cancelling a job", "Cancelled a job"])
add(["list_worker_sessions"], "do", [], ["Listing worker sessions", "Listed worker sessions"])
add(["notes_append"], "do", [], ["Adding to the shared notes", "Added to the shared notes"])
add(["notes_read"], "do", [], ["Reading the shared notes", "Read the shared notes"])
add(["desktop_screenshot", "screenshot", "inspect_desktop"], "do", [], ["Looking at the screen", "Looked at the screen"])
add(["browser_screenshot"], "do", [], ["Looking at the page", "Looked at the page"])
add(["browser_snapshot"], "do", [], ["Reading the page", "Read the page"])
add(["mouse_click", "click", "left_click"], "do", [], ["Clicking", "Clicked"])
add(["double_click"], "do", [], ["Double-clicking", "Double-clicked"])
// Never show typed text: it can be a password.
add(["type_text", "type_text_paced"], "do", [], ["Typing", "Typed"])
add(["scroll", "scroll_smooth"], "do", [], ["Scrolling", "Scrolled"])
add(["clipboard_get"], "do", [], ["Reading the clipboard", "Read the clipboard"])
add(["clipboard_set"], "do", [], ["Copying to the clipboard", "Copied to the clipboard"])
add(["remember", "store_memory", "memory_capture"], "do", [], ["Saving a memory", "Saved a memory"])
add(["TodoWrite", "update_plan"], "do", [], ["Updating the plan", "Updated the plan"])
add(["render_widget"], "do", [], ["Drawing a widget", "Drew a widget"])
add(["list_tools"], "do", [], ["Checking the tools", "Checked the tools"])
add(["list_devices"], "do", [], ["Listing devices", "Listed devices"])
add(["select_target"], "do", [], ["Choosing a device", "Chose a device"])
add(["use_personal_core"], "do", [], ["Switching back to Core", "Switched back to Core"])
add(["schedule_task"], "do", [], ["Scheduling a task", "Scheduled a task"])
add(["wake_me_in"], "do", [], ["Setting a reminder", "Set a reminder"])
add(["connector_query"], "do", [], ["Looking it up", "Looked it up"])

function knownTools() {
    return Object.keys(TABLE)
}

function knownGroups() {
    return GROUPS.slice()
}

function knownServers() {
    return SERVERS.slice()
}

// Control, bidi and invisible (default-ignorable) code points: never shown as-is.
function hidden(c) {
    return (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || (c >= 0x7f && c <= 0x9f) || c === 0xad
        || c === 0x034f || c === 0x061c || c === 0x115f || c === 0x1160 || c === 0x17b4 || c === 0x17b5
        || (c >= 0x180b && c <= 0x180f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e)
        || (c >= 0x2060 && c <= 0x206f) || c === 0x3164 || (c >= 0xfe00 && c <= 0xfe0f) || c === 0xfeff
        || c === 0xffa0 || (c >= 0xfff0 && c <= 0xfffb) || (c >= 0x1bca0 && c <= 0x1bca3)
        || (c >= 0x1d173 && c <= 0x1d17a) || (c >= 0xe0000 && c <= 0xe0fff)
}

// The code point at s[i] (a lone surrogate is its own value).
function codeAt(s, i) {
    var c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1)
        if (d >= 0xdc00 && d <= 0xdfff) return (c - 0xd800) * 0x400 + (d - 0xdc00) + 0x10000
    }
    return c
}

function isSpace(c) {
    return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029
}

// A shown argument: hidden characters dropped, line breaks and runs of spaces
// collapsed to one space, trimmed, at most `max` (80) UTF-16 units. Stops
// reading once the result is known to be cut, so a huge argument costs little.
function clean(text, max) {
    var limit = max === undefined ? 80 : max
    var s = text === undefined || text === null ? "" : "" + text
    var out = ""
    for (var i = 0; i < s.length && out.length < limit + 2; ) {
        var c = codeAt(s, i)
        var n = c > 0xffff ? 2 : 1
        if (isSpace(c)) {
            if (out.length > 0 && out.charCodeAt(out.length - 1) !== 0x20) out += " "
        } else if (!hidden(c)) {
            out += s.substring(i, i + n)
        }
        i += n
    }
    while (out.length > 0 && out.charCodeAt(out.length - 1) === 0x20) out = out.substring(0, out.length - 1)
    if (out.length > limit) {
        out = out.substring(0, limit - 1)
        var last = out.charCodeAt(out.length - 1)
        if (last >= 0xd800 && last <= 0xdbff) out = out.substring(0, out.length - 1)
        while (out.length > 0 && out.charCodeAt(out.length - 1) === 0x20) out = out.substring(0, out.length - 1)
        out += "…"
    }
    return out
}

// True when clean(text) would show something.
function visible(text) {
    for (var i = 0; i < text.length; ) {
        var c = codeAt(text, i)
        if (!isSpace(c) && !hidden(c)) return true
        i += c > 0xffff ? 2 : 1
    }
    return false
}

// The raw view behind the expander: layout kept, every hidden character shown
// as \uXXXX (\u{XXXXX} above U+FFFF).
function reveal(text) {
    var s = text === undefined || text === null ? "" : "" + text
    var out = ""
    for (var i = 0; i < s.length; ) {
        var c = codeAt(s, i)
        var n = c > 0xffff ? 2 : 1
        if (hidden(c)) {
            var hex = c.toString(16).toUpperCase()
            while (hex.length < 4) hex = "0" + hex
            out += c > 0xffff ? "\\u{" + hex + "}" : "\\u" + hex
        } else {
            out += s.substring(i, i + n)
        }
        i += n
    }
    return out
}

function parseArgs(argsText) {
    if (argsText && typeof argsText === "object") return argsText
    try {
        var v = JSON.parse(argsText)
        return v && typeof v === "object" && !Array.isArray(v) ? v : {}
    } catch (e) {
        return {}
    }
}

// A number is shown only when it is a whole number JSON reads exactly, so
// every platform prints the same digits ("1.0" and "1e3" read 1 and 1000).
function wholeNumber(v) {
    return typeof v === "number" && v === Math.floor(v) && Math.abs(v) <= 9007199254740991
}

function pick(args, keys, joiner) {
    for (var i = 0; i < keys.length; i++) {
        var v = args[keys[i]]
        if (v === undefined || v === null) continue
        if (Array.isArray(v)) {
            var parts = []
            for (var j = 0; j < v.length; j++) {
                if (typeof v[j] === "string") parts.push(v[j])
                else if (wholeNumber(v[j])) parts.push("" + v[j])
            }
            v = parts.join(joiner)
        } else if (typeof v === "number") {
            v = wholeNumber(v) ? "" + v : ""
        }
        if (typeof v === "string" && visible(v)) return v
    }
    return ""
}

function baseName(s) {
    var parts = s.split(/[\/\\]/)
    for (var i = parts.length - 1; i >= 0; i--)
        if (parts[i].length > 0) return parts[i]
    return s
}

function hostOf(s) {
    var m = /^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\/(?:[^\/?#@]*@)?([^\/?#:]+)/.exec(s)
    return m ? m[1] : s
}

function objectText(entry, raw) {
    var s = clean(raw, 4096)
    if (entry.kind === "file") s = baseName(s)
    else if (entry.kind === "url") s = hostOf(s)
    else if (entry.format === "app") {
        if (s.indexOf("/") >= 0 || s.indexOf("\\") >= 0) s = baseName(s)
        if (/^[a-z][a-z0-9]*$/.test(s)) s = s.charAt(0).toUpperCase() + s.substring(1)
    }
    s = clean(s)
    if (s.length > 0 && entry.kind === "find") s = "“" + s + "”"
    return s
}

function sentence(tool, args, where, done, label) {
    var entry = TABLE.hasOwnProperty(tool) ? TABLE[tool] : null
    if (!entry) {
        var shown = clean(label)
        if (shown.length > 0) return shown
        var words = clean(tool.replace(/_/g, " "))
        if (words.length === 0) return done ? "Used a tool" : "Using a tool"
        return (done ? "Used " : "Using ") + words + where
    }
    var w = entry.words
    if (entry.kind === "cmd" || entry.kind === "say" || entry.kind === "do") {
        var text = (done ? w[1] : w[0]) + where
        if (entry.kind === "cmd") {
            var key = clean(typeof args.shell === "string" ? args.shell : "").toLowerCase()
            if (Object.prototype.hasOwnProperty.call(SHELLS, key)) text += " (" + SHELLS[key] + ")"
        }
        if (entry.kind !== "do") {
            var said = clean(pick(args, entry.keys, " "))
            if (said.length > 0) text += ": " + said
        }
        return text
    }
    var x = objectText(entry, pick(args, entry.keys, entry.format === "keys" ? "+" : " "))
    if (x.length === 0) return (done ? w[3] : w[1]) + where
    // split/join, not replace(): a "$&" in the argument must stay literal.
    return (done ? w[2] : w[0]).split("{x}").join(x) + where
}

// describe(name, argsJson, done, label): the row's sentence. `label` (the
// daemon's own label) is used only for a tool these words don't know.
//   mcp__<server>__<tool>   Claude Code
//   <server>.<tool>         dotted MCP names
//   <server>__<tool>        Codex, for Cindro's own servers (cindro_gateway__office_pc__shell_run)
//   <device|group>__<tool>  the gateway's flat names, trusted only from Cindro's own servers
function describe(name, argsText, done, label) {
    var tool = clean(name, 1000)
    var server = ""
    if (tool.indexOf("mcp__") === 0) {
        var i = tool.indexOf("__", 5)
        if (i > 0) {
            server = tool.substring(5, i)
            tool = tool.substring(i + 2)
        }
    } else if (tool.indexOf(".") >= 0 && tool.indexOf(" ") < 0) {
        server = tool.substring(0, tool.lastIndexOf("."))
        tool = tool.substring(tool.lastIndexOf(".") + 1)
    } else {
        var k = tool.indexOf("__")
        if (k > 0 && SERVERS.indexOf(tool.substring(0, k)) >= 0) {
            server = tool.substring(0, k)
            tool = tool.substring(k + 2)
        }
    }
    var own = server.length === 0 || SERVERS.indexOf(server) >= 0
    var device = "", group = ""
    var args = parseArgs(argsText)
    if (own) {
        var j = tool.indexOf("__")
        if (j > 0) {
            var prefix = tool.substring(0, j)
            if (GROUPS.indexOf(prefix) >= 0) group = prefix
            else device = prefix
            tool = tool.substring(j + 2)
        }
        if (tool === "execute_tool" && typeof args.tool === "string" && clean(args.tool).length > 0) {
            tool = clean(args.tool)
            var id = typeof args.device_id === "string" ? clean(args.device_id) : ""
            if (id.length > 0 && !/^[0-9a-fA-F-]{16,}$/.test(id)) device = id
            args = args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments) ? args.arguments : {}
        }
    }
    var where = ""
    if (device.length > 0) {
        var place = clean(device.replace(/_/g, " "))
        if (place.length > 0) where = " on " + place
    } else if (group === "real_screen") {
        where = " on your screen"
    }
    var text = sentence(tool, args, where, done === true, label)
    if (!own) {
        var via = clean(server, 40)
        if (via.length > 0) text += " (via " + via + ")"
    }
    return text
}
