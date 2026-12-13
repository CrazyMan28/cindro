.pragma library

// Plain words for an approval card. For a call on one of the user's shared
// devices the daemon sends the words itself in `changes` (plain_title,
// plain_action, plain_done, command, bot_name); these pure helpers pick the
// right one, lay out every argument and decide whether Allow may be offered,
// so nothing the user approves is hidden and no ids or JSON reach the face of
// the card. Android mirrors this in ApprovalWords.kt; both are checked against
// design/approval-words.json.

// Lookups use hasOwnProperty so an argument named e.g. "constructor" can never
// pick up an Object.prototype member.
function own(map, key) {
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined
}

// Characters that are invisible or reorder text: controls (except tab and
// newline; CR only on its own), format characters (zero-width, bidi, word
// joiner, tag characters), line/paragraph separators, fillers and variation
// selectors. Shown as a visible ⟨U+XXXX⟩ so the card shows exactly what runs.
// The same set as Android's ApprovalWords.kt and the daemon's
// DeviceRegistry::isHiddenCharacter. Listed by code point: this engine has no \p{…}.
var HIDDEN = /\r(?!\n)|[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u115f-\u1160\u17b4-\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ud800-\udfff\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{110bd}\u{110cd}\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu

function mark(ch) {
    var hex = ch.codePointAt(0).toString(16).toUpperCase()
    while (hex.length < 4) hex = "0" + hex
    return "⟨U+" + hex + "⟩"
}

// A Windows line ending is just a new line.
function lf(value) {
    return String(value).replace(/\r\n/g, "\n")
}

function sanitize(value) {
    return lf(value).replace(HIDDEN, mark)
}

function hasHidden(value) {
    HIDDEN.lastIndex = 0
    var found = HIDDEN.test(lf(value))
    HIDDEN.lastIndex = 0
    return found
}

// The daemon's redaction marker. A device call that needed it is refused by
// the daemon; one from an older daemon is shown as hidden and can't be allowed.
var MARKER = "[REDACTED]"

// Argument values: the marker reads as "(value hidden)". Code boxes keep the
// exact text instead (command(), stdin()).
function shown(value) {
    return sanitize(value).split(MARKER).join("(value hidden)")
}

// One line per value: a newline in an argument shows as a visible ⏎.
function oneLine(value) {
    return shown(value).replace(/\n/g, "⏎")
}

// Older daemons send no `command`; these are the arguments that hold it.
var COMMAND_ARGUMENT = { shell_run: "command", shell_start: "command", shell_input: "text" }

// Friendly names for argument keys a person is likely to see.
var ARGUMENT_NAMES = { cwd: "Folder", elevated: "As administrator", path: "Path", url: "Address",
                       name: "Name", text: "Text", env: "Environment", close_stdin: "Close its input",
                       force: "Force stop" }

// Shown elsewhere: stdin in its own code box, the terminal's shell and job in
// the title. The timeout is not worth reading. All are listed under Details.
var NOT_ON_CARD = { stdin: true, timeout_s: true }
var NOT_ON_TERMINAL_CARD = { shell: true, job_id: true }

var MAX_LINES = 8
// A code box shows at most this much until the user opens it in full.
var COLLAPSED_LINES = 10
var COLLAPSED_CHARS = 1000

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

function entries(value) {
    var keys = isList(value) ? Object.keys(Array.prototype.slice.call(value)) : Object.keys(value)
    return keys.map(function (key) { return [key, value[key]] })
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

function rawCommand(changes) {
    if (!isDeviceAction(changes)) return ""
    if (text(changes.command)) return lf(changes.command)
    var key = own(COMMAND_ARGUMENT, changes.tool)
    return key ? lf(text(own(args(changes), key))) : ""
}

function rawStdin(changes) {
    return isDeviceAction(changes) ? lf(text(own(args(changes), "stdin"))) : ""
}

// The exact command to approve, or "" when the tool does not run one.
function command(changes) {
    return sanitize(rawCommand(changes))
}

// Text the command reads on its standard input, shown in full.
function stdin(changes) {
    return sanitize(rawStdin(changes))
}

// Code points, so a character outside the BMP counts once.
function length(value) {
    return String(value).replace(/[\ud800-\udbff][\udc00-\udfff]/g, "_").length
}

// "2 lines · 15 chars" over a code box, counted on the text that runs.
function stats(code) {
    code = String(code || "")
    if (!code.length) return ""
    var lines = code.split("\n").length
    var chars = length(code)
    return lines + (lines === 1 ? " line" : " lines") + " · " + chars + (chars === 1 ? " char" : " chars")
}

function commandStats(changes) {
    return stats(rawCommand(changes))
}

function stdinStats(changes) {
    return stats(rawStdin(changes))
}

// What a closed code box shows: the first lines, and at most COLLAPSED_CHARS.
function collapsed(code) {
    var out = String(code).split("\n").slice(0, COLLAPSED_LINES).join("\n")
    if (out.length > COLLAPSED_CHARS) {
        var end = COLLAPSED_CHARS
        if (/[\ud800-\udbff]/.test(out.charAt(end - 1))) --end
        out = out.substring(0, end)
    }
    return out
}

function isCut(code, expanded) {
    return !expanded && collapsed(code) !== String(code)
}

// "continues, 30 more lines" / "continues, 500 more characters"
function more(code) {
    code = String(code)
    var lines = code.split("\n").length - COLLAPSED_LINES
    if (lines > 0) return lines === 1 ? "continues, 1 more line" : "continues, " + lines + " more lines"
    var chars = length(code) - length(collapsed(code))
    return chars === 1 ? "continues, 1 more character" : "continues, " + chars + " more characters"
}

function label(key) {
    var name = own(ARGUMENT_NAMES, key) || oneLine(key).replace(/_/g, " ")
    return name.charAt(0).toUpperCase() + name.substring(1)
}

function scalar(value) {
    return typeof value === "boolean" ? (value ? "yes" : "no") : oneLine(value)
}

// Every leaf under a nested value, as [path, value].
function leaves(prefix, value, out) {
    if (isMap(value) || isList(value)) {
        var list = entries(value)
        if (!list.length) out.push([prefix, "(empty)"])
        for (var i = 0; i < list.length; ++i)
            leaves((prefix ? prefix + "." : "") + oneLine(list[i][0]), list[i][1], out)
    } else if (value !== null && value !== undefined) {
        out.push([prefix, scalar(value)])
    }
}

// The arguments on the face of a card, every one in full: environment
// variables as "Environment: NAME=value", nested values one leaf per line
// ("Options › raw: yes"), others as "Name: value". The face lists at most 8
// (then "+N more in Details", and Allow waits for Details); `all` lists every one.
function lines(changes, all) {
    if (!isDeviceAction(changes)) return []
    var values = args(changes)
    var skip = own(COMMAND_ARGUMENT, changes.tool)
    var terminal = changes.environment === "windows_terminal"
    var out = []
    var list = entries(values)
    for (var i = 0; i < list.length; ++i) {
        var key = list[i][0], value = list[i][1]
        if (key === skip || own(NOT_ON_CARD, key) || (terminal && own(NOT_ON_TERMINAL_CARD, key))) continue
        if (value === null || value === undefined) continue
        if (key === "env" && isMap(value)) {
            var env = []
            leaves("", value, env)
            for (var j = 0; j < env.length; ++j) out.push("Environment: " + env[j][0] + "=" + env[j][1])
        } else if (isMap(value) || isList(value)) {
            var nested = []
            leaves("", value, nested)
            for (var k = 0; k < nested.length; ++k)
                out.push(label(key) + (nested[k][0] ? " › " + nested[k][0].split(".").join(" › ") : "") + ": " + nested[k][1])
        } else {
            var shownValue = scalar(value)
            if (shownValue.length) out.push(label(key) + ": " + shownValue)
        }
    }
    if (!all && out.length > MAX_LINES) {
        var extra = out.length - MAX_LINES
        out = out.slice(0, MAX_LINES)
        out.push("+" + extra + " more in Details")
    }
    return out
}

function flatten(prefix, value, out) {
    if (isMap(value) || isList(value)) {
        var list = entries(value)
        if (!list.length) out.push(prefix + " = (empty)")
        for (var i = 0; i < list.length; ++i)
            flatten((prefix ? prefix + "." : "") + oneLine(list[i][0]), list[i][1], out)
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

function strings(value, out) {
    if (isMap(value) || isList(value)) {
        var list = entries(value)
        for (var i = 0; i < list.length; ++i) {
            out.push(String(list[i][0]))
            strings(list[i][1], out)
        }
    } else if (value !== null && value !== undefined) {
        out.push(String(value))
    }
}

function rawTexts(changes) {
    var all = [text(changes.plain_title), text(changes.device_name), text(changes.bot_name), text(changes.command)]
    strings(args(changes), all)
    return all
}

// Whether the daemon hid part of what would run (an older daemon redacted it).
function hiddenPart(changes) {
    if (!isDeviceAction(changes)) return false
    var all = rawTexts(changes)
    for (var i = 0; i < all.length; ++i)
        if (all[i].indexOf(MARKER) >= 0) return true
    return false
}

// What to warn about: invisible characters (shown as marks), and parts of the
// request that are hidden (Allow is then off).
function warning(changes) {
    if (!isDeviceAction(changes)) return ""
    var what = expectsCommand(changes) ? "command" : "request"
    var out = []
    var all = rawTexts(changes)
    for (var i = 0; i < all.length; ++i)
        if (hasHidden(all[i])) { out.push("This " + what + " has hidden characters"); break }
    if (hiddenPart(changes)) out.push("Part of this " + what + " is hidden")
    return out.join(" · ")
}

// Why Allow is off, or "" when it may be offered. A device call is allowed only
// when the user can read all of it: the command is known and nothing in it is
// hidden, long code was opened in full, and settings past the face were seen.
function blockReason(changes, codeOpen, detailsOpen) {
    if (!isDeviceAction(changes)) return ""
    if (expectsCommand(changes) && !rawCommand(changes)) return "The command could not be shown, so it can't be allowed."
    if (hiddenPart(changes))
        return "Part of this " + (expectsCommand(changes) ? "command" : "request") + " is hidden, so it can't be allowed."
    if (!codeOpen && (isCut(command(changes), false) || isCut(stdin(changes), false)))
        return "Open the whole command above to allow it."
    if (!detailsOpen && lines(changes, true).length > MAX_LINES) return "Open Details to see every setting before you allow it."
    return ""
}

function readyToApprove(changes, codeOpen, detailsOpen) {
    return blockReason(changes, codeOpen, detailsOpen) === ""
}

// Running as administrator is always high risk.
function risk(changes, given) {
    return isDeviceAction(changes) && own(args(changes), "elevated") === true ? "high" : (given || "")
}

// Whether a short card (Home) can show everything: a short command, nothing else.
function fitsInline(changes) {
    if (!isDeviceAction(changes)) return true
    var code = command(changes)
    return code.split("\n").length <= 3 && length(code) <= 200 && !stdin(changes)
        && lines(changes, true).length === 0 && !warning(changes) && readyToApprove(changes, false, false)
}

// The bot as the card names it. A device call's own bot_name is the bot whose
// grants authorise it (for a job, the bot that started it), not the job's worker.
function botName(changes, recordName) {
    var name = isDeviceAction(changes) && text(changes.bot_name) ? changes.bot_name : text(recordName)
    return oneLine(name.trim())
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
