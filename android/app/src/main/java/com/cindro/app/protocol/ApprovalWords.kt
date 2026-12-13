package com.cindro.app.protocol

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject

/**
 * Plain words for an approval. For a call on one of the user's shared devices the
 * daemon sends the words itself in `changes` (plain_title, plain_action, plain_done,
 * command, bot_name); these pure helpers pick the right one, lay out every argument
 * and decide whether Allow may be offered, so nothing the user approves is hidden
 * and no ids or JSON reach the face of a card. The desktop does exactly the same
 * (desktop/qml/ApprovalText.js); both are checked against design/approval-words.json.
 */
object ApprovalWords {
    /** Older daemons send no `command`; these are the arguments that hold it. */
    private val commandArgument = mapOf("shell_run" to "command", "shell_start" to "command", "shell_input" to "text")

    /** Friendly names for argument keys a person is likely to see. */
    private val argumentNames = mapOf(
        "cwd" to "Folder", "elevated" to "As administrator", "path" to "Path", "url" to "Address",
        "name" to "Name", "text" to "Text", "env" to "Environment", "close_stdin" to "Close its input",
        "force" to "Force stop",
    )

    /**
     * Shown elsewhere: stdin in its own code box, the terminal's shell and job in the
     * title. The timeout is not worth reading. All are still listed under Details.
     */
    private val notOnCard = setOf("stdin", "timeout_s")
    private val notOnTerminalCard = setOf("shell", "job_id")

    private const val MAX_LINES = 8

    /** A code box shows at most this much until the user opens it in full. */
    const val COLLAPSED_LINES = 10
    const val COLLAPSED_CHARS = 1000

    /** The daemon's redaction marker (see [hiddenPart]). */
    private const val MARKER = "[REDACTED]"

    /**
     * Characters that are invisible or reorder text: controls (except tab and newline;
     * CR only on its own), format characters (zero-width, bidi, word joiner, tag
     * characters), line/paragraph separators, fillers and variation selectors. The
     * same set as the desktop and the daemon's DeviceRegistry::isHiddenCharacter.
     */
    private val hidden = Regex("\\r(?!\\n)|[\\x{0}-\\x{8}\\x{b}-\\x{c}\\x{e}-\\x{1f}\\x{7f}-\\x{9f}\\x{ad}\\x{34f}\\x{600}-\\x{605}\\x{61c}\\x{6dd}\\x{70f}\\x{890}-\\x{891}\\x{8e2}\\x{115f}-\\x{1160}\\x{17b4}-\\x{17b5}\\x{180b}-\\x{180f}\\x{200b}-\\x{200f}\\x{2028}-\\x{202e}\\x{2060}-\\x{206f}\\x{3164}\\x{d800}-\\x{dfff}\\x{fe00}-\\x{fe0f}\\x{feff}\\x{ffa0}\\x{fff9}-\\x{fffb}\\x{110bd}\\x{110cd}\\x{13430}-\\x{1343f}\\x{1bca0}-\\x{1bca3}\\x{1d173}-\\x{1d17a}\\x{e0000}-\\x{e007f}\\x{e0100}-\\x{e01ef}]")

    /** A Windows line ending is just a new line. */
    private fun lf(value: String): String = value.replace("\r\n", "\n")

    /** Every invisible character becomes a visible ⟨U+XXXX⟩, so a card shows exactly what runs. */
    fun sanitize(value: String): String =
        hidden.replace(lf(value)) { "⟨U+%04X⟩".format(it.value.codePointAt(0)) }

    private fun hasHidden(value: String): Boolean = hidden.containsMatchIn(lf(value))

    /** Argument values: the marker reads as "(value hidden)". Code boxes keep the exact text. */
    private fun shown(value: String): String = sanitize(value).replace(MARKER, "(value hidden)")

    /** One line per value: a newline in an argument shows as a visible ⏎. */
    private fun oneLine(value: String): String = shown(value).replace("\n", "⏎")

    private fun JsonObject.text(key: String): String =
        get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString.orEmpty()

    private fun JsonObject.arguments(): JsonObject =
        get("arguments")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()

    private fun scalar(element: JsonElement): String = element.asJsonPrimitive.let {
        if (it.isBoolean) (if (it.asBoolean) "yes" else "no") else oneLine(it.asString)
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

    private fun rawCommand(changes: JsonObject?): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        changes.text("command").takeIf { it.isNotEmpty() }?.let { return lf(it) }
        val key = commandArgument[changes.text("tool")] ?: return ""
        return lf(changes.arguments().text(key))
    }

