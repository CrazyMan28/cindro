import QtQuick
import QtQuick.Shapes
import "Icons.js" as Icons

// M4: a prototype line icon (24x24 viewBox, stroke 1.7, round caps/joins),
// rendered from the same SVG path the prototype uses (Icons.js).
Item {
    id: ic
    property string name: "dot3"
    property int size: 18
    property real strokeWidth: 1.7
    property color color: Theme.text
    implicitWidth: size
    implicitHeight: size
    Shape {
        anchors.fill: parent
        preferredRendererType: Shape.CurveRenderer
        transform: Scale { xScale: ic.size / 24; yScale: ic.size / 24 }
        ShapePath {
            strokeColor: ic.color
            strokeWidth: ic.strokeWidth
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: Icons.path(ic.name) }
        }
    }
}
