pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import QtQuick.Shapes
import CindroSidebar

Basic.BusyIndicator {
    id: indicator
    padding: 2
    Accessible.name: qsTr("Loading")

    contentItem: Item {
        implicitWidth: 26
        implicitHeight: 26
        opacity: indicator.running ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(115) } }

        Item {
            id: ring
            anchors.centerIn: parent
            width: Math.min(parent.width, parent.height, 30)
            height: width

            Rectangle {
                anchors.fill: parent
                anchors.margins: 1
                radius: width / 2
                color: "transparent"
                border.width: 2
                border.color: Theme.hairline
            }
            Shape {
                anchors.fill: parent
                ShapePath {
                    strokeColor: Theme.lowContrastAccent ? Theme.text : Theme.accent
                    strokeWidth: 2
                    fillColor: "transparent"
                    capStyle: ShapePath.RoundCap
                    PathAngleArc {
                        centerX: ring.width / 2
                        centerY: ring.height / 2
                        radiusX: Math.max(0, ring.width / 2 - 2)
                        radiusY: radiusX
                        startAngle: -98
                        sweepAngle: 114
                    }
                }
            }
            RotationAnimator on rotation {
                from: 0
                to: 360
                duration: 1050
                loops: Animation.Infinite
                running: indicator.running && indicator.visible && Qt.application.active
                         && !Theme.reducedMotion && Theme.motionIntensity > 0
            }
        }
    }
}
