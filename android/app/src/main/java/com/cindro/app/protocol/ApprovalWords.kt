package com.cindro.app.protocol

import com.google.gson.JsonObject

/**
 * Plain words for an approval. A bot asking to use one of the user's shared
 * devices arrives with internals (device ids, tool names, policy ids); these pure
 * helpers turn the daemon's `changes` object into what a person needs to decide:
 * who, what, and where. The desktop says exactly the same (desktop/qml/ApprovalText.js).
 */
object ApprovalWords {
    /** The tools that run a typed command, and the argument that holds it. */
    private val commandArgument = mapOf("shell_run" to "command", "shell_start" to "command", "shell_input" to "text")

    /** Friendly names for argument keys a person is likely to see. */
    private val argumentNames = mapOf(
        "cwd" to "Folder", "timeout_s" to "Time limit (seconds)", "elevated" to "As administrator",
        "path" to "Path", "url" to "Address", "name" to "Name", "text" to "Text",
    )

    private fun JsonObject.text(key: String): String =
        get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString.orEmpty()

    private fun JsonObject.arguments(): JsonObject =
        get("arguments")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()

    fun isDeviceAction(changes: JsonObject?): Boolean =
        changes != null && changes.text("environment").isNotBlank() && changes.text("tool").isNotBlank()

    private fun shellName(shell: String): String = when (shell) {
        "powershell" -> "PowerShell"
        "pwsh" -> "PowerShell 7"
        "cmd" -> "CMD"
        "bash" -> "Git Bash"
        "wsl" -> "WSL"
        else -> ""
    }

    /** A short place on the device, e.g. "PowerShell" or "your Chrome"; older daemons send no `place`. */
    fun place(changes: JsonObject?): String {
        if (changes == null) return ""
        changes.text("place").takeIf { it.isNotBlank() }?.let { return it }
        return when (changes.text("environment")) {
            "windows_terminal" -> shellName(changes.arguments().text("shell")).ifBlank { "the terminal" }
            "windows_chrome" -> "your Chrome"
            "windows_real" -> "your desktop"
            "windows_workspace" -> "shared folders"
            "windows_inventory" -> "app list"
            "coding" -> "coding agents"
            else -> ""
        }
    }

    private fun verb(tool: String): String = when (tool) {
        "shell_run", "shell_start" -> "run this"
        "shell_input" -> "type this into a running command"
        "shell_cancel" -> "stop a running command"
        else -> "use “${tool.replace('_', ' ')}”"
    }

    /** "Cindro wants to run this on yourmom (PowerShell)"; null when this is not a device action. */
    fun title(botName: String, changes: JsonObject?): String? {
        if (changes == null || !isDeviceAction(changes)) return null
        val device = changes.text("device_name").ifBlank { "your device" }
        val where = place(changes)
        return "${botName.ifBlank { "Cindro" }} wants to ${verb(changes.text("tool"))} on $device" +
            if (where.isNotBlank()) " ($where)" else ""
    }

    /** The exact command to approve, or "" when the tool does not run one. */
    fun command(changes: JsonObject?): String {
        if (changes == null || !isDeviceAction(changes)) return ""
        val key = commandArgument[changes.text("tool")] ?: return ""
        return changes.arguments().text(key)
    }

    /**
     * The remaining arguments as "Name: value" lines. Only simple values are shown;
     * nested objects stay in Details so the card never shows raw JSON.
     */
    fun argumentLines(changes: JsonObject?): List<String> {
        if (changes == null || !isDeviceAction(changes)) return emptyList()
        val skip = commandArgument[changes.text("tool")]
        val terminal = changes.text("environment") == "windows_terminal"
        val lines = mutableListOf<String>()
        for ((key, element) in changes.arguments().entrySet()) {
            if (lines.size >= 8) break
            if (key == skip || (terminal && key == "shell")) continue
            if (!element.isJsonPrimitive) continue
            val primitive = element.asJsonPrimitive
            val value = if (primitive.isBoolean) (if (primitive.asBoolean) "yes" else "no") else primitive.asString
            if (value.isBlank()) continue
            val name = (argumentNames[key] ?: key.replace('_', ' ')).replaceFirstChar { it.uppercaseChar() }
            lines += "$name: ${if (value.length > 160) value.take(159) + "…" else value}"
        }
        return lines
    }

    /** Raw policy targets such as "device:<id>/<environment>" are ids, not names. */
    fun isRawTarget(target: String): Boolean = target.startsWith("device:")
}
