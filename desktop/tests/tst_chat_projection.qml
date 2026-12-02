import QtQuick
import QtTest
import "../qml/ChatProjection.js" as Projection

TestCase {
    name: "ChatProjection"

    function test_modeSwitchRetainsTechnicalHistory() {
        compare(Projection.showInChat("tool", true, false), false)
        compare(Projection.showInChat("tool", true, true), true)
        compare(Projection.showInChat("thinking", true, false), false)
        compare(Projection.showInChat("tool", false, false), true)
        for (const kind of ["message", "approval", "question", "attachment", "chat_card", "generated_widget", "error"])
            compare(Projection.showInChat(kind, true, false), true)
    }
}
