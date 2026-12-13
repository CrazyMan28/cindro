package com.cindro.app.ui.chat

import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.StringReader

/**
 * One plain sentence per tool row in Detailed chat: a verb and an object taken from the
 * tool name and its key argument ("Ran a command on office pc (PowerShell): Get-ChildItem",
 * "Opened Chrome", "Read README.md"). The raw name and JSON stay behind the expander.
 *
 * Pure and shared: a line-for-line port of the desktop's desktop/qml/ToolWords.js (Linux and
 * Windows). Both must reproduce design/tool-words.json (ToolWordsTest.kt here,
 * design/test_tool_words_qml.mjs there). Change the words in all three together.
 */
object ToolWords {

    // Flat `<group>__<tool>` prefixes that are not devices. Must include every
    // ControlServer::isGatewayGroupPrefix name (design/test_design.py checks).
    private val GROUPS = listOf(
        "native", "team", "computer_use", "computer-use", "real_screen", "remote", "setup",
        "render_widget", "fleet", "notes", "ask_user",
    )

    // Cindro's own MCP servers. Only their `<device>__` / `<group>__` prefixes and
    // execute_tool wrappers are trusted; any other server stays named in the sentence
    // ("(via <server>)") so it can't pass for a Cindro device or action.
    private val SERVERS = listOf("cindro_gateway", "cindro", "gateway", "jarvis", "computer-use", "computer_use")

    private val SHELLS = mapOf(
        "powershell" to "PowerShell", "pwsh" to "PowerShell", "cmd" to "CMD", "gitbash" to "Git Bash",
        "git_bash" to "Git Bash", "git-bash" to "Git Bash", "wsl" to "WSL", "bash" to "Bash", "zsh" to "zsh", "sh" to "sh",
    )

    /** kind: cmd / say / do take [present, past]; file / url / find / what take
     *  [present {x}, present, past {x}, past]. See ToolWords.js for the meaning of each. */
    private class Entry(val kind: String, val keys: List<String>, val words: List<String>, val format: String)

    private val TABLE = LinkedHashMap<String, Entry>()

    private fun add(names: List<String>, kind: String, keys: List<String>, words: List<String>, format: String = "") {
        for (name in names) TABLE[name] = Entry(kind, keys, words, format)
    }

