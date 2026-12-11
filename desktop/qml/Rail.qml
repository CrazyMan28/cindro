import QtQuick
import QtQuick.Layouts

// M4 / E18.05: the prototype rail — Home, Bots, Inbox, (space), Search,
// Settings. The s3 indicator with its white edge bar springs between the top
// items (transform .45s spring); hover scales 1.06; amber count badges.
Rectangle {
    id: rail
    property string currentKey: "home"
    property int homeBadge: 0
    property int inboxBadge: 0
    signal navigate(string key)
    signal search()

    readonly property var topItems: [["home", "home", "Home"], ["bots", "chat", "Bots"], ["inbox", "inbox", "Inbox"]]
    readonly property int topIndex: currentKey === "home" ? 0 : (currentKey === "bots" || currentKey.indexOf("bot:") === 0) ? 1
                                  : currentKey === "inbox" ? 2 : -1

    implicitWidth: 64
    color: Tokens.bg
    Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Tokens.line }

    // the sliding indicator (behind the buttons)
    Rectangle {
        id: ind
        x: 10
        y: 10 + Math.max(rail.topIndex, 0) * 48
        width: 44; height: 44; radius: 12
        color: Tokens.s3
        visible: rail.topIndex >= 0
        Behavior on y { NumberAnimation { duration: Motion.slow; easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring } }
        Rectangle { x: -10; y: 12; width: 3; height: 20; radius: 1.5; color: Tokens.fg }
        Rectangle { anchors.fill: parent; radius: 12; color: "transparent"; border.width: 0
            Rectangle { anchors.top: parent.top; anchors.horizontalCenter: parent.horizontalCenter; width: parent.width - 8; height: 1; color: Qt.rgba(1, 1, 1, 0.06) } }
    }

    component RailButton: Item {
        id: rb
        property string key: ""
        property string icon: ""
        property string tip: ""
        property int badge: 0
        property bool current: false
        signal activated()
        width: 44; height: 44
        Rectangle {
            anchors.fill: parent
            radius: 12
            color: (ma.containsMouse && !rb.current) ? Tokens.s2 : "transparent"
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(200) } }
        }
        Icon {
            anchors.centerIn: parent
            name: rb.icon
            size: 20
            color: (rb.current || ma.containsMouse) ? Tokens.fg : Tokens.faint
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(200) } }
        }
        scale: ma.containsMouse && !Motion.reduced ? 1.06 : 1
        Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(250); easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring } }
        Rectangle {
            visible: rb.badge > 0
            anchors.top: parent.top; anchors.right: parent.right
            anchors.topMargin: 6; anchors.rightMargin: 6
            height: 15; width: Math.max(15, badgeTxt.implicitWidth + 6); radius: 7.5
            color: Tokens.amber
            Text { id: badgeTxt; anchors.centerIn: parent; text: rb.badge; color: "#000000"; font.pixelSize: 10; font.weight: Font.Bold; font.family: Theme.fontSans }
        }
        MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: rb.activated() }
        ToolTipLite { text: rb.tip; shown: ma.containsMouse }
    }

    // a tiny tooltip (the prototype uses title= attributes)
    component ToolTipLite: Rectangle {
        property string text: ""
        property bool shown: false
        visible: shown && text.length > 0
        x: parent.width + 8; y: (parent.height - height) / 2
        z: 50
        width: tt.implicitWidth + 14; height: 22; radius: 6
        color: Tokens.s3; border.width: 1; border.color: Tokens.line2
        Text { id: tt; anchors.centerIn: parent; text: parent.text; color: Tokens.fg; font.pixelSize: 11; font.family: Theme.fontSans }
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.topMargin: 10
        anchors.bottomMargin: 10
        spacing: 4
        Repeater {
            model: rail.topItems
            delegate: RailButton {
                required property var modelData
                required property int index
                Layout.alignment: Qt.AlignHCenter
                key: modelData[0]; icon: modelData[1]; tip: modelData[2]
                current: rail.topIndex === index
                badge: modelData[0] === "home" ? rail.homeBadge : modelData[0] === "inbox" ? rail.inboxBadge : 0
                onActivated: rail.navigate(key)
            }
        }
        Item { Layout.fillHeight: true }
        RailButton {
            Layout.alignment: Qt.AlignHCenter
            key: "search"; icon: "search"; tip: "Search  (Ctrl K)"
            onActivated: rail.search()
        }
        RailButton {
            Layout.alignment: Qt.AlignHCenter
            key: "settings"; icon: "gear"; tip: "Settings"
            current: rail.currentKey === "settings" || rail.currentKey.indexOf("settings:") === 0
            onActivated: rail.navigate("settings")
            Rectangle {   // settings has its own (static) indicator when current
                anchors.fill: parent; radius: 12; z: -1
                color: parent.current ? Tokens.s3 : "transparent"
            }
        }
    }
}
