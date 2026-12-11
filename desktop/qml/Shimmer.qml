import QtQuick
import CindroSidebar

// M4 running shimmer: an s2→s3→s2 band sweeping across the parent every 1.6s.
// Place it inside a clipped item (pills, skeleton rows, the status line).
// Static under reduced motion.
Item {
    id: sh
    property bool running: true
    property color base: Tokens.s2
    property color hi: Tokens.s3
    anchors.fill: parent
    clip: true
    Rectangle {
        id: band
        width: Math.max(40, sh.width * 0.6)
        height: sh.height
        visible: sh.running && !Motion.reduced
        gradient: Gradient {
            orientation: Gradient.Horizontal
            GradientStop { position: 0; color: Qt.rgba(sh.hi.r, sh.hi.g, sh.hi.b, 0) }
            GradientStop { position: 0.5; color: Qt.rgba(sh.hi.r, sh.hi.g, sh.hi.b, 0.55) }
            GradientStop { position: 1; color: Qt.rgba(sh.hi.r, sh.hi.g, sh.hi.b, 0) }
        }
        NumberAnimation on x {
            running: band.visible && sh.visible
            from: -band.width; to: sh.width
            duration: Motion.shimmer
            loops: Animation.Infinite
        }
    }
}
