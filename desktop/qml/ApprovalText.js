.pragma library

// Plain words for an approval card. A bot asking to use one of the user's
// shared devices arrives with internals (device ids, tool names, policy ids);
// these pure helpers turn the daemon's `changes` object into what a person
// needs to decide: who, what, and where. Android mirrors this in
// ApprovalWords.kt so both apps say the same thing.

// The tools that run a typed command, and the argument that holds it.
var COMMAND_ARGUMENT = { shell_run: "command", shell_start: "command", shell_input: "text" }

// Friendly names for argument keys a person is likely to see.
var ARGUMENT_NAMES = { cwd: "Folder", timeout_s: "Time limit (seconds)", elevated: "As administrator",
                       path: "Path", url: "Address", name: "Name", text: "Text" }

function isDeviceAction(changes) {
    return !!changes && typeof changes.environment === "string" && typeof changes.tool === "string"
        && changes.environment.length > 0 && changes.tool.length > 0
}

function shellName(shell) {
    return ({ powershell: "PowerShell", pwsh: "PowerShell 7", cmd: "CMD", bash: "Git Bash", wsl: "WSL" })[shell] || ""
}

// A short place on the device, e.g. "PowerShell" or "your Chrome". The daemon
// sends `place`; older daemons only send the environment, so fall back to it.
function placeFor(changes) {
    if (!changes) return ""
    if (typeof changes.place === "string" && changes.place.length) return changes.place
    var args = changes.arguments || {}
    switch (changes.environment) {
    case "windows_terminal": return shellName(args.shell) || "the terminal"
    case "windows_chrome": return "your Chrome"
    case "windows_real": return "your desktop"
    case "windows_workspace": return "shared folders"
    case "windows_inventory": return "app list"
    case "coding": return "coding agents"
    }
    return ""
}

function verbFor(tool) {
    if (tool === "shell_run" || tool === "shell_start") return "run this"
    if (tool === "shell_input") return "type this into a running command"
    if (tool === "shell_cancel") return "stop a running command"
    return "use “" + String(tool || "").replace(/_/g, " ") + "”"
}

// "Cindro wants to run this on yourmom (PowerShell)"; "" when not a device action.
function deviceTitle(botName, changes) {
    if (!isDeviceAction(changes)) return ""
    var device = typeof changes.device_name === "string" && changes.device_name.length
        ? changes.device_name : "your device"
    var place = placeFor(changes)
    return (botName || "Cindro") + " wants to " + verbFor(changes.tool) + " on " + device
        + (place ? " (" + place + ")" : "")
}

// The exact command to approve, or "" when the tool does not run one.
function commandFor(changes) {
    if (!isDeviceAction(changes)) return ""
    var key = COMMAND_ARGUMENT[changes.tool]
    var value = key ? (changes.arguments || {})[key] : undefined
    return typeof value === "string" ? value : ""
}

function shorten(text, limit) {
    return text.length > limit ? text.substring(0, limit - 1) + "…" : text
}

// The remaining arguments as "Name: value" lines. Only simple values are shown;
// nested objects stay in Details so the card never shows raw JSON.
function argumentLines(changes) {
    if (!isDeviceAction(changes)) return []
    var args = changes.arguments || {}
    var skip = COMMAND_ARGUMENT[changes.tool]
    var lines = []
    var keys = Object.keys(args)
    for (var i = 0; i < keys.length && lines.length < 8; ++i) {
        var key = keys[i]
        var value = args[key]
        if (key === skip || (key === "shell" && changes.environment === "windows_terminal")) continue
        if (value === null || value === undefined || typeof value === "object") continue
        if (typeof value === "boolean") value = value ? "yes" : "no"
        value = String(value)
        if (!value.length) continue
        var name = ARGUMENT_NAMES[key] || key.replace(/_/g, " ")
        lines.push(name.charAt(0).toUpperCase() + name.substring(1) + ": " + shorten(value, 160))
    }
    return lines
}

// Raw policy targets such as "device:<id>/<environment>" are ids, not names.
function isRawTarget(target) {
    return /^device:/.test(String(target || ""))
}
