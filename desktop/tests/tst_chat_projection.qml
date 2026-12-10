import QtQuick
import QtTest
import "../qml/ChatProjection.js" as Projection

TestCase {
    name: "ChatProjection"
    ListModel { id: activityModel }

    function test_modeSwitchRetainsTechnicalHistory() {
        compare(Projection.showInChat("tool", true, false), false)
        compare(Projection.showInChat("tool", true, true), true)
        compare(Projection.showInChat("thinking", true, false), false)
        compare(Projection.showInChat("tool", false, false), true)
        for (const kind of ["message", "approval", "question", "attachment", "chat_card", "generated_widget", "error"])
            compare(Projection.showInChat(kind, true, false), true)
    }

    function test_recentActivityTracksRecordedResults() {
        activityModel.clear()
        activityModel.append({kind: "tool", ok: true, text: JSON.stringify({l: "Checking files", d: false, i: "secret"})})
        compare(Projection.recentActivity(activityModel, 5)[0].state, "No result recorded")
        activityModel.setProperty(0, "text", JSON.stringify({l: "Checking files", d: true, o: "private"}))
        var activity = Projection.recentActivity(activityModel, 5)
        compare(activity[0].state, "Completed")
        verify(JSON.stringify(activity).indexOf("private") < 0)
    }
}