    private fun rawStdin(changes: JsonObject?): String =
        if (changes == null || !isDeviceAction(changes)) "" else lf(changes.arguments().text("stdin"))

    /** The exact command to approve, or "" when the tool does not run one. */
    fun command(changes: JsonObject?): String = sanitize(rawCommand(changes))

    /** Text the command reads on its standard input, shown in full. */
    fun stdin(changes: JsonObject?): String = sanitize(rawStdin(changes))

    /** Code points, so a character outside the BMP counts once. */
    private fun length(value: String): Int = value.codePointCount(0, value.length)

    /** "2 lines · 15 chars" over a code box; "" when there is no code. */
    fun stats(code: String): String {
        if (code.isEmpty()) return ""
        val lines = code.split("\n").size
        val chars = length(code)
        return "$lines ${if (lines == 1) "line" else "lines"} · $chars ${if (chars == 1) "char" else "chars"}"
    }

    /** Counted on the text that runs, not on the marks a card shows for hidden characters. */
    fun commandStats(changes: JsonObject?): String = stats(rawCommand(changes))
    fun stdinStats(changes: JsonObject?): String = stats(rawStdin(changes))

    /** What a closed code box shows: the first lines, and at most [COLLAPSED_CHARS]. */
    fun collapsed(code: String): String {
        var out = code.split("\n").take(COLLAPSED_LINES).joinToString("\n")
        if (out.length > COLLAPSED_CHARS) {
            var end = COLLAPSED_CHARS
            if (out[end - 1].isHighSurrogate()) end--
            out = out.substring(0, end)
        }
        return out
    }

    fun isCut(code: String, expanded: Boolean): Boolean = !expanded && collapsed(code) != code

    /** "continues, 30 more lines" / "continues, 500 more characters" */
    fun more(code: String): String {
        val lines = code.split("\n").size - COLLAPSED_LINES
        if (lines > 0) return if (lines == 1) "continues, 1 more line" else "continues, $lines more lines"
        val chars = length(code) - length(collapsed(code))
        return if (chars == 1) "continues, 1 more character" else "continues, $chars more characters"
    }

    private fun label(key: String): String =
        (argumentNames[key] ?: oneLine(key).replace('_', ' ')).replaceFirstChar { it.uppercaseChar() }

    private fun entries(value: JsonElement): List<Pair<String, JsonElement>>? = when {
        value.isJsonObject -> value.asJsonObject.entrySet().map { it.key to it.value }
        value.isJsonArray -> (value as JsonArray).mapIndexed { index, item -> index.toString() to item }
        else -> null
    }

    /** Every leaf under a nested value, as (path, value). */
    private fun leaves(prefix: String, value: JsonElement, out: MutableList<Pair<String, String>>) {
        val list = entries(value)
        if (list == null) {
            if (!value.isJsonNull) out += prefix to scalar(value)
            return
        }
        if (list.isEmpty()) out += prefix to "(empty)"
        for ((key, item) in list) leaves(if (prefix.isEmpty()) oneLine(key) else "$prefix.${oneLine(key)}", item, out)
    }

    /**
     * The arguments on the face of a card, every one in full: environment variables as
     * "Environment: NAME=value", nested values one leaf per line ("Options › raw: yes"),
     * others as "Name: value". The face lists at most 8 (then "+N more in Details", and
     * Allow waits for Details); [all] lists every one.
     */
    fun lines(changes: JsonObject?, all: Boolean = false): List<String> {
        if (changes == null || !isDeviceAction(changes)) return emptyList()
        val skip = commandArgument[changes.text("tool")]
        val terminal = changes.text("environment") == "windows_terminal"
        var out = mutableListOf<String>()
        for ((key, value) in changes.arguments().entrySet()) {
            if (key == skip || key in notOnCard || (terminal && key in notOnTerminalCard) || value.isJsonNull) continue
            if (key == "env" && value.isJsonObject) {
                val env = mutableListOf<Pair<String, String>>()
                leaves("", value, env)
                for ((name, setting) in env) out += "Environment: $name=$setting"
            } else if (value.isJsonObject || value.isJsonArray) {
                val nested = mutableListOf<Pair<String, String>>()
                leaves("", value, nested)
                for ((path, setting) in nested)
                    out += label(key) + (if (path.isEmpty()) "" else " › " + path.split(".").joinToString(" › ")) + ": $setting"
            } else {
                val shownValue = scalar(value)
                if (shownValue.isNotEmpty()) out += "${label(key)}: $shownValue"
            }
        }
        if (!all && out.size > MAX_LINES) {
            val extra = out.size - MAX_LINES
            out = out.take(MAX_LINES).toMutableList()
            out += "+$extra more in Details"
        }
        return out
    }