    init {
        val cmdKeys = listOf("command", "cmd", "script")
        val fileKeys = listOf("file_path", "path", "file", "filename", "notebook_path")
        add(listOf("shell_run", "Bash", "bash", "shell", "exec_command", "run_command", "run_shell"), "cmd", cmdKeys,
            listOf("Running a command", "Ran a command"))
        add(listOf("shell_start"), "cmd", cmdKeys, listOf("Starting a command", "Started a command"))
        add(listOf("shell_logs"), "do", emptyList(), listOf("Reading command output", "Read command output"))
        add(listOf("shell_status"), "do", emptyList(), listOf("Checking a command", "Checked a command"))
        add(listOf("shell_cancel"), "do", emptyList(), listOf("Stopping a command", "Stopped a command"))
        add(listOf("shell_input"), "do", emptyList(), listOf("Typing into a command", "Typed into a command"))
        add(listOf("shell_list"), "do", emptyList(), listOf("Listing shells", "Listed shells"))
        add(listOf("app_launch", "open_app", "launch_app"), "what", listOf("app", "name", "application"),
            listOf("Opening {x}", "Opening an app", "Opened {x}", "Opened an app"), "app")
        add(listOf("app_list"), "do", emptyList(), listOf("Listing apps", "Listed apps"))
        add(listOf("Read", "read_file", "file_read", "fs_read", "view_file"), "file", fileKeys,
            listOf("Reading {x}", "Reading a file", "Read {x}", "Read a file"))
        add(listOf("Write", "write_file", "file_write", "create_file"), "file", fileKeys,
            listOf("Writing {x}", "Writing a file", "Wrote {x}", "Wrote a file"))
        add(listOf("Edit", "MultiEdit", "edit_file", "str_replace", "NotebookEdit"), "file", fileKeys,
            listOf("Editing {x}", "Editing a file", "Edited {x}", "Edited a file"))
        add(listOf("LS", "list_dir", "list_directory"), "file", fileKeys,
            listOf("Listing {x}", "Listing a folder", "Listed {x}", "Listed a folder"))
        add(listOf("send_file"), "file", fileKeys + "name",
            listOf("Sending you {x}", "Sending you a file", "Sent you {x}", "Sent you a file"))
        add(listOf("apply_patch"), "do", emptyList(), listOf("Editing files", "Edited files"))
        add(listOf("Glob", "glob", "find_files"), "what", listOf("pattern", "glob"),
            listOf("Finding files matching {x}", "Finding files", "Found files matching {x}", "Found files"))
        add(listOf("Grep", "grep", "search_code"), "find", listOf("pattern", "query"),
            listOf("Searching for {x}", "Searching the code", "Searched for {x}", "Searched the code"))
        add(listOf("WebSearch", "web_search"), "find", listOf("query", "q"),
            listOf("Searching the web for {x}", "Searching the web", "Searched the web for {x}", "Searched the web"))
        add(listOf("search_memory", "recall"), "find", listOf("query", "q"),
            listOf("Searching memories for {x}", "Searching memories", "Searched memories for {x}", "Searched memories"))
        add(listOf("session_search"), "find", listOf("query", "q"),
            listOf("Searching past chats for {x}", "Searching past chats", "Searched past chats for {x}", "Searched past chats"))
        add(listOf("WebFetch", "web_fetch", "fetch_url", "browser_navigate", "open_url"), "url", listOf("url", "uri"),
            listOf("Opening {x}", "Opening a web page", "Opened {x}", "Opened a web page"))
        add(listOf("ask_user"), "say", listOf("question", "prompt", "text"), listOf("Asking you", "Asked you"))
        add(listOf("start_job"), "say", listOf("title", "task", "goal", "instructions", "prompt"),
            listOf("Starting a job", "Started a job"))
        add(listOf("message_job"), "say", listOf("message", "text"), listOf("Messaging a job", "Messaged a job"))
        add(listOf("notify_user"), "say", listOf("title", "message", "text"), listOf("Notifying you", "Notified you"))
        add(listOf("Task", "Agent"), "say", listOf("description"), listOf("Handing work to a helper", "Handed work to a helper"))
        add(listOf("key_press"), "what", listOf("keys", "key"),
            listOf("Pressing {x}", "Pressing a key", "Pressed {x}", "Pressed a key"), "keys")
        add(listOf("send_message"), "do", emptyList(), listOf("Sending a message", "Sent a message"))
        add(listOf("check_job"), "do", emptyList(), listOf("Checking on a job", "Checked on a job"))
        add(listOf("cancel_job"), "do", emptyList(), listOf("Cancelling a job", "Cancelled a job"))
        add(listOf("list_worker_sessions"), "do", emptyList(), listOf("Listing worker sessions", "Listed worker sessions"))
        add(listOf("notes_append"), "do", emptyList(), listOf("Adding to the shared notes", "Added to the shared notes"))
        add(listOf("notes_read"), "do", emptyList(), listOf("Reading the shared notes", "Read the shared notes"))
        add(listOf("desktop_screenshot", "screenshot", "inspect_desktop"), "do", emptyList(),
            listOf("Looking at the screen", "Looked at the screen"))
        add(listOf("browser_screenshot"), "do", emptyList(), listOf("Looking at the page", "Looked at the page"))
        add(listOf("browser_snapshot"), "do", emptyList(), listOf("Reading the page", "Read the page"))
        add(listOf("mouse_click", "click", "left_click"), "do", emptyList(), listOf("Clicking", "Clicked"))
        add(listOf("double_click"), "do", emptyList(), listOf("Double-clicking", "Double-clicked"))
        // Never show typed text: it can be a password.
        add(listOf("type_text", "type_text_paced"), "do", emptyList(), listOf("Typing", "Typed"))
        add(listOf("scroll", "scroll_smooth"), "do", emptyList(), listOf("Scrolling", "Scrolled"))
        add(listOf("clipboard_get"), "do", emptyList(), listOf("Reading the clipboard", "Read the clipboard"))
        add(listOf("clipboard_set"), "do", emptyList(), listOf("Copying to the clipboard", "Copied to the clipboard"))
        add(listOf("remember", "store_memory", "memory_capture"), "do", emptyList(), listOf("Saving a memory", "Saved a memory"))
        add(listOf("TodoWrite", "update_plan"), "do", emptyList(), listOf("Updating the plan", "Updated the plan"))
        add(listOf("render_widget"), "do", emptyList(), listOf("Drawing a widget", "Drew a widget"))
        add(listOf("list_tools"), "do", emptyList(), listOf("Checking the tools", "Checked the tools"))
        add(listOf("list_devices"), "do", emptyList(), listOf("Listing devices", "Listed devices"))
        add(listOf("select_target"), "do", emptyList(), listOf("Choosing a device", "Chose a device"))
        add(listOf("use_personal_core"), "do", emptyList(), listOf("Switching back to Core", "Switched back to Core"))
        add(listOf("schedule_task"), "do", emptyList(), listOf("Scheduling a task", "Scheduled a task"))
        add(listOf("wake_me_in"), "do", emptyList(), listOf("Setting a reminder", "Set a reminder"))
        add(listOf("connector_query"), "do", emptyList(), listOf("Looking it up", "Looked it up"))
    }

