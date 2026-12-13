.pragma library

// Plain words for an approval card. For a call on one of the user's shared
// devices the daemon sends the words itself in `changes` (plain_title,
// plain_action, plain_done, command); these pure helpers pick the right one and
// lay out every argument, so nothing the user approves is hidden and no ids or
// JSON reach the face of the card. Android mirrors this in ApprovalWords.kt;
// both are checked against design/approval-words.json.

// Lookups use hasOwnProperty so an argument named e.g. "constructor" can never
// pick up an Object.prototype member.
function own(map, key) {
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined
}

// Characters that are invisible or reorder text: control characters (except
// newline and tab), bidi overrides and isolates, zero-width marks, BOM and line
// separators. Shown as a visible ⟨U+XXXX⟩ so the card shows exactly what runs
// (Qt even reads U+009C in an elided Text as "show this other text instead").
var HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g

function hex(ch) {
    return ("0000" + ch.charCodeAt(0).toString(16).toUpperCase()).slice(-4)
}

function sanitize(value) {
    return String(value).replace(HIDDEN, function (ch) { return "⟨U+" + hex(ch) + "⟩" })
}

function hasHidden(value) {
    HIDDEN.lastIndex = 0
    var found = HIDDEN.test(String(value))
    HIDDEN.lastIndex = 0
    return found
}

// The daemon redacts secrets before anything is shown; say so in words.
function shown(value) {
    return sanitize(value).split("[REDACTED]").join("(value hidden)")
}

// One line per value: a newline in an argument shows as a visible ⏎.
function oneLine(value) {
    return shown(value).replace(/\r?\n/g, "⏎")
}

// Older daemons send no `command`; these are the arguments that hold it.
var COMMAND_ARGUMENT = { shell_run: "command", shell_start: "command", shell_input: "text" }

// Friendly names for argument keys a person is likely to see.
var ARGUMENT_NAMES = { cwd: "Folder", elevated: "As administrator", path: "Path", url: "Address",
                       name: "Name", text: "Text", env: "Environment" }

// Shown in their own code box (stdin) or not worth reading on the card (they
// are still listed under Details).
var NOT_ON_CARD = { stdin: true, timeout_s: true }

var MAX_LINES = 8

function text(value) {
    return typeof value === "string" ? value : ""
}

// Lists from the Bridge are Qt sequence wrappers: Array.isArray is false for them.
function isList(value) {
    return Array.isArray(value) || value instanceof Array
}

function isMap(value) {
    return !!value && typeof value === "object" && !isList(value)
}

function args(changes) {
    var value = changes ? changes.arguments : undefined
    return isMap(value) ? value : {}
}

function isDeviceAction(changes) {
    return !!changes && text(changes.environment).length > 0 && text(changes.tool).length > 0
}

function expectsCommand(changes) {
    return isDeviceAction(changes) && own(COMMAND_ARGUMENT, changes.tool) !== undefined
}

// The title for the action's state: what the bot wants while it waits, what it
// did once it ran, and what was asked otherwise. "" lets the card fall back to
// its own title (older daemons, non-device approvals).
function title(changes, status) {
    if (!isDeviceAction(changes)) return ""
    var words = text(changes.plain_title)
    if (status === "completed" && text(changes.plain_done)) words = changes.plain_done
    else if (status && status !== "awaiting_approval" && status !== "requested" && status !== "evaluating_policy"
             && text(changes.plain_action)) words = changes.plain_action
    return words ? oneLine(words) : ""
}

// The exact command to approve, or "" when the tool does not run one.
function command(changes) {
    if (!isDeviceAction(changes)) return ""
    if (text(changes.command)) return shown(changes.command)
    var key = own(COMMAND_ARGUMENT, changes.tool)
    return key ? shown(text(own(args(changes), key))) : ""
}

// Text the command reads on its standard input, shown in full.
function stdin(changes) {
    return isDeviceAction(changes) ? shown(text(own(args(changes), "stdin"))) : ""
}

// "2 lines · 15 chars" over a code box; "" when there is no code.
function stats(code) {
    code = String(code || "")
    if (!code.length) return ""
    var lines = code.split("\n").length
    return lines + (lines === 1 ? " line" : " lines") + " · " + code.length + (code.length === 1 ? " char" : " chars")
}