    private fun flatten(prefix: String, value: JsonElement, out: MutableList<String>) {
        val list = entries(value)
        if (list == null) {
            out += "$prefix = ${if (value.isJsonNull) "(none)" else oneLine(value.asJsonPrimitive.asString)}"
            return
        }
        if (list.isEmpty()) out += "$prefix = (empty)"
        for ((key, item) in list) flatten(if (prefix.isEmpty()) oneLine(key) else "$prefix.${oneLine(key)}", item, out)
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
            value.isJsonArray -> value.asJsonArray.forEachIndexed { index, item -> out += index.toString(); raw(item, out) }
            value.isJsonPrimitive -> out += value.asJsonPrimitive.asString
        }
    }

    private fun rawTexts(changes: JsonObject): List<String> {
        val all = mutableListOf(changes.text("plain_title"), changes.text("device_name"), changes.text("bot_name"),
            changes.text("command"))
        raw(changes.arguments(), all)
        return all
    }

    /** Whether the daemon hid part of what would run (an older daemon redacted it). */
    private fun hiddenPart(changes: JsonObject): Boolean = rawTexts(changes).any { MARKER in it }

    /**
     * What to warn about: invisible characters (shown as marks), and parts of the
     * request that are hidden (Allow is then off).
     */
    fun warning(changes: JsonObject?): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        val what = if (expectsCommand(changes)) "command" else "request"
        val out = mutableListOf<String>()
        if (rawTexts(changes).any(::hasHidden)) out += "This $what has hidden characters"
        if (hiddenPart(changes)) out += "Part of this $what is hidden"
        return out.joinToString(" · ")
    }

    /**
     * Why Allow is off, or "" when it may be offered. A device call is allowed only
     * when the user can read all of it: the command is known and nothing in it is
     * hidden, long code was opened in full, and settings past the face were seen.
     */
    fun blockReason(changes: JsonObject?, codeOpen: Boolean, detailsOpen: Boolean): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        val what = if (expectsCommand(changes)) "command" else "request"
        if (expectsCommand(changes) && rawCommand(changes).isEmpty()) return "The command could not be shown, so it can't be allowed."
        if (hiddenPart(changes)) return "Part of this $what is hidden, so it can't be allowed."
        if (!codeOpen && (isCut(command(changes), false) || isCut(stdin(changes), false)))
            return "Open the whole command above to allow it."
        if (!detailsOpen && lines(changes, all = true).size > MAX_LINES) return "Open Details to see every setting before you allow it."
        return ""
    }

    fun readyToApprove(changes: JsonObject?, codeOpen: Boolean, detailsOpen: Boolean): Boolean =
        blockReason(changes, codeOpen, detailsOpen).isEmpty()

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
        return code.split("\n").size <= 3 && length(code) <= 200 && stdin(changes).isEmpty() &&
            lines(changes, all = true).isEmpty() && warning(changes).isEmpty() &&
            readyToApprove(changes, codeOpen = false, detailsOpen = false)
    }

    /** Raw policy targets such as "device:<id>/<environment>" are ids, not names. */
    fun isRawTarget(target: String): Boolean = target.startsWith("device:")

    /** Long text that is not approved as-is: cut, but always saying so and by how much. */
    fun clip(text: String, max: Int): String =
        if (text.length <= max) text else text.take(max) + "… ${text.length - max} more characters"

    /** The bot's name as shown, or "A bot" when it is not known. */
    fun botName(name: String): String = oneLine(name.trim()).ifEmpty { "A bot" }

    /**
     * The bot a card names. A device call's own bot_name is the bot whose permission
     * it uses (for a job, the bot that started it), not the job's worker.
     */
    fun botName(changes: JsonObject?, recordName: String): String =
        botName(if (isDeviceAction(changes) && changes!!.text("bot_name").isNotEmpty()) changes.text("bot_name") else recordName)
}
