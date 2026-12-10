.pragma library

// Keep the underlying transcript intact so changing mode reveals its history.
function showInChat(kind, ok, detailed) {
    if (detailed) return true
    if (kind === "thinking") return false
    if (kind === "tool") return !ok
    return true
}

// A compact, bounded view of recorded tool events; never expose arguments or output.
function recentActivity(model, limit) {
    var result = []
    for (var i = model.count - 1; i >= 0 && i >= model.count - 200 && result.length < limit; --i) {
        var row = model.get(i)
        if (row.kind !== "tool") continue
        var data = {}
        try { data = JSON.parse(row.text) } catch (e) {}
        var label = typeof data.l === "string" && data.l.trim().length ? data.l.trim().slice(0, 100) : "Operation"
        var state = data.d === true ? (row.ok === false ? "Failed" : "Completed")
                  : data.d === false ? "No result recorded" : "Recorded"
        result.unshift({label: label, state: state})
    }
    return result
}
