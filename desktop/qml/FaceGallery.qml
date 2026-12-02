pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import CindroSidebar
import "FaceSpec.js" as FaceSpec

// FaceGallery — design QA page for the living bot faces (epic E01): every body ×
// every state, every personality, the bot palette and the size ramp, all driven
// by FaceSpec.js. Not in the NavRail; reach it with `cindro-sidebar --page faces`
// (AppShell.faceGalleryIndex) or load this file directly offscreen.
// Parity with Android's gallery: faces are drawn at exactly 64 px (grid) and
// 128 px (personalities) on Tokens.bg (#000) so screenshots compare side by side.
Rectangle {
    id: gallery
    color: Tokens.bg
    implicitWidth: 1100
    implicitHeight: 1800

    readonly property var spec: FaceSpec.spec
    readonly property var bodies: Object.keys(spec.bodies)
    readonly property var personalities: Object.keys(spec.personalities)
    property bool reduced: Theme.reducedMotion
    property bool tracking: true
    readonly property int cell: 80
    readonly property int gridFace: 64
    readonly property int bigFace: 128

    component Label: Text {
        color: Tokens.mut
        font.family: Tokens.fontSans
        font.pixelSize: 12
    }
    component Heading: Text {
        color: Tokens.fg
        font.family: Tokens.fontSans
        font.pixelSize: 15
        font.weight: Font.DemiBold
    }
    component Toggle: Rectangle {
        id: tg
        property string label: ""
        property bool on: false
        signal toggled()
        implicitWidth: tgText.implicitWidth + 2 * Tokens.spaceS3
        implicitHeight: 28
        radius: height / 2
        color: on ? Tokens.s3 : Tokens.s1
        border.width: 1
        border.color: on ? Tokens.line2 : Tokens.line
        Text {
            id: tgText
            anchors.centerIn: parent
            text: (tg.on ? "● " : "○ ") + tg.label
            color: tg.on ? Tokens.fg : Tokens.mut
            font.family: Tokens.fontSans
            font.pixelSize: 12
        }
        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: tg.toggled() }
    }

    Flickable {
        id: flick
        anchors.fill: parent
        contentWidth: Math.max(width, col.implicitWidth + 2 * Tokens.spaceS5)
        contentHeight: col.implicitHeight + 2 * Tokens.spaceS5
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: CindroScrollBar {}
        ScrollBar.horizontal: CindroScrollBar {}

        Column {
            id: col
            x: Tokens.spaceS5
            y: Tokens.spaceS5
            spacing: Tokens.spaceS5

            // ---- header ------------------------------------------------------
            Column {
                spacing: Tokens.spaceS1
                Text {
                    text: "Bot faces"
                    color: Tokens.fg
                    font.family: Tokens.fontSans
                    font.pixelSize: 22
                    font.weight: Font.DemiBold
                }
                Label {
                    text: "Body × state, personality, palette and sizes — all from design/face-spec.json. Tap a face to poke it."
                }
                Row {
                    spacing: Tokens.spaceS2
                    topPadding: Tokens.spaceS2
                    Toggle { label: "Reduced motion"; on: gallery.reduced; onToggled: gallery.reduced = !gallery.reduced }
                    Toggle { label: "Follow pointer"; on: gallery.tracking; onToggled: gallery.tracking = !gallery.tracking }
                }
            }

            // ---- bodies × states ------------------------------------------------
            Heading { text: "Bodies × states" }
            Column {
                spacing: Tokens.spaceS2
                Row {
                    Item { width: 80; height: 1 }
                    // (state column headers)
                    Repeater {
                        model: gallery.spec.states
                        Label {
                            required property string modelData
                            width: gallery.cell
                            horizontalAlignment: Text.AlignHCenter
                            text: gallery.spec.stateLabels[modelData]
                            font.pixelSize: 11
                        }
                    }
                }
                Repeater {
                    model: gallery.bodies
                    Row {
                        id: bodyRow
                        required property string modelData
                        required property int index
                        Label {
                            width: 80
                            height: gallery.cell
                            verticalAlignment: Text.AlignVCenter
                            text: bodyRow.modelData
                            color: Tokens.fg
                        }
                        Repeater {
                            model: gallery.spec.states
                            Item {
                                id: cellItem
                                required property string modelData
                                width: gallery.cell
                                height: gallery.cell
                                BotFace {
                                    anchors.centerIn: parent
                                    size: gallery.gridFace
                                    bodyName: bodyRow.modelData
                                    color: Tokens.botPalette[bodyRow.index % Tokens.botPalette.length]
                                    personality: gallery.personalities[bodyRow.index % gallery.personalities.length]
                                    state: cellItem.modelData
                                    reducedMotion: gallery.reduced
                                }
                            }
                        }
                    }
                }
            }

            // ---- personalities ----------------------------------------------------------
            Heading { text: "Personalities" }
            Label { text: "Tempo scales every timer; each personality has its own signature tricks." }
            Row {
                spacing: Tokens.spaceS4
                Repeater {
                    model: gallery.personalities
                    Column {
                        id: pCol
                        required property string modelData
                        required property int index
                        readonly property var p: gallery.spec.personalities[modelData]
                        width: 140
                        spacing: Tokens.spaceS1
                        BotFace {
                            anchors.horizontalCenter: parent.horizontalCenter
                            size: gallery.bigFace
                            bodyName: "blob"
                            color: Tokens.botPalette[pCol.index % Tokens.botPalette.length]
                            personality: pCol.modelData
                            state: "idle"
                            track: gallery.tracking
                            reducedMotion: gallery.reduced
                        }
                        Text {
                            width: parent.width
                            horizontalAlignment: Text.AlignHCenter
                            text: pCol.p.label
                            color: Tokens.fg
                            font.family: Tokens.fontSans
                            font.pixelSize: 12
                        }
                        Label {
                            width: parent.width
                            horizontalAlignment: Text.AlignHCenter
                            wrapMode: Text.WordWrap
                            font.pixelSize: 11
                            text: pCol.modelData + " · tempo " + pCol.p.tempo + "\n" + pCol.p.tricks.join(", ")
                        }
                    }
                }
            }

            // ---- palette -----------------------------------------------------------------
            Heading { text: "Bot palette" }
            Row {
                spacing: Tokens.spaceS3
                Repeater {
                    model: Tokens.botPalette
                    Column {
                        id: palCol
                        required property var modelData
                        required property int index
                        spacing: Tokens.spaceS1
                        BotFace {
                            size: gallery.gridFace
                            bodyName: gallery.bodies[palCol.index % gallery.bodies.length]
                            color: palCol.modelData
                            personality: "curious"
                            state: "idle"
                            reducedMotion: gallery.reduced
                        }
                        Label {
                            width: gallery.gridFace
                            horizontalAlignment: Text.AlignHCenter
                            font.family: Tokens.fontMono
                            font.pixelSize: 10
                            text: ("" + palCol.modelData).toLowerCase()
                        }
                    }
                }
            }

            // ---- sizes --------------------------------------------------------------------
            Heading { text: "Sizes" }
            Label { text: "Below " + gallery.spec.timers.minLiveSizePx + " px a face keeps its state loop but skips glances, tricks and taps." }
            Row {
                spacing: Tokens.spaceS5
                Repeater {
                    model: [14, 16, 22, 30, 46, 64, 96, 128]
                    Column {
                        id: sizeCol
                        required property int modelData
                        spacing: Tokens.spaceS1
                        BotFace {
                            size: sizeCol.modelData
                            state: sizeCol.modelData < 22 ? "working" : "idle"
                            track: gallery.tracking
                            reducedMotion: gallery.reduced
                        }
                        Label { text: sizeCol.modelData + " px"; font.pixelSize: 11 }
                    }
                }
            }
        }
    }
}