    val knownTools: List<String> get() = TABLE.keys.toList()
    val knownGroups: List<String> get() = GROUPS.toList()
    val knownServers: List<String> get() = SERVERS.toList()

    /** Control, bidi and invisible (default-ignorable) code points: never shown as-is. */
    private fun hidden(c: Int): Boolean =
        (c < 0x20 && c != 0x09 && c != 0x0a && c != 0x0d) || (c in 0x7f..0x9f) || c == 0xad ||
            c == 0x034f || c == 0x061c || c == 0x115f || c == 0x1160 || c == 0x17b4 || c == 0x17b5 ||
            (c in 0x180b..0x180f) || (c in 0x200b..0x200f) || (c in 0x202a..0x202e) ||
            (c in 0x2060..0x206f) || c == 0x3164 || (c in 0xfe00..0xfe0f) || c == 0xfeff ||
            c == 0xffa0 || (c in 0xfff0..0xfffb) || (c in 0x1bca0..0x1bca3) ||
            (c in 0x1d173..0x1d17a) || (c in 0xe0000..0xe0fff)

    private fun isSpace(c: Int): Boolean =
        c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d || c == 0x2028 || c == 0x2029

    /** A shown argument: hidden characters dropped, line breaks and runs of spaces collapsed
     *  to one space, trimmed, at most [max] (80) UTF-16 units. Stops reading once the result
     *  is known to be cut, so a huge argument costs little. */
    fun clean(text: String?, max: Int = 80): String {
        val s = text ?: ""
        val out = StringBuilder()
        var i = 0
        while (i < s.length && out.length < max + 2) {
            val c = Character.codePointAt(s, i)
            val n = Character.charCount(c)
            if (isSpace(c)) {
                if (out.isNotEmpty() && out[out.length - 1] != ' ') out.append(' ')
            } else if (!hidden(c)) {
                out.append(s, i, i + n)
            }
            i += n
        }
        var r = out.toString().trimEnd(' ')
        if (r.length > max) {
            r = r.substring(0, max - 1)
            if (r.isNotEmpty() && r[r.length - 1].code in 0xd800..0xdbff) r = r.substring(0, r.length - 1)
            r = r.trimEnd(' ') + "…"
        }
        return r
    }

