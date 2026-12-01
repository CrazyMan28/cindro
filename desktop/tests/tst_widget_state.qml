import QtQuick
import QtTest
import "../qml/WidgetState.js" as WidgetState

TestCase {
    name: "WidgetState"

    function test_duration() {
        const duration = {op: "format_duration", args: [{get: "uptime"}]}
        const bindings = {uptime: "core.uptime_hours"}
        compare(WidgetState.display(duration, {uptime: null}, bindings, "", "Waiting", "Invalid"), "Waiting")
        compare(WidgetState.display(duration, {uptime: 0}, bindings, "", "Waiting", "Invalid"), "0m")
        compare(WidgetState.display(duration, {uptime: 26.5}, bindings, "", "Waiting", "Invalid"), "1d 2h 30m")

        const snapshot = WidgetState.snapshot({type: "text", text: duration, bindings: bindings,
                                              state: {uptime: null}}, {}, {uptime: 26.5})
        compare(WidgetState.evaluate(snapshot.text, {}, 0), "1d 2h 30m")
    }

    function test_persistedTemplateText() {
        const bindings = {uptime: "core.uptime_hours"}
        for (const raw of ["Uptime: {{uptime}}", "Uptime: ${uptime}", '{"get":"uptime"}']) {
            compare(WidgetState.display(raw, {}, bindings, "", "Waiting", "Invalid"), "Invalid")
            compare(WidgetState.display(raw, {}, {}, "", "Waiting", "Invalid"), raw)
        }
        const saved = WidgetState.snapshot({type: "text", text: "Uptime: {{uptime}}", bindings: bindings,
                                           state: {uptime: null, note: ""}}, {note: "${name}"}, {uptime: 26.5})
        compare(saved.text, "")
        compare(saved.state.note, "${name}")
    }
}