function label(key) {
    var name = own(ARGUMENT_NAMES, key) || oneLine(key).replace(/_/g, " ")
    return name.charAt(0).toUpperCase() + name.substring(1)
}

function count(value) {
    return isList(value) ? value.length : Object.keys(value).length
}

// The arguments on the face of the card: every environment variable as
// "Environment: NAME=value", other values as "Name: value" (nested ones as
// "Name: N settings"), at most 8 of those and then "+N more in Details".
function lines(changes) {
    if (!isDeviceAction(changes)) return []
    var values = args(changes)
    var skip = own(COMMAND_ARGUMENT, changes.tool)
    var terminal = changes.environment === "windows_terminal"
    var out = [], listed = 0, more = 0
    var keys = Object.keys(values)
    for (var i = 0; i < keys.length; ++i) {
        var key = keys[i]
        var value = values[key]
        if (key === skip || own(NOT_ON_CARD, key) || (terminal && key === "shell")) continue
        if (value === null || value === undefined) continue
        if (key === "env" && isMap(value)) {
            var names = Object.keys(value)
            for (var j = 0; j < names.length; ++j)
                out.push("Environment: " + oneLine(names[j]) + "=" + oneLine(value[names[j]]))
            continue
        }
        var shownValue = typeof value === "object" ? count(value) + (count(value) === 1 ? " setting" : " settings")
            : typeof value === "boolean" ? (value ? "yes" : "no") : oneLine(value)
        if (!shownValue.length) continue
        if (listed >= MAX_LINES) { ++more; continue }
        ++listed
        out.push(label(key) + ": " + shownValue)
    }
    if (more) out.push("+" + more + " more in Details")
    return out
}

function flatten(prefix, value, out) {
    if (isMap(value) || isList(value)) {
        var keys = isList(value) ? Object.keys(Array.prototype.slice.call(value)) : Object.keys(value)
        if (!keys.length) out.push(prefix + " = (empty)")
        for (var i = 0; i < keys.length; ++i)
            flatten((prefix ? prefix + "." : "") + oneLine(keys[i]), value[keys[i]], out)
    } else {
        out.push(prefix + " = " + (value === null || value === undefined ? "(none)" : oneLine(value)))
    }
}

// Every argument, flattened to "path = value", for Details.
function details(changes) {
    var out = []
    if (isDeviceAction(changes)) flatten("", args(changes), out)
    return out
}

// Any invisible or reordering character in what the user approves.
function warning(changes) {
    if (!isDeviceAction(changes)) return ""
    var raw = [text(changes.plain_title), text(changes.device_name), text(changes.bot_name), text(changes.command)]
    flattenRaw(args(changes), raw)
    for (var i = 0; i < raw.length; ++i)
        if (hasHidden(raw[i]))
            return expectsCommand(changes) ? "This command has hidden characters" : "This request has hidden characters"
    return ""
}

function flattenRaw(value, out) {
    if (isMap(value) || isList(value)) {
        var keys = Object.keys(isList(value) ? Array.prototype.slice.call(value) : value)
        for (var i = 0; i < keys.length; ++i) {
            out.push(keys[i])
            flattenRaw(value[keys[i]], out)
        }
    } else if (value !== null && value !== undefined) {
        out.push(String(value))
    }
}

// Running as administrator is always high risk.
function risk(changes, given) {
    return isDeviceAction(changes) && own(args(changes), "elevated") === true ? "high" : (given || "")
}

// Whether a short card (Home) can show everything: a short command, nothing else.
function fitsInline(changes) {
    if (!isDeviceAction(changes)) return true
    var code = command(changes)
    return code.split("\n").length <= 3 && code.length <= 200 && !stdin(changes)
        && lines(changes).length === 0 && !warning(changes)
}

// "Expires in 10 min" / "Expires in 2 h"; "" once it has passed.
function expiresIn(expiresAt, now) {
    var minutes = Math.ceil((Number(expiresAt) - Number(now)) / 60000)
    if (!(minutes > 0)) return ""
    return minutes < 90 ? "Expires in " + minutes + " min" : "Expires in " + Math.round(minutes / 60) + " h"
}

// Raw policy targets such as "device:<id>/<environment>" are ids, not names.
function isRawTarget(target) {
    return /^device:/.test(String(target || ""))
}