    /** True when clean(text) would show something. */
    private fun visible(text: String): Boolean {
        var i = 0
        while (i < text.length) {
            val c = Character.codePointAt(text, i)
            if (!isSpace(c) && !hidden(c)) return true
            i += Character.charCount(c)
        }
        return false
    }

    /** The raw view behind the expander: layout kept, every hidden character shown as
     *  \uXXXX (\u{XXXXX} above U+FFFF). */
    fun reveal(text: String?): String {
        val s = text ?: ""
        val out = StringBuilder()
        var i = 0
        while (i < s.length) {
            val c = Character.codePointAt(s, i)
            val n = Character.charCount(c)
            if (hidden(c)) {
                val hex = c.toString(16).uppercase().padStart(4, '0')
                if (c > 0xffff) out.append("\\u{").append(hex).append('}') else out.append("\\u").append(hex)
            } else {
                out.append(s, i, i + n)
            }
            i += n
        }
        return out.toString()
    }

    private val elementAdapter = Gson().getAdapter(JsonElement::class.java)

    /** Strict JSON, exactly what JSON.parse accepts on the desktop. */
    private fun parseArgs(argsJson: String?): JsonObject =
        try {
            val reader = JsonReader(StringReader(argsJson ?: ""))
            reader.setStrictness(Strictness.STRICT)
            val v = elementAdapter.read(reader)
            if (reader.peek() == JsonToken.END_DOCUMENT && v != null && v.isJsonObject) v.asJsonObject else JsonObject()
        } catch (e: Exception) {
            JsonObject()
        }

    /** A string, or a whole number JSON reads exactly ("1.0" and "1e3" read 1 and 1000),
     *  so every platform prints the same digits. Other numbers are not shown. */
    private fun scalar(e: JsonElement?): String? {
        if (e == null || !e.isJsonPrimitive) return null
        val p = e.asJsonPrimitive
        if (p.isString) return p.asString
        if (!p.isNumber) return null
        val d = p.asString.toDoubleOrNull() ?: return null
        return if (!d.isInfinite() && !d.isNaN() && d == Math.floor(d) && Math.abs(d) <= 9007199254740991.0) d.toLong().toString() else null
    }

    private fun pick(args: JsonObject, keys: List<String>, joiner: String): String {
        for (key in keys) {
            val v = args.get(key) ?: continue
            if (v.isJsonNull) continue
            val text = when {
                v.isJsonArray -> (v as JsonArray).mapNotNull { scalar(it) }.joinToString(joiner)
                else -> scalar(v) ?: continue
            }
            if (visible(text)) return text
        }
        return ""
    }

    private fun baseName(s: String): String = s.split('/', '\\').lastOrNull { it.isNotEmpty() } ?: s

    private val HOST = Regex("^[a-zA-Z][a-zA-Z0-9+.\\-]*://(?:[^/?#@]*@)?([^/?#:]+)")
    private val PLAIN_APP = Regex("^[a-z][a-z0-9]*$")
    private val DEVICE_ID = Regex("^[0-9a-fA-F-]{16,}$")

    private fun objectText(entry: Entry, raw: String): String {
        var s = clean(raw, 4096)
        when {
            entry.kind == "file" -> s = baseName(s)
            entry.kind == "url" -> s = HOST.find(s)?.groupValues?.get(1) ?: s
            entry.format == "app" -> {
                if (s.contains('/') || s.contains('\\')) s = baseName(s)
                if (PLAIN_APP.matches(s)) s = s[0].uppercaseChar() + s.substring(1)
            }
        }
        s = clean(s)
        if (s.isNotEmpty() && entry.kind == "find") s = "“$s”"
        return s
    }

