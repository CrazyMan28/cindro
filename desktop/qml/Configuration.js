.pragma library

function scopeLabel(scope) {
    const labels = {
        "calendar.read": qsTr("View calendar events"),
        "calendar.write": qsTr("Create or change calendar events"),
        "gmail.read": qsTr("Read Gmail messages"),
        "drive.read": qsTr("View Google Drive files"),
        "github.read": qsTr("View GitHub repositories and activity"),
        "github.write": qsTr("Make changes on GitHub"),
        "canvas.read": qsTr("View Canvas courses and assignments")
    }
    return labels[scope] || qsTr("Review account access")
}

function serviceName(service) {
    return ({
        calendar: qsTr("Google Calendar"), gmail: qsTr("Gmail"), drive: qsTr("Google Drive"),
        github: qsTr("GitHub"), canvas: qsTr("Canvas")
    })[service] || ""
}

function toolLabel(tool) {
    const parts = (tool || "").toLowerCase().split(/[._-]+/)
    const subject = parts.find(part => ["calendar", "github", "gmail", "drive", "desktop", "browser",
        "memory", "files", "workspace", "voice", "phone", "screen"].includes(part))
    const verbs = {
        list: qsTr("List"), read: qsTr("Read"), get: qsTr("View"), search: qsTr("Search"),
        create: qsTr("Create"), write: qsTr("Change"), update: qsTr("Update"),
        delete: qsTr("Delete"), open: qsTr("Open"), send: qsTr("Send")
    }
    const verb = parts.slice().reverse().find(part => verbs[part])
    if (!subject || !verb)
        return qsTr("A specific tool")
    const area = serviceName(subject) || subject
    return qsTr("%1 · %2").arg(verbs[verb]).arg(area)
}

function reasoningLabel(value) {
    return ({
        "": qsTr("Model default"), none: qsTr("Off · fastest replies"), minimal: qsTr("Minimal · simple requests"),
        low: qsTr("Quick · light reasoning"), medium: qsTr("Balanced · everyday tasks"),
        high: qsTr("Thorough · complex tasks"), xhigh: qsTr("Deep · hardest problems"),
        max: qsTr("Maximum · most time to think"), ultra: qsTr("Ultra · extended reasoning"), adaptive: qsTr("Adaptive · model chooses")
    })[value] || qsTr("Provider option · %1").arg(value)
}
