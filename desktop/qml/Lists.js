.pragma library

// Lists that come from C++ (daemon events and RPC results through Bridge) are
// Qt sequence wrappers, not JS Arrays: they index and have .length, but
// Array.isArray() is false and they lack filter/map/join. Every list read from an
// event or result goes through toArray() first.

function toArray(value) {
    if (Array.isArray(value))
        return value
    if (value === null || value === undefined || typeof value !== "object" || typeof value.length !== "number")
        return []
    const out = []
    for (let i = 0; i < value.length; i++)
        out.push(value[i])
    return out
}

// A message event's suggested_replies: strings only, blank ones dropped, at most 4.
function suggestedReplies(ev) {
    if (!ev)
        return []
    return toArray(ev.suggested_replies)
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
