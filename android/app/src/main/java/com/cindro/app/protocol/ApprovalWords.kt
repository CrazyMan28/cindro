package com.cindro.app.protocol

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject

/**
 * Plain words for an approval. For a call on one of the user's shared devices the
 * daemon sends the words itself in `changes` (plain_title, plain_action, plain_done,
 * command); these pure helpers pick the right one and lay out every argument, so
 * nothing the user approves is hidden and no ids or JSON reach the face of a card.
 * The desktop does exactly the same (desktop/qml/ApprovalText.js); both are checked
 * against design/approval-words.json.
 */
object ApprovalWords {
    /** Older daemons send no `command`; these are the arguments that hold it. */
    private val commandArgument = mapOf("shell_run" to "command", "shell_start" to "command", "shell_input" to "text")

    /** Friendly names for argument keys a person is likely to see. */
    private val argumentNames = mapOf(
        "cwd" to "Folder", "elevated" to "As administrator", "path" to "Path", "url" to "Address",
        "name" to "Name", "text" to "Text", "env" to "Environment",
    )

    /** Shown in their own code box (stdin) or not worth reading on the card (still listed in Details). */
    private val notOnCard = setOf("stdin", "timeout_s")

    private const val MAX_LINES = 8

    /**
     * Invisible or reordering characters: control characters (except newline and tab),
     * bidi overrides and isolates, zero-width marks, BOM and line separators.
     */
    private val hidden = Regex("[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]")

    /** Every invisible character becomes a visible ⟨U+XXXX⟩, so a card shows exactly what runs. */
    fun sanitize(value: String): String =
        hidden.replace(value) { "⟨U+%04X⟩".format(it.value[0].code) }

    private fun hasHidden(value: String): Boolean = hidden.containsMatchIn(value)

    /** The daemon redacts secrets before anything is shown; say so in words. */
    private fun shown(value: String): String = sanitize(value).replace("[REDACTED]", "(value hidden)")

    /** One line per value: a newline in an argument shows as a visible ⏎. */
    private fun oneLine(value: String): String = shown(value).replace(Regex("\r?\n"), "⏎")

    private fun JsonObject.text(key: String): String =
        get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString.orEmpty()

    private fun JsonObject.arguments(): JsonObject =
        get("arguments")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()

    private fun scalar(element: JsonElement): String = element.asJsonPrimitive.let {
        if (it.isBoolean) it.asBoolean.toString() else it.asString
    }

    fun isDeviceAction(changes: JsonObject?): Boolean =
        changes != null && changes.text("environment").isNotEmpty() && changes.text("tool").isNotEmpty()

    /** Tools that run a typed command; their card must be able to show it. */
    fun expectsCommand(changes: JsonObject?): Boolean =
        changes != null && isDeviceAction(changes) && changes.text("tool") in commandArgument

