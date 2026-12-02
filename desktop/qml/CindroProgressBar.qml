pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.ProgressBar {
    id: progress
    readonly property bool moving: indeterminate && visible && Qt.application.active
                                   && !Theme.reducedMotion && Theme.motionIntensity > 0

    contentItem: Item {
        implicitWidth: 116
        implicitHeight: 7
        Rectangle {
            id: track
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width
            height: Math.min(parent.height, 7)
            clip: true
            radius: height / 2
            color: Theme.surfaceStrong

            Rectangle {
                height: track.height
                width: progress.position * track.width
                x: progress.mirrored ? track.width - width : 0
                visible: !progress.indeterminate
                radius: height / 2
                color: Theme.lowContrastAccent ? Theme.text : Theme.accent
                Behavior on width {
                    NumberAnimation { duration: Theme.animatedDuration(180); easing.type: Easing.OutCubic }
                }
            }
            Rectangle {
                id: segment
                property real travel: 0
                height: track.height
                width: track.width * 0.34
                x: !progress.moving ? (track.width - width) / 2
                    : progress.mirrored ? track.width - travel * (track.width + width)
                    : travel * (track.width + width) - width
                visible: progress.indeterminate
                radius: height / 2
                color: Theme.lowContrastAccent ? Theme.text : Theme.accent
                NumberAnimation on travel {
                    from: 0
                    to: 1
                    duration: 1350
                    loops: Animation.Infinite
                    running: progress.moving
                }
            }
        }
    }
    background: Item { implicitWidth: 165; implicitHeight: 7 }
}
