import QtQuick
import QtTest
import CindroSidebar
TestCase {
    name: "CompanionDelegate"
    Component {
        id: rowFactory
        ChatDelegate { index: 0; kind: "tool"; role: "tool"; text: "{}"; callId: "1"; toolName: "tool"; approvalId: ""; risk: ""; ok: true; streaming: false; filterCompanionActivity: true; width: 600 }
    }
    function test_mode() {
        Theme.detailedChat = false
        let row = createTemporaryObject(rowFactory, this)
        verify(row !== null)
        compare(row.showRow, false)
        compare(row.implicitHeight, 0)
        Theme.detailedChat = true
        tryCompare(row, "showRow", true)
        tryVerify(function() { return row.implicitHeight > 0 })
        Theme.detailedChat = false
        row.ok = false
        tryCompare(row, "showRow", true)
        tryVerify(function() { return row.implicitHeight > 0 })
    }
}
