import QtQuick
import QtQuick.Layouts

// M4 prototype `.btn`: pill button, variants pri | amber | danger | ghost, sm.
// Press springs to .95 like the prototype (.btn:active scale .95, spring).
Rectangle {
    id: b
    property string text: ""
    property string icon: ""
    property string variant: ""       // "" | pri | amber | danger | ghost
    property bool small: false
    property bool enabledBtn: true
    signal clicked()
    activeFocusOnTab: enabled && enabledBtn
    Accessible.role: Accessible.Button
    Accessible.name: text
    Accessible.onPressAction: if (enabled && enabledBtn) clicked()
    Keys.onReturnPressed: if (enabledBtn) clicked()
    Keys.onSpacePressed: if (enabledBtn) clicked()

    readonly property color fillC: variant === "pri" ? Tokens.accent
                                 : variant === "amber" ? Tokens.amber
                                 : variant === "danger" ? Tokens.redDim
                                 : variant === "ghost" ? (ma.containsMouse ? Tokens.s3 : "transparent")
                                 : (ma.containsMouse ? Tokens.s4 : Tokens.s3)
    readonly property color inkC: variant === "pri" ? Theme.inkOnAccent
                                : variant === "amber" ? Theme.inkFor(Tokens.amber)
                                : variant === "danger" ? "#ffb3b5"
                                : variant === "ghost" ? (ma.containsMouse ? Tokens.fg : Tokens.mut)
                                : Tokens.fg

    implicitWidth: row.implicitWidth + (small ? 18 : 24)
    implicitHeight: small ? 24 : 32
    radius: height / 2
    color: fillC
    border.width: 1
    border.color: activeFocus ? Tokens.blue : variant === "pri" ? (Theme.lowContrastAccent ? Tokens.mut : Tokens.accent) : variant === "amber" ? Tokens.amber
                : variant === "danger" ? Qt.rgba(1, 0.353, 0.373, 0.35)
                : variant === "ghost" ? "transparent" : Tokens.line2
    opacity: enabled && enabledBtn ? 1 : 0.4
    scale: ma.pressed ? Motion.pressScale : 1
    Behavior on scale { NumberAnimation { duration: Motion.fast; easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring } }
    Behavior on color { ColorAnimation { duration: Theme.animatedDuration(200) } }

    // the prototype's hover halo on pri / amber
    Rectangle {
        anchors.fill: parent
        anchors.margins: -4
        radius: height / 2
        color: "transparent"
        border.width: 4
        border.color: b.variant === "amber" ? Qt.rgba(0.96, 0.65, 0.14, 0.16) : Qt.rgba(1, 1, 1, 0.08)
        visible: b.variant === "pri" || b.variant === "amber"
        opacity: ma.containsMouse ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(200) } }
    }

    RowLayout {
        id: row
        anchors.centerIn: parent
        spacing: 6
        Icon { visible: b.icon.length > 0; name: b.icon; size: b.small ? 13 : 15; color: b.inkC }
        Text {
            visible: b.text.length > 0
            text: b.text
            color: b.inkC
            font.family: Theme.fontSans
            font.pixelSize: b.small ? 12 : 13
            font.weight: (b.variant === "pri" || b.variant === "amber") ? Font.Medium : Font.Normal
        }
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        enabled: b.enabledBtn
        hoverEnabled: true
        cursorShape: b.enabledBtn ? Qt.PointingHandCursor : Qt.ArrowCursor
        onClicked: if (b.enabledBtn) b.clicked()
    }
}
