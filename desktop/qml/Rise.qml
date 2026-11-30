import QtQuick

// M4: the prototype `.stagger > *` entrance — each section rises 12px and
// fades in (.55s cubic-bezier(.2,.8,.2,1)), staggered by `order` (.04s steps).
Item {
    id: rise
    default property alias content: holder.data
    property int order: 0
    implicitWidth: holder.childrenRect.width
    implicitHeight: holder.childrenRect.height
    Item {
        id: holder
        width: rise.width
        height: rise.height
        opacity: Theme.reducedMotion ? 1 : 0
        transform: Translate { id: tr; y: Theme.reducedMotion ? 0 : 12 }
    }
    SequentialAnimation {
        running: !Theme.reducedMotion
        PauseAnimation { duration: 20 + Math.min(rise.order, 8) * 40 }
        ParallelAnimation {
            NumberAnimation { target: holder; property: "opacity"; to: 1; duration: 550; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }
            NumberAnimation { target: tr; property: "y"; to: 0; duration: 550; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }
        }
    }
}