    private fun sentence(tool: String, args: JsonObject, where: String, done: Boolean, label: String?): String {
        val entry = TABLE[tool]
        if (entry == null) {
            val shown = clean(label)
            if (shown.isNotEmpty()) return shown
            val words = clean(tool.replace('_', ' '))
            if (words.isEmpty()) return if (done) "Used a tool" else "Using a tool"
            return (if (done) "Used " else "Using ") + words + where
        }
        val w = entry.words
        if (entry.kind == "cmd" || entry.kind == "say" || entry.kind == "do") {
            var text = (if (done) w[1] else w[0]) + where
            if (entry.kind == "cmd") {
                val shellArg = args.get("shell")
                val shellName = if (shellArg != null && shellArg.isJsonPrimitive && shellArg.asJsonPrimitive.isString) shellArg.asString else ""
                val shell = SHELLS[clean(shellName).lowercase()]
                if (shell != null) text += " ($shell)"
            }
            if (entry.kind != "do") {
                val said = clean(pick(args, entry.keys, " "))
                if (said.isNotEmpty()) text += ": $said"
            }
            return text
        }
        val x = objectText(entry, pick(args, entry.keys, if (entry.format == "keys") "+" else " "))
        if (x.isEmpty()) return (if (done) w[3] else w[1]) + where
        return (if (done) w[2] else w[0]).replace("{x}", x) + where
    }

    /** The row's sentence. [label] (the daemon's own label) is used only for a tool these
     *  words don't know. Names: `mcp__<server>__<tool>` (Claude Code), `<server>.<tool>`,
     *  `<server>__<tool>` (Codex, for Cindro's own servers), and the gateway's flat
     *  `<device|group>__<tool>`, trusted only from Cindro's own servers. */
    fun describe(name: String?, argsJson: String?, done: Boolean, label: String? = null): String {
        var tool = clean(name, 1000)
        var server = ""
        if (tool.startsWith("mcp__")) {
            val i = tool.indexOf("__", 5)
            if (i > 0) {
                server = tool.substring(5, i)
                tool = tool.substring(i + 2)
            }
        } else if (tool.contains('.') && !tool.contains(' ')) {
            server = tool.substring(0, tool.lastIndexOf('.'))
            tool = tool.substring(tool.lastIndexOf('.') + 1)
        } else {
            val k = tool.indexOf("__")
            if (k > 0 && tool.substring(0, k) in SERVERS) {
                server = tool.substring(0, k)
                tool = tool.substring(k + 2)
            }
        }
        val own = server.isEmpty() || server in SERVERS
        var device = ""
        var group = ""
        var args = parseArgs(argsJson)
        if (own) {
            val j = tool.indexOf("__")
            if (j > 0) {
                val prefix = tool.substring(0, j)
                if (prefix in GROUPS) group = prefix else device = prefix
                tool = tool.substring(j + 2)
            }
            val inner = args.get("tool")
            if (tool == "execute_tool" && inner != null && inner.isJsonPrimitive && inner.asJsonPrimitive.isString &&
                clean(inner.asString).isNotEmpty()
            ) {
                tool = clean(inner.asString)
                val idElement = args.get("device_id")
                val id = if (idElement != null && idElement.isJsonPrimitive && idElement.asJsonPrimitive.isString) clean(idElement.asString) else ""
                if (id.isNotEmpty() && !DEVICE_ID.matches(id)) device = id
                val nested = args.get("arguments")
                args = if (nested != null && nested.isJsonObject) nested.asJsonObject else JsonObject()
            }
        }
        var where = ""
        if (device.isNotEmpty()) {
            val place = clean(device.replace('_', ' '))
            if (place.isNotEmpty()) where = " on $place"
        } else if (group == "real_screen") {
            where = " on your screen"
        }
        var text = sentence(tool, args, where, done, label)
        if (!own) {
            val via = clean(server, 40)
            if (via.isNotEmpty()) text += " (via $via)"
        }
        return text
    }
}
