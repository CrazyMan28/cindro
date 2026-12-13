.pragma library
// What a Windows sharing save sends (Bridge.windowsProviderSetup). The engine
// wants the whole choice every time, so the panels that change one part of it
// (WindowsSharing, the in-chat ComputerSetupCard, WindowsCodingSetup) all start
// from the same copy of what this PC shares now. One rule for all of them:
// a switch is on only when it is on now (never share more than was chosen).

// The bots that may use this PC. Core's grants win over the engine's own list,
// so a bot revoked in Core is never quietly granted again; the engine's list
// only counts while a save is still pending or Core has no grants yet.
function selectedBots(status) {
    var s = status || {}
    var device = ((s.core || {}).devices || []).filter(function (d) { return d.device_id === s.device_id })[0]
    if (s.pending || !device || !device.grants)
        return (s.bots || []).slice()
    return Object.keys(device.grants).filter(function (id) {
        return device.grants[id] === "a" || device.grants[id] === "y"
    })
}

// Does this engine have coding agents? A PC that never shared anything
// answered without the key before engines started sending it: there it is
// unknown, so the setup is offered (an engine without them says why on save).
function codingAvailable(status) {
    var s = status || {}
    return s.coding_available === true || (s.enrolled === false && s.coding_available === undefined)
}

function sharingSettings(status, overrides) {
    var s = status || {}
    var settings = {
        enabled: s.enabled === true, inventory: s.inventory === true, real: s.real === true,
        origins: (s.origins || []).slice(), chrome_access: s.chrome_access || "sites",
        files: s.files === true, office: s.office === true, uploads: s.uploads === true,
        downloads: s.downloads === true, terminal: s.terminal === true,
        terminal_elevation: s.terminal_elevation === true,
        directories: (s.directories || []).slice(), bots: selectedBots(s)
    }
    // An engine without coding agents rejects the switch, so it only goes to
    // one that says it has them.
    if (codingAvailable(s))
        settings.coding = s.coding === true
    for (var k in (overrides || {}))
        settings[k] = overrides[k]
    if (!codingAvailable(s))
        delete settings.coding
    settings.terminal_elevation = settings.terminal === true && settings.terminal_elevation === true
    return settings
}