    /**
     * The title for the action's state: what the bot wants while it waits, what it did
     * once it ran, and what was asked otherwise. "" lets the card keep its own title.
     */
    fun title(changes: JsonObject?, status: String): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        val words = when {
            status == "completed" && changes.text("plain_done").isNotEmpty() -> changes.text("plain_done")
            status.isNotEmpty() && status !in setOf("awaiting_approval", "requested", "evaluating_policy") &&
                changes.text("plain_action").isNotEmpty() -> changes.text("plain_action")
            else -> changes.text("plain_title")
        }
        return if (words.isEmpty()) "" else oneLine(words)
    }

    /** The exact command to approve, or "" when the tool does not run one. */
    fun command(changes: JsonObject?): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        changes.text("command").takeIf { it.isNotEmpty() }?.let { return shown(it) }
        val key = commandArgument[changes.text("tool")] ?: return ""
        return shown(changes.arguments().text(key))
    }

    /** Text the command reads on its standard input, shown in full. */
    fun stdin(changes: JsonObject?): String =
        if (changes == null || !isDeviceAction(changes)) "" else shown(changes.arguments().text("stdin"))

    /** "2 lines · 15 chars" over a code box; "" when there is no code. */
    fun stats(code: String): String {
        if (code.isEmpty()) return ""
        val lines = code.split("\n").size
        return "$lines ${if (lines == 1) "line" else "lines"} · ${code.length} ${if (code.length == 1) "char" else "chars"}"
    }

    private fun label(key: String): String =
        (argumentNames[key] ?: oneLine(key).replace('_', ' ')).replaceFirstChar { it.uppercaseChar() }

    private fun count(element: JsonElement): Int =
        if (element.isJsonArray) element.asJsonArray.size() else element.asJsonObject.size()

    /**
     * The arguments on the face of a card: every environment variable as
     * "Environment: NAME=value", other values as "Name: value" (nested ones as
     * "Name: N settings"), at most 8 of those and then "+N more in Details".
     */
    fun lines(changes: JsonObject?): List<String> {
        if (changes == null || !isDeviceAction(changes)) return emptyList()
        val skip = commandArgument[changes.text("tool")]
        val terminal = changes.text("environment") == "windows_terminal"
        val out = mutableListOf<String>()
        var listed = 0
        var more = 0
        for ((key, value) in changes.arguments().entrySet()) {
            if (key == skip || key in notOnCard || (terminal && key == "shell") || value.isJsonNull) continue
            if (key == "env" && value.isJsonObject) {
                for ((name, setting) in value.asJsonObject.entrySet())
                    out += "Environment: ${oneLine(name)}=${if (setting.isJsonPrimitive) oneLine(scalar(setting)) else oneLine(setting.toString())}"
                continue
            }
            val shownValue = when {
                value.isJsonObject || value.isJsonArray -> "${count(value)} ${if (count(value) == 1) "setting" else "settings"}"
                value.asJsonPrimitive.isBoolean -> if (value.asBoolean) "yes" else "no"
                else -> oneLine(value.asString)
            }
            if (shownValue.isEmpty()) continue
            if (listed >= MAX_LINES) { more++; continue }
            listed++
            out += "${label(key)}: $shownValue"
        }
        if (more > 0) out += "+$more more in Details"
        return out
    }

    private fun flatten(prefix: String, value: JsonElement, out: MutableList<String>) {
        val entries: List<Pair<String, JsonElement>>? = when {
            value.isJsonObject -> value.asJsonObject.entrySet().map { it.key to it.value }
            value.isJsonArray -> (value as JsonArray).mapIndexed { index, item -> index.toString() to item }
            else -> null
        }
        if (entries == null) {
            out += "$prefix = ${if (value.isJsonNull) "(none)" else oneLine(scalar(value))}"
            return
        }
        if (entries.isEmpty()) out += "$prefix = (empty)"
        for ((key, item) in entries) flatten(if (prefix.isEmpty()) oneLine(key) else "$prefix.${oneLine(key)}", item, out)
    }

    /** Every argument, flattened to "path = value", for Details. */
    fun details(changes: JsonObject?): List<String> {
        if (changes == null || !isDeviceAction(changes)) return emptyList()
        val out = mutableListOf<String>()
        flatten("", changes.arguments(), out)
        return out
    }

    private fun raw(value: JsonElement, out: MutableList<String>) {
        when {
            value.isJsonObject -> value.asJsonObject.entrySet().forEach { out += it.key; raw(it.value, out) }
            value.isJsonArray -> value.asJsonArray.forEach { raw(it, out) }
            value.isJsonPrimitive -> out += scalar(value)
        }
    }

    /** A warning when anything the user approves holds invisible or reordering characters. */
    fun warning(changes: JsonObject?): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        val all = mutableListOf(changes.text("plain_title"), changes.text("device_name"), changes.text("bot_name"),
            changes.text("command"))
        raw(changes.arguments(), all)
        if (all.none(::hasHidden)) return ""
        return if (expectsCommand(changes)) "This command has hidden characters" else "This request has hidden characters"
    }

    /** Running as administrator is always high risk. */
    fun risk(changes: JsonObject?, given: String): String {
        val elevated = changes != null && isDeviceAction(changes) &&
            changes.arguments().get("elevated")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean == true
        return if (elevated) "high" else given
    }

    /** Whether a short card (Home) can show everything: a short command and nothing else. */
    fun fitsInline(changes: JsonObject?): Boolean {
        if (changes == null || !isDeviceAction(changes)) return true
        val code = command(changes)
        return code.split("\n").size <= 3 && code.length <= 200 && stdin(changes).isEmpty() &&
            lines(changes).isEmpty() && warning(changes).isEmpty()
    }

    /** Raw policy targets such as "device:<id>/<environment>" are ids, not names. */
    fun isRawTarget(target: String): Boolean = target.startsWith("device:")

    /** A code box shows this many lines until the user opens it in full. */
    const val COLLAPSED_LINES = 10

    /** Lines of [code] a closed code box does not show (0 once [expanded]). */
    fun hiddenLines(code: String, expanded: Boolean): Int =
        if (expanded || code.isEmpty()) 0 else maxOf(0, code.split("\n").size - COLLAPSED_LINES)

    fun moreLines(hidden: Int): String = if (hidden == 1) "continues, 1 more line" else "continues, $hidden more lines"

    /** Long text that is not approved as-is: cut, but always saying so and by how much. */
    fun clip(text: String, max: Int): String =
        if (text.length <= max) text else text.take(max) + "… ${text.length - max} more characters"

    /**
     * Whether Allow may be offered: a device command is approved only once the
     * user can see all of it (the code boxes were opened in full when long), and
     * never when the command itself cannot be shown.
     */
    fun readyToApprove(changes: JsonObject?, opened: Boolean): Boolean {
        if (changes == null || !isDeviceAction(changes)) return true
        val code = command(changes)
        if (expectsCommand(changes) && code.isEmpty()) return false
        return opened || (hiddenLines(code, false) == 0 && hiddenLines(stdin(changes), false) == 0)
    }

    /** The bot's name as shown, or "A bot" when it is not known. */
    fun botName(name: String): String = oneLine(name.trim()).ifEmpty { "A bot" }
}
