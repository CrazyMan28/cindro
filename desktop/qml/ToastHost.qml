import QtQuick
import QtQuick.Layouts
import CindroSidebar

// M4 toasts: bottom-centre pills (s3 at 85%, 8×14 padding, 13px, optional icon),
// springing in (y +16, scale .9, .45s), held 2.8s, fading out over .15s, stacked
// 8px apart. Show one from anywhere with Theme.toast(text, icon, kind).
Item {
    id: host
    anchors.fill: parent
    z: 1000
    property int bottomMargin: 24

    function show(text, icon, kind) {
        if (!text)
            return
        toasts.append({ text: String(text), icon: icon || "", kind: kind || "" })
        while (toasts.count > 4)
            toasts.remove(0)
    }
    Connections {
        target: Theme
        function onToastRequested(text, icon, kind) { host.show(text, icon, kind) }
    }
    ListModel { id: toasts }

    Column {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: host.bottomMargin
        spacing: 8
        Repeater {
            model: toasts
            delegate: Rectangle {
                id: toast
                required property int index
                required property string text
                required property string icon
                required property string kind
                anchors.horizontalCenter: parent ? parent.horizontalCenter : undefined
                implicitWidth: Math.min(host.width - 48, row.implicitWidth + 28)
                implicitHeight: row.implicitHeight + 16
                radius: height / 2
                color: Qt.rgba(Tokens.s3.r, Tokens.s3.g, Tokens.s3.b, 0.85)
                border.width: 1
                border.color: toast.kind === "bad" ? Qt.rgba(Tokens.red.r, Tokens.red.g, Tokens.red.b, 0.35) : Tokens.line2
                Accessible.role: Accessible.AlertMessage
                Accessible.name: toast.text
                opacity: 0
                scale: Motion.toastFrom
                transform: Translate { id: lift; y: Motion.toastRise }
                RowLayout {
                    id: row
                    anchors.centerIn: parent
                    width: Math.min(implicitWidth, toast.width - 28)
                    spacing: 8
                    Icon {
                        visible: toast.icon.length > 0
                        name: toast.icon; size: 15
                        color: toast.kind === "bad" ? Tokens.red : toast.kind === "ok" ? Tokens.green
                             : toast.kind === "warn" ? Tokens.amber : Tokens.fg
                    }
                    Text {
                        Layout.fillWidth: true
                        text: toast.text
                        textFormat: Text.PlainText
                        elide: Text.ElideRight
                        color: Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                    }
                }
                Component.onCompleted: enter.start()
                ParallelAnimation {
                    id: enter
                    NumberAnimation { target: toast; property: "opacity"; to: 1; duration: Motion.fast }
                    NumberAnimation { target: toast; property: "scale"; to: 1; duration: Motion.toastIn
                        easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring }
                    NumberAnimation { target: lift; property: "y"; to: 0; duration: Motion.toastIn
                        easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring }
                    onFinished: hold.start()
                }
                Timer { id: hold; interval: Motion.toastHold; onTriggered: leave.start() }
                SequentialAnimation {
                    id: leave
                    NumberAnimation { target: toast; property: "opacity"; to: 0; duration: Math.max(1, Motion.fast) }
                    ScriptAction { script: if (toast.index >= 0 && toast.index < toasts.count) toasts.remove(toast.index) }
                }
                TapHandler { onTapped: { hold.stop(); leave.start() } }
            }
        }
    }
}
