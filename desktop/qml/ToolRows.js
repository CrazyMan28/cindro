.pragma library
// Tool rows for activity transcripts (the Computer page): ONE "tool" row per
// call, the same envelope the chat uses ({i:input, o:output, d:done, s:server,
// l:label, x:detail}), so ChatDelegate draws the same card or pill there and a
// finished call reads in the past tense. append() adds a tool_call row and
// folds the matching tool_result into it; other events are left to the caller.

function argsText(ev) {
    return ev.args !== undefined ? JSON.stringify(ev.args, null, 2) : ""
}

// Returns true when `ev` was a tool event and the model was updated.
function append(model, ev) {
    var kind = ev.kind !== undefined ? ev.kind : ""
    if (kind === "tool_call") {
        model.append({
            "kind": "tool", "role": "tool",
            "text": JSON.stringify({ i: argsText(ev), o: "", d: false,
                                     s: ev.server !== undefined ? "" + ev.server : "",
                                     l: ev.label !== undefined ? "" + ev.label : "" }),
            "callId": ev.call_id !== undefined ? "" + ev.call_id : "",
            "toolName": ev.name !== undefined ? "" + ev.name : "tool",
            "approvalId": "", "risk": "", "ok": true, "streaming": false
        })
        return true
    }
    if (kind !== "tool_result")
        return false
    var cid = ev.call_id !== undefined ? "" + ev.call_id : ""
    var output = ev.output !== undefined ? "" + ev.output : ""
    var input = argsText(ev)
    var name = ev.name !== undefined && ("" + ev.name).length > 0 ? "" + ev.name : ""
    var server = ev.server !== undefined ? "" + ev.server : ""
    var label = ev.label !== undefined ? "" + ev.label : ""
    if (cid.length > 0) {
        for (var i = model.count - 1; i >= 0; i--) {
            var row = model.get(i)
            if (row.kind !== "tool" || row.callId !== cid)
                continue
            var d = { i: "", o: "", d: false, s: "", l: "" }
            try { d = JSON.parse(row.text) } catch (e) {}
            d.o = output
            d.d = true
            if (!d.i && input.length > 0) d.i = input
            if (!d.s && server.length > 0) d.s = server
            if (!d.l && label.length > 0) d.l = label
            if (ev.detail !== undefined) d.x = ev.detail
            model.setProperty(i, "text", JSON.stringify(d))
            model.setProperty(i, "ok", ev.ok !== false)
            if (name.length > 0 && (row.toolName === "" || row.toolName === "tool"))
                model.setProperty(i, "toolName", name)
            return true
        }
    }
    model.append({
        "kind": "tool", "role": "tool",
        "text": JSON.stringify({ i: input, o: output, d: true, s: server, l: label,
                                 x: ev.detail !== undefined ? ev.detail : null }),
        "callId": cid, "toolName": name.length > 0 ? name : "result",
        "approvalId": "", "risk": "", "ok": ev.ok !== false, "streaming": false
    })
    return true
}
