.pragma library

// Lists that come from C++ (daemon events and RPC results through Bridge) are
// Qt sequence wrappers: `instanceof Array` is true and Array methods work, but
// Array.isArray() is FALSE. Never gate Bridge data on Array.isArray(); use
// toArray() (a real JS array copy, capped) or join().

const MAX_ITEMS = 10000

function toArray(value, max) {
    const cap = max === undefined ? MAX_ITEMS : max
    if (Array.isArray(value))
        return value.length > cap ? value.slice(0, cap) : value
    if (value === null || value === undefined || typeof value !== "object")
        return []
    const n = value.length
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0)
        return []
    const out = []
    for (let i = 0; i < Math.min(n, cap); i++)
        out.push(value[i])
    return out
}

// A message event's suggested_replies: strings only, blank ones dropped, at most 4.
function suggestedReplies(ev) {
    if (!ev)
        return []
    return toArray(ev.suggested_replies, 16)
        .filter(x => typeof x === "string" && x.trim().length)
        .slice(0, 4)
}

// A list (or a plain value) as display text.
function join(value, separator) {
    if (value === null || value === undefined)
        return ""
    if (typeof value === "object" && typeof value.length === "number")
        return toArray(value).join(separator)
    return "" + value
}
