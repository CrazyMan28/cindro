.pragma library

// Keep the underlying transcript intact so changing mode reveals its history.
function showInChat(kind, ok, detailed) {
    if (detailed) return true
    if (kind === "thinking") return false
    if (kind === "tool") return !ok
    return true
}
