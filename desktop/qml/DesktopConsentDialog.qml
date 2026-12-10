import QtQuick
import QtQuick.Layouts
import QtQuick.Window

// The Windows engine's local consent, asked by the Cindro app itself: a bot
// wants to see and control this computer (or the enrolled Chrome profile).
// Always on top so it is seen over a full-screen app; "Don't ask again" makes
// the person's Yes stand for that bot until it expires or sharing changes.
Window {
    id: dlg
    objectName: "desktopConsentDialog"
    property var request: ({})
    property var botsById: ({})
    readonly property var bot: botsById[request.bot_id || ""] || ({})
    readonly property string botName: bot.name || "A bot"
    readonly property bool realDesktop: request.real_desktop === true
    property int secondsLeft: 0

    width: 420
    height: column.implicitHeight + 40
    visible: false
    flags: Qt.Dialog | Qt.WindowStaysOnTopHint | Qt.FramelessWindowHint
    color: "transparent"
    title: "Cindro"

    function open(req) {
        request = req || ({})
        remember.checked = true
        secondsLeft = Math.max(0, Math.round(((request.expires || 0) - Date.now()) / 1000))
        bridge.teamCall("bots.list", {})
        const screen = Qt.application.screens.length ? Qt.application.screens[0] : null
        if (screen) {
            x = screen.virtualX + (screen.width - width) / 2
            y = screen.virtualY + (screen.height - height) / 3
        }
        show()
        raise()
        requestActivate()
        card.opacity = 0
        card.scale = 0.96
        appear.restart()
    }
    function answer(allow) {
        bridge.respondDesktopConsent(request.id || "", allow, remember.checked)
        hide()
    }

    Connections {
        target: bridge
        function onDesktopConsentRequested(req) { dlg.open(req) }
        function onDesktopConsentClosed(id) { if (id === (dlg.request.id || "")) dlg.hide() }
        function onTeamResult(method, result, error) {
            if (method !== "bots.list" || error)
                return
            const map = {}
            for (const b of (result.bots || [])) {
                const i = b.identity || {}
                map[b.id] = { name: i.name || b.name || "", body: i.body || b.body || "blob", colour: i.colour || b.colour || "" }
            }
            dlg.botsById = map
        }
    }
    Timer {
        interval: 1000; repeat: true; running: dlg.visible
        onTriggered: { dlg.secondsLeft = Math.max(0, dlg.secondsLeft - 1); if (dlg.secondsLeft === 0) dlg.hide() }
    }

    ParallelAnimation {
        id: appear
        NumberAnimation { target: card; property: "opacity"; to: 1; duration: Theme.animatedDuration(160); easing.type: Easing.OutCubic }
        NumberAnimation { target: card; property: "scale"; to: 1; duration: Theme.animatedDuration(220); easing.type: Easing.OutBack }
    }

    Rectangle {
        id: card
        anchors.fill: parent
        anchors.margins: 6
        radius: 16
        color: Tokens.s1
        border.width: 1
        border.color: Tokens.line2
        Keys.onEscapePressed: dlg.answer(false)

        MouseArea {   // drag the frameless window
            anchors.fill: parent
            onPressed: dlg.startSystemMove()
        }

        ColumnLayout {
            id: column
            anchors { left: parent.left; right: parent.right; top: parent.top; margins: 18 }
            spacing: 12

            RowLayout {
                spacing: 12
                BotFace {
                    size: 40
                    bodyName: dlg.bot.body || "blob"
                    color: dlg.bot.colour || Tokens.accent
                    state: "working"
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 2
                    Text {
                        objectName: "consentTitle"
                        Layout.fillWidth: true
                        text: dlg.realDesktop ? qsTr("Let %1 use this computer?").arg(dlg.botName)
                                              : qsTr("Let %1 use Chrome?").arg(dlg.botName)
                        color: Tokens.fg; wrapMode: Text.WordWrap
                        font.family: Theme.fontSans; font.pixelSize: 16; font.weight: Font.DemiBold
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("Asks again in %1 s").arg(dlg.secondsLeft)
                        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11
                    }
                }
            }

            Text {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                color: Tokens.mut
                font.family: Theme.fontSans; font.pixelSize: 13
                text: (dlg.realDesktop
                       ? qsTr("It will see your screen, windows and clipboard and can move the mouse and type.")
                       : qsTr("It will see and control tabs in your enrolled Chrome profile."))
                      + " " + (dlg.realDesktop ? qsTr("Move the mouse or press a key at any time to take control back.")
                                               : qsTr("You can keep using your computer. Click Stop on the Cindro banner to end it."))
            }

            CindroCheckBox {
                id: remember
                objectName: "consentRemember"
                Layout.fillWidth: true
                checked: true
                text: qsTr("Don't ask again for %1 today").arg(dlg.botName)
            }

            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 4
                spacing: 8
                Item { Layout.fillWidth: true }
                Btn { objectName: "consentDeny"; text: qsTr("Don't allow"); variant: "ghost"; onClicked: dlg.answer(false) }
                Btn { objectName: "consentAllow"; text: qsTr("Allow"); variant: "pri"; onClicked: dlg.answer(true) }
            }
        }
    }
}
