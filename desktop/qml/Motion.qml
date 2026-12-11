pragma Singleton
import QtQuick
import CindroSidebar

// Every animation in the app takes its timing from here, so all animations
// share one feel and one reduced-motion switch. The values come from the
// generated Tokens (design/tokens.json → motion).
//
//   NumberAnimation {
//       duration: Motion.message
//       easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring
//   }
//
// Durations are already scaled by Settings › Animation intensity, and they
// become 0 when reduced motion is on. Use `Motion.reduced` to skip loops
// (shimmer, glow, caret blink) completely.
QtObject {
    readonly property bool reduced: Theme.reducedMotion

    function d(base) { return Theme.animatedDuration(base) }

    // Bezier curves in the form Easing.BezierSpline wants: [x1, y1, x2, y2, 1, 1].
    readonly property var ease: Tokens.curveEase.concat([1, 1])
    readonly property var spring: Tokens.curveSpring.concat([1, 1])
    readonly property var soft: Tokens.curveSoft.concat([1, 1])

    readonly property int fast: d(Tokens.motionFast)
    readonly property int base: d(Tokens.motionBase)
    readonly property int slow: d(Tokens.motionSlow)
    readonly property int page: d(Tokens.motionPage)
    readonly property int push: d(Tokens.motionPush)
    readonly property int message: d(Tokens.motionMessage)
    readonly property int seg: d(Tokens.motionSeg)
    readonly property int segSize: d(Tokens.motionSegSize)
    readonly property int collapse: d(Tokens.motionCollapse)
    readonly property int rise: d(Tokens.motionRise)
    readonly property int toastIn: d(Tokens.motionToastIn)
    readonly property int crossfade: d(Tokens.motionCrossfade)
    // Loops: not scaled, and they stop entirely when reduced is set.
    readonly property int shimmer: Tokens.motionShimmer
    readonly property int spinner: Tokens.motionSpinner
    readonly property int glow: Tokens.motionGlow
    readonly property int caretBlink: Tokens.motionCaretBlink
    readonly property int toastHold: Tokens.motionToastHold

    readonly property real pressScale: reduced ? 1 : Tokens.motionPressScale
    readonly property real rowPressScale: reduced ? 1 : Tokens.motionRowPressScale
    readonly property real modalFrom: reduced ? 1 : Tokens.motionModalFrom
    readonly property real toastFrom: reduced ? 1 : Tokens.motionToastFrom
    readonly property real messageFrom: reduced ? 1 : Tokens.motionMessageFrom
    readonly property real pageFrom: reduced ? 1 : Tokens.motionPageFrom
    readonly property int pageRise: reduced ? 0 : Tokens.motionPageRise
    readonly property int pushShift: reduced ? 0 : Tokens.motionPushShift
    readonly property int messageRise: reduced ? 0 : Tokens.motionMessageRise
    readonly property int riseShift: reduced ? 0 : Tokens.motionRiseShift
    readonly property int toastRise: reduced ? 0 : Tokens.motionToastRise
    readonly property int pageBlur: reduced ? 0 : Tokens.motionPageBlur
    readonly property int tileLift: reduced ? 0 : Tokens.motionTileLift

    // List stagger: first item after 20 ms, then 40 ms apart, capped at 340 ms.
    function stagger(index) {
        if (reduced)
            return 0
        return Math.min(Tokens.motionStaggerCap,
                        Tokens.motionStaggerFirst + Tokens.motionStaggerStep * Math.max(0, index))
    }
}
