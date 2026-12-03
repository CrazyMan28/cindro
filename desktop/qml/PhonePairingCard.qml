import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// Shared extraction of the existing Settings phone QR/code pairing workflow.
Widgets.SectionCard {
    id: pairing
    objectName: "phonePairingCard"
    property bool waiting: false
    property bool requested: false
    property string qrSvg: ""
    property string code: ""
    property string payload: ""
    property double expiresAt: 0
    property int remaining: 0
    property string error: ""
    function clearCode() { qrSvg = ""; code = ""; payload = ""; expiresAt = 0; remaining = 0; }
    function secondsLeft() {
        const ms = expiresAt > 1e11 ? expiresAt : expiresAt * 1000;
        return Math.max(0, Math.round((ms - Date.now()) / 1000));
    }
    function start() {
        if (!bridge.connected || waiting) return;
        waiting = true;
        requested = true;
        error = "";
        requestTimeout.restart();
        bridge.devicesPairStart();
    }
    Connections {
        target: bridge
        function onConnectedChanged() { if (!bridge.connected) { pairing.waiting = false; pairing.requested = false; pairing.clearCode(); requestTimeout.stop(); } }
        function onPairingStarted(svg, code, payload, expiresAt) {
            if (!pairing.requested) return;
            requestTimeout.stop();
            pairing.waiting = false;
            pairing.requested = false;
            pairing.qrSvg = svg;
            pairing.code = code;
            pairing.payload = payload;
            pairing.expiresAt = expiresAt;
            pairing.remaining = pairing.secondsLeft();
            pairing.error = "";
        }
        function onErrorOccurred(message) {
            if (!pairing.waiting) return;
            pairing.waiting = false;
            requestTimeout.stop();
            pairing.error = message;
        }
    }
    Timer {
        id: requestTimeout
        interval: 15000
        onTriggered: { pairing.waiting = false; pairing.error = qsTr("Core has not returned a pairing code. Reconnect or try again."); }
    }
    Timer {
        interval: 1000
        repeat: true
        running: !!pairing.code && pairing.expiresAt > 0
        onTriggered: {
            pairing.remaining = pairing.secondsLeft();
            if (!pairing.remaining) { pairing.clearCode(); pairing.error = qsTr("Pairing code expired. Request a new code."); }
        }
    }
    Text { text: qsTr("Pair a phone"); color: Tokens.fg; font.family: Tokens.fontSans; font.pixelSize: 16; font.weight: Font.DemiBold }
    Text {
        Layout.fillWidth: true
        text: qsTr("Scan this code in the Cindro phone app, or enter the pairing code manually. Enroll approvals on the phone after pairing.")
        color: Tokens.mut; font.family: Tokens.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
    }
    Btn {
        objectName: "startPhonePairing"
        text: pairing.waiting ? qsTr("Generating…") : pairing.code ? qsTr("New pairing code") : qsTr("Pair a phone")
        variant: "pri"
        enabledBtn: bridge.connected && !pairing.waiting
        onClicked: pairing.start()
    }
    GridLayout {
        visible: !!pairing.code
        Layout.fillWidth: true
        columns: pairing.width >= 440 ? 2 : 1
        columnSpacing: 16; rowSpacing: 12
        Rectangle {
            Layout.preferredWidth: 148; Layout.preferredHeight: 148
            color: "white"; radius: 8
            Image {
                anchors.fill: parent; anchors.margins: 8
                source: pairing.qrSvg ? "data:image/svg+xml;utf8," + encodeURIComponent(pairing.qrSvg) : ""
                sourceSize.width: 264; sourceSize.height: 264
                fillMode: Image.PreserveAspectFit; smooth: false; cache: false
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 8
            Text { text: qsTr("Pairing code"); color: Tokens.mut; font.family: Tokens.fontSans; font.pixelSize: 12 }
            Text { objectName: "phonePairingCode"; text: pairing.code; color: Tokens.fg; font.family: Tokens.fontMono; font.pixelSize: 28; font.weight: Font.DemiBold }
            Text { text: qsTr("Expires in %1s").arg(pairing.remaining); color: Tokens.mut; font.family: Tokens.fontSans; font.pixelSize: 12 }
        }
    }
    Text { Layout.fillWidth: true; visible: !!pairing.error; text: pairing.error; color: Tokens.amber; font.family: Tokens.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap }
}
