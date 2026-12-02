pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Shapes
import CindroSidebar
import "FaceSpec.js" as FaceSpec
import "FaceMotion.js" as FM

// BotFace — the living bot face (CINDRO_PLAN 034/035, epic E01).
//
// A solid body (any `bodies` entry of design/face-spec.json), two ink eyes and a
// motion system driven ENTIRELY by FaceSpec.js (generated from face-spec.json):
// the personality sets the tempo + signature tricks, the state picks a loop,
// expression and decor. The user never picks animations.
//
//   BotFace { bodyName: "blob"; color: "#f4f4f5"; personality: "calm"; state: "thinking"; size: 56 }
//
// A face never invents a state: `state` is an INPUT computed by the caller from
// real agent signals (see face-spec.json `truthfulStates`). Unknown states fall
// back to "idle" (never to something busier).
//
// Layering (spec `layers`): react (tricks/taps) > state (loop) > squash
// (hover/press) > body. All transforms pivot at layers.pivot unless a trick sets
// its own. Geometry is authored in the spec's 112-unit viewBox and scaled to `size`.
//
// Reduced motion (`reducedMotion`, defaults to Theme.reducedMotion): no loops, no
// tricks, no blinks/glances, no squash — a still face that still shows the state's
// expression and decor.
//
// Reference implementation: docs/redesign/prototype/ui-core.js (Face) + styles.css (.bf.gb).
Item {
    id: face

    // ---- inputs ---------------------------------------------------------------
    property string bodyName: "blob"
    property color color: "#f4f4f5"
    property string personality: "calm"
    // Shadows Item.state on purpose (this type has no QML States): it is the
    // truthful agent state, one of FaceSpec.spec.states.
    property string state: "idle"
    property real size: 40
    property bool track: false        // eyes follow the pointer across the window
    property bool still: false        // no glances / tricks / taps / hover squash
    property bool reducedMotion: Theme.reducedMotion

    implicitWidth: size
    implicitHeight: size
    width: size
    height: size

    // ---- spec lookups -----------------------------------------------------------
    readonly property var spec: FaceSpec.spec
    readonly property var vbox: spec.viewBox
    readonly property string bodyKey: {
        var b = spec.bodyAliases[bodyName] || bodyName
        return spec.bodies[b] !== undefined ? b : "blob"
    }
    readonly property var bodyDef: spec.bodies[bodyKey]
    readonly property var vibe: {
        const value = personality.trim().toLowerCase()
        return spec.personalities[value]
            || Object.values(spec.personalities).find(entry => entry.label.toLowerCase() === value)
            || spec.personalities.calm
    }
    readonly property real tempo: vibe.tempo
    readonly property string st: spec.states.indexOf(state) >= 0 ? state : "idle"
    readonly property string stateLabel: spec.stateLabels[st] || st
    readonly property var timers: spec.timers
    readonly property var ex: spec.expressions
    readonly property var decor: spec.stateDecor[st] || ({})
    readonly property var pivot: spec.layers.pivot

    // Motion gates (prototype: reduced → nothing moves; live → glances/tricks/taps).
    readonly property bool animating: !reducedMotion && visible
    readonly property bool live: animating && !still && size >= timers.minLiveSizePx
    readonly property bool offline: st === "offline"

    // ---- runtime face state ------------------------------------------------------
    property string trick: ""
    property bool blinking: false
    property real glanceX: 0
    property real glanceY: 0
    property real pointerX: 0      // -1..1 across the window
    property real pointerY: 0

    // Expression picked from spec.expressions.pick (first match wins).
    readonly property string expr: pickExpr(st, trick)

    Accessible.role: Accessible.Graphic
    Accessible.name: stateLabel

    // ---- colours --------------------------------------------------------------------
    // Offline = grayscale(1) brightness(od.brightness) and the whole face at od.opacity.
    function fx(c) {
        if (!offline)
            return c
        var g = FM.offlineRgb(c, spec.stateDecor.offline.brightness)
        return Qt.rgba(g.r, g.g, g.b, c.a)
    }
    readonly property color bodyColor: fx(color)
    readonly property color ink: fx(Tokens.faceInk)
    readonly property color white: fx(Qt.rgba(1, 1, 1, 1))
    opacity: offline ? spec.stateDecor.offline.opacity : 1.0
    // Composite once when translucent, so overlapping fill/stroke don't double up.
    layer.enabled: offline
    layer.smooth: true

    // Expression rules from the spec (FaceMotion.ruleMatch / pickExpression).
    function pickExpr(s, t) { return FM.pickExpression(spec, s, t) }
    readonly property bool showBlush: FM.ruleMatch(ex.blush.when, { expr: expr, trick: trick })
    readonly property var proto: FM.PROTO

    // ---- geometry helpers -------------------------------------------------------------
    // An ellipse (optionally rotated about its centre) as an SVG path, so every
    // part of the face renders through the same anti-aliased Shape pipeline.
    function ell(cx, cy, rx, ry, rot) {
        var a = (rot || 0) * Math.PI / 180
        var dx = rx * Math.cos(a), dy = rx * Math.sin(a)
        var r = (rot || 0)
        return "M " + (cx + dx) + " " + (cy + dy)
             + " A " + rx + " " + ry + " " + r + " 1 0 " + (cx - dx) + " " + (cy - dy)
             + " A " + rx + " " + ry + " " + r + " 1 0 " + (cx + dx) + " " + (cy + dy) + " Z"
    }
    // Bounding-box centre of an absolute SVG path (M/L/Q/A/Z — all the spec uses).
    function pathCenter(d) {
        var toks = d.match(/[MLQAZ]|-?\d*\.?\d+/g) || []
        var xs = [], ys = [], cmd = "", i = 0
        while (i < toks.length) {
            var t = toks[i]
            if (/[MLQAZ]/.test(t)) { cmd = t; i++; continue }
            if (cmd === "A") {          // rx ry rot large sweep x y
                xs.push(+toks[i + 5]); ys.push(+toks[i + 6]); i += 7
            } else {
                xs.push(+toks[i]); ys.push(+toks[i + 1]); i += 2
            }
        }
        if (xs.length === 0)
            return [50, 50]
        return [(Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2,
                (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2]
    }

    // ---- motion: ALL sampling goes through FaceMotion.js (face-spec.json motionModel,
    // checked against design/face-fixtures.json by design/test_face_motion_qml.mjs).
    readonly property var identity: ({ tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 })
    function springEasing(c) { return [c[0], c[1], c[2], c[3], 1, 1] }

    // ---- state loop driver ------------------------------------------------------------------
    readonly property var loopDef: FM.loopAnim(spec, st, tempo)
    property real loopP: 0
    readonly property var loopT: animating && loopDef ? FM.at(spec, loopDef, loopP) : identity
    NumberAnimation {
        id: loopAnim
        target: face; property: "loopP"
        from: 0; to: 1
        duration: face.loopDef ? Math.max(1, Math.round(face.loopDef.totalMs)) : 1
        loops: face.loopDef && face.loopDef.once ? 1 : Animation.Infinite
        running: face.animating && face.loopDef !== null
    }
    onStChanged: {
        loopP = 0
        if (loopAnim.running)
            loopAnim.restart()
        decorAnim.restartIfRunning()
    }

    // ---- trick driver --------------------------------------------------------------------------
    // One 0..1 progress over repeat*ms; FaceMotion.at() maps it onto the plays.
    readonly property var trickDef: trick.length > 0 ? FM.trickAnim(spec, trick) : null
    property real trickP: 1
    readonly property var trickT: trickDef && animating ? FM.at(spec, trickDef, trickP) : identity
    readonly property var reactT: trickDef && trickDef.layer === "react" ? trickT : identity
    readonly property var scanT: trickDef && trickDef.layer === "look" ? trickT : identity
    readonly property var reactPivot: trickDef ? trickDef.pivot : pivot
    NumberAnimation {
        id: trickAnim
        target: face; property: "trickP"
        from: 0; to: 1
        duration: face.trickDef ? Math.max(1, Math.round(face.trickDef.totalMs)) : 1
    }
    Timer {
        id: trickEnd
        onTriggered: face.trick = ""
    }
    function playTrick(name, holdMs) {
        if (!live || !spec.tricks[name])
            return
        trick = name
        trickP = 0
        trickAnim.restart()
        trickEnd.interval = holdMs
        trickEnd.restart()
    }
    // A random reaction on click / tap (spec tapTricks), only while live.
    function poke() {
        var list = spec.tapTricks
        playTrick(list[Math.floor(Math.random() * list.length)], timers.tapTrickDurationMs)
    }
    function resetLive() {
        if (live)
            return
        trick = ""
        trickAnim.stop()
        trickP = 1
        glanceX = 0
        glanceY = 0
    }

    function rnd(range) { return FM.randomMs(range, tempo) }

    // ---- personality tricks at random intervals (scaled by tempo) --------------------------
    Timer {
        id: trickTimer
        running: face.live
        repeat: true
        interval: face.rnd(face.timers.trickMs)
        onTriggered: {
            interval = face.rnd(face.timers.trickMs)
            if (face.timers.trickStates.indexOf(face.st) >= 0 && face.trick.length === 0) {
                var list = face.vibe.tricks
                face.playTrick(list[Math.floor(Math.random() * list.length)], face.timers.trickDurationMs)
            }
        }
    }

    // ---- glances ---------------------------------------------------------------------------------
    Timer {
        running: face.live
        repeat: true
        interval: face.rnd(face.timers.glanceMs)
        onTriggered: {
            interval = face.rnd(face.timers.glanceMs)
            if (face.st !== "thinking") {
                var r = face.timers.glanceRange
                face.glanceX = (Math.random() * 2 - 1) * r[0]
                face.glanceY = (Math.random() * 2 - 1) * r[1]
            }
        }
    }

    // ---- blinks (with the occasional double blink) ---------------------------------------
    Timer {
        running: face.animating
        repeat: true
        interval: face.rnd(face.timers.blinkMs)
        onTriggered: {
            interval = face.rnd(face.timers.blinkMs)
            face.blinking = true
            blinkOpen.restart()
            if (Math.random() < face.timers.doubleBlinkChance)
                doubleBlink.restart()
        }
    }
    Timer { id: blinkOpen; interval: face.timers.blinkCloseMs; onTriggered: face.blinking = false }
    Timer {
        id: doubleBlink
        interval: face.timers.doubleBlinkGapMs
        onTriggered: { if (!face.animating) return; face.blinking = true; blinkOpen.restart() }
    }
    onAnimatingChanged: if (!animating) blinking = false

    // ---- decor driver (orbit / dots / waves / zz share one 0..1 phase) ------------------
    readonly property int decorCycleMs: {
        if (decor.spinMs) return Math.round(decor.spinMs * (decor.tempoScaled ? tempo : 1))
        return decor.cycleMs || 0
    }
    property real decorP: 0
    NumberAnimation {
        id: decorAnim
        target: face; property: "decorP"
        from: 0; to: 1
        duration: Math.max(1, face.decorCycleMs)
        loops: Animation.Infinite
        running: face.animating && face.decorCycleMs > 0
        function restartIfRunning() { face.decorP = 0; if (running) restart() }
    }
    // Phase of element `i` given a stagger in ms (wraps into 0..1).
    // -1 = not animating (reduced motion): decor is then drawn still, fully shown.
    function phase(i, staggerMs) {
        if (!animating || decorCycleMs <= 0)
            return -1
        return FM.phase(decorP, i, staggerMs, decorCycleMs)
    }

    // ---- pointer tracking (prototype: --mx/--my = window-relative -1..1) -------------
    property var _trackHandler: null
    Component {
        id: trackHandlerComp
        HoverHandler {
            onPointChanged: {
                var it = parent
                if (!it || it.width <= 0 || it.height <= 0)
                    return
                face.pointerX = Math.max(-1, Math.min(1, (point.position.x / it.width - 0.5) * 2))
                face.pointerY = Math.max(-1, Math.min(1, (point.position.y / it.height - 0.5) * 2))
            }
        }
    }
    function syncTracking() {
        var want = track && Theme.trackPointer && live && Window.window && Window.window.contentItem
        if (want && !_trackHandler) {
            _trackHandler = trackHandlerComp.createObject(Window.window.contentItem)
        } else if (!want && _trackHandler) {
            _trackHandler.destroy()
            _trackHandler = null
            pointerX = 0
            pointerY = 0
        }
    }
    onTrackChanged: syncTracking()
    onLiveChanged: { resetLive(); syncTracking() }
    Window.onWindowChanged: { if (_trackHandler) { _trackHandler.destroy(); _trackHandler = null } syncTracking() }
    Component.onCompleted: syncTracking()
    Component.onDestruction: if (_trackHandler) _trackHandler.destroy()

    // Look offset: glance (or the fixed thinking look) plus pointer tracking.
    readonly property real lookX: (st === "thinking" ? ex.thinkingLook[0] : glanceX)
                                  + (track && live ? pointerX * spec.interaction.pointerTrack.x : 0)
    readonly property real lookY: (st === "thinking" ? ex.thinkingLook[1] : glanceY)
                                  + (track && live ? pointerY * spec.interaction.pointerTrack.y : 0)

    // ---- interaction: hover squash, press squash, tap reaction ---------------------------
    HoverHandler { id: hover; enabled: face.live }
    TapHandler {
        id: tap
        enabled: face.live
        gesturePolicy: TapHandler.DragThreshold
        onTapped: face.poke()
    }
    readonly property var squash: {
        var i = spec.interaction
        if (!live) return { sx: 1, sy: 1, ms: 0, curve: proto.hoverCurve }
        if (tap.pressed) return { sx: i.press.sx, sy: i.press.sy, ms: i.press.ms, curve: proto.pressCurve }
        if (hover.hovered) return { sx: i.hoverSquash.sx, sy: i.hoverSquash.sy, ms: i.hoverSquash.ms, curve: proto.hoverCurve }
        return { sx: 1, sy: 1, ms: i.hoverSquash.ms, curve: proto.hoverCurve }
    }

    // =========================================================================
    //  Rendering — everything below is in viewBox units (spec.viewBox), scaled.
    // =========================================================================
    component Blob: Shape {
        id: blob
        property string d: ""
        property color fill: "transparent"
        property color stroke: "transparent"
        property real strokeW: 0
        property int cap: ShapePath.RoundCap
        anchors.fill: parent
        preferredRendererType: Shape.CurveRenderer
        ShapePath {
            fillColor: blob.fill
            strokeColor: blob.strokeW > 0 ? blob.stroke : "transparent"
            strokeWidth: blob.strokeW > 0 ? blob.strokeW : -1
            capStyle: blob.cap
            joinStyle: ShapePath.RoundJoin
            PathSvg { path: blob.d }
        }
    }
    // Stroked arc in ink (widths: FaceMotion.PROTO.arcStroke / arcStrokeThin, round caps).
    component Arc: Blob {
        fill: "transparent"
    }
    // Transform layer pivoting at (px, py) with a {tx,ty,rot,sx,sy} value.
    component Layer: Item {
        id: layer
        property var t: ({ tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 })
        property var pv: [0, 0]
        x: 0; y: 0
        width: 100; height: 100
        transform: [
            Scale { origin.x: layer.pv[0]; origin.y: layer.pv[1]; xScale: layer.t.sx; yScale: layer.t.sy },
            Rotation { origin.x: layer.pv[0]; origin.y: layer.pv[1]; angle: layer.t.rot },
            Translate { x: layer.t.tx; y: layer.t.ty }
        ]
    }

    Item {
        id: vb
        width: face.vbox[2]
        height: face.vbox[3]
        transform: Scale { xScale: face.size / face.vbox[2]; yScale: face.size / face.vbox[3] }

        // viewBox origin: children use spec coordinates directly.
        Item {
            id: o
            x: -face.vbox[0]
            y: -face.vbox[1]
            width: 100; height: 100

            // ground shadow (not part of any motion layer)
            Blob {
                readonly property var s: face.spec.decor.shadow
                d: face.ell(s.cx, s.cy, s.rx, s.ry, 0)
                fill: Qt.rgba(0, 0, 0, s.opacity)
            }

            Layer {                                   // react: tricks / taps
                t: face.reactT
                pv: face.reactPivot
                Layer {                               // state loop
                    t: face.loopT
                    pv: face.pivot
                    Layer {                           // hover / press squash
                        id: squashLayer
                        pv: face.pivot
                        property real sqx: face.squash.sx
                        property real sqy: face.squash.sy
                        Behavior on sqx { enabled: face.live; NumberAnimation { duration: face.squash.ms; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.squash.curve) } }
                        Behavior on sqy { enabled: face.live; NumberAnimation { duration: face.squash.ms; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.squash.curve) } }
                        t: ({ tx: 0, ty: 0, rot: 0, sx: sqx, sy: sqy })

                        // ---- body ----
                        Blob {
                            visible: face.bodyDef.path !== undefined
                            d: face.bodyDef.path || ""
                            fill: face.bodyColor
                            stroke: face.bodyColor
                            strokeW: face.bodyDef.strokeRound || 0
                        }
                        Repeater {
                            model: face.bodyDef.circles || []
                            Blob {
                                required property var modelData
                                d: face.ell(modelData[0], modelData[1], modelData[2], modelData[2], 0)
                                fill: face.bodyColor
                            }
                        }
                        // ---- shine ----
                        Blob {
                            readonly property var s: face.spec.decor.shine
                            d: face.ell(s.cx, s.cy, s.rx, s.ry, s.rotate)
                            fill: Qt.rgba(face.white.r, face.white.g, face.white.b, s.opacity)
                        }

                        // ---- look: eyes, brows, mouth, blush (glance / track) ----
                        Item {
                            id: lookBase
                            width: 100; height: 100
                            x: face.lookX
                            y: face.lookY
                            Behavior on x { enabled: face.animating; NumberAnimation { duration: face.spec.interaction.lookTransitionMs; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.lookCurve) } }
                            Behavior on y { enabled: face.animating; NumberAnimation { duration: face.spec.interaction.lookTransitionMs; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.lookCurve) } }

                            Layer {
                                t: face.scanT          // "scan" trick moves the look layer
                                pv: face.pivot

                                // ---- eyes (blink squashes them toward y=48) ----
                                Item {
                                    id: eyes
                                    width: 100; height: 100
                                    // Normal eyes + blink geometry: FaceMotion.PROTO (the spec only
                                    // describes them in expressions.comment).
                                    readonly property var en: face.proto.eyeNormal
                                    readonly property var normalEyes: en.at
                                    transform: Scale {
                                        origin.x: 50; origin.y: eyes.en.cy
                                        yScale: face.blinking && face.expr === "normal" ? face.proto.blinkScaleY : 1
                                        Behavior on yScale { NumberAnimation { duration: face.proto.blinkMs; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.blinkCurve) } }
                                    }

                                    // normal (both) / wink (left only)
                                    Repeater {
                                        model: face.expr === "normal" ? eyes.normalEyes
                                             : face.expr === "wink" ? [eyes.normalEyes[0]] : []
                                        Item {
                                            id: eyeItem
                                            required property var modelData
                                            width: 100; height: 100
                                            Blob { d: face.ell(eyeItem.modelData[0], eyes.en.cy, eyes.en.rx, eyes.en.ry, eyeItem.modelData[1]); fill: face.ink }
                                            Blob { d: face.ell(eyeItem.modelData[0] + eyes.en.glint.dx, eyes.en.glint.cy, eyes.en.glint.r, eyes.en.glint.r, 0); fill: Qt.rgba(face.white.r, face.white.g, face.white.b, eyes.en.glint.opacity) }
                                        }
                                    }
                                    Arc { visible: face.expr === "wink"; d: face.ex.wink.rightArc; stroke: face.ink; strokeW: face.proto.arcStroke }
                                    // happy / sleep arcs
                                    Repeater {
                                        model: face.expr === "happy" ? face.ex.happy.arcs
                                             : face.expr === "sleep" ? face.ex.sleep.arcs : []
                                        Arc { required property var modelData; d: modelData; stroke: face.ink; strokeW: face.proto.arcStroke }
                                    }
                                    // wide
                                    Repeater {
                                        model: face.expr === "wide" ? face.ex.wide.circles : []
                                        Blob { required property var modelData; d: face.ell(modelData[0], modelData[1], modelData[2], modelData[2], 0); fill: face.ink }
                                    }
                                    Repeater {
                                        model: face.expr === "wide" ? face.ex.wide.glints : []
                                        Blob { required property var modelData; d: face.ell(modelData[0], modelData[1], modelData[2], modelData[2], 0); fill: face.white }
                                    }
                                    // love: beating hearts
                                    Repeater {
                                        model: face.expr === "love" ? face.ex.love.hearts : []
                                        Blob {
                                            id: heart
                                            required property var modelData
                                            readonly property var c: face.pathCenter(modelData)
                                            d: modelData
                                            fill: face.fx(Tokens.heart)
                                            property real beat
                                            readonly property real k: face.animating ? beat : 1
                                            transform: Scale { origin.x: heart.c[0]; origin.y: heart.c[1]; xScale: heart.k; yScale: heart.k }
                                            SequentialAnimation on beat {
                                                running: face.animating
                                                loops: Animation.Infinite
                                                NumberAnimation { from: 1.0; to: face.proto.heartBeatScale; duration: face.ex.love.beatMs / 2; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.heartCurve) }
                                                NumberAnimation { from: face.proto.heartBeatScale; to: 1.0; duration: face.ex.love.beatMs / 2; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.heartCurve) }
                                            }
                                        }
                                    }
                                    // dizzy: spinning broken rings (prototype dasharray → one dash per ring)
                                    Repeater {
                                        model: face.expr === "dizzy" ? face.ex.dizzy.rings : []
                                        Item {
                                            id: ring
                                            required property var modelData
                                            width: 100; height: 100
                                            transform: Rotation {
                                                origin.x: ring.modelData[0]; origin.y: ring.modelData[1]
                                                NumberAnimation on angle {
                                                    running: face.animating
                                                    from: 0; to: 360; loops: Animation.Infinite
                                                    duration: face.ex.dizzy.spinMs
                                                }
                                            }
                                            Blob {
                                                readonly property real r: ring.modelData[2]
                                                readonly property real sweep: face.proto.dizzyDash / r   // one dash of the ring, in radians
                                                d: "M " + (ring.modelData[0] + r) + " " + ring.modelData[1]
                                                   + " A " + r + " " + r + " 0 " + (sweep > Math.PI ? 1 : 0) + " 1 "
                                                   + (ring.modelData[0] + r * Math.cos(sweep)) + " " + (ring.modelData[1] + r * Math.sin(sweep))
                                                stroke: face.ink
                                                strokeW: face.proto.dizzyStroke
                                            }
                                        }
                                    }
                                }

                                // ---- brows (blocked) ----
                                Repeater {
                                    model: face.ex.brows[face.st] || []
                                    Arc { required property var modelData; d: modelData; stroke: face.ink; strokeW: face.proto.arcStrokeThin }
                                }
                                // ---- mouth ----
                                Blob {
                                    id: talkMouth
                                    readonly property var m: face.ex.mouth.talking.ellipse
                                    visible: face.st === "talking"
                                    d: face.ell(m[0], m[1], m[2], m[3], 0)
                                    fill: face.ink
                                    property real flap
                                    transform: Scale { origin.x: talkMouth.m[0]; origin.y: talkMouth.m[1]; yScale: face.animating ? talkMouth.flap : 1 }
                                    // prototype gbMouth (FaceMotion.PROTO.mouthFlap), alternate
                                    SequentialAnimation on flap {
                                        running: face.animating && talkMouth.visible
                                        loops: Animation.Infinite
                                        NumberAnimation { from: face.proto.mouthFlap[0]; to: face.proto.mouthFlap[1]; duration: face.ex.mouth.talking.flapMs; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.mouthCurve) }
                                        NumberAnimation { from: face.proto.mouthFlap[1]; to: face.proto.mouthFlap[0]; duration: face.ex.mouth.talking.flapMs; easing.type: Easing.BezierSpline; easing.bezierCurve: face.springEasing(face.proto.mouthCurve) }
                                    }
                                }
                                Arc {
                                    visible: face.st !== "talking" && (face.expr === "happy" || face.expr === "love")
                                    d: face.ex.mouth.smile
                                    stroke: face.ink
                                    strokeW: face.proto.arcStrokeThin
                                }
                                Blob {
                                    readonly property var m: face.ex.mouth.wide.ellipse
                                    visible: face.st !== "talking" && face.expr === "wide"
                                    d: face.ell(m[0], m[1], m[2], m[3], 0)
                                    fill: face.ink
                                }
                                // ---- blush ----
                                Repeater {
                                    model: face.showBlush ? face.ex.blush.ellipses : []
                                    Blob {
                                        required property var modelData
                                        d: face.ell(modelData[0], modelData[1], modelData[2], modelData[3], 0)
                                        fill: Qt.rgba(face.fx(Tokens.blush).r, face.fx(Tokens.blush).g, face.fx(Tokens.blush).b, face.ex.blush.opacity)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // =================== state decor (outside the motion layers) ===================
            // Amplitudes/opacities live in FaceMotion.js (dotOpacity / wave / zz / PROTO).
            // working: two satellites orbiting the body centre
            Item {
                id: orbit
                visible: face.st === "working" || face.st === "using_tool"
                width: 100; height: 100
                transform: Rotation { origin.x: 50; origin.y: 50; angle: face.animating ? face.decorP * 360 : 0 }
                Repeater {
                    model: orbit.visible ? face.decor.orbit : []
                    Blob {
                        required property var modelData
                        d: face.ell(modelData[0], modelData[1], modelData[2], modelData[2], 0)
                        fill: Qt.rgba(face.bodyColor.r, face.bodyColor.g, face.bodyColor.b, face.proto.orbitOpacity)
                    }
                }
            }
            // thinking: three dots pulsing in turn
            Repeater {
                model: face.st === "thinking" ? face.decor.dots : []
                Blob {
                    required property var modelData
                    required property int index
                    readonly property real p: face.phase(index, face.decor.staggerMs)
                    d: face.ell(modelData[0], modelData[1], modelData[2], modelData[2], 0)
                    fill: face.bodyColor
                    opacity: p < 0 ? 1 : FM.dotOpacity(p)
                }
            }
            // listening: two sound waves
            Repeater {
                model: face.st === "listening" ? face.decor.waves : []
                Item {
                    id: wave
                    required property var modelData
                    required property int index
                    readonly property real p: face.phase(index, face.decor.staggerMs)
                    readonly property var w: p < 0 ? ({ opacity: face.proto.wave.peak, dx: 0 }) : FM.wave(p)
                    width: 100; height: 100
                    x: w.dx
                    opacity: w.opacity
                    Blob { d: wave.modelData; stroke: face.bodyColor; strokeW: face.proto.wave.stroke }
                }
            }
            // sleeping: drifting z's
            Repeater {
                model: face.st === "sleeping" ? face.decor.zz : []
                Text {
                    required property var modelData
                    required property int index
                    readonly property real p: face.phase(index, face.proto.zzStaggerMs)
                    readonly property var zv: p < 0 ? ({ opacity: face.proto.zz.peak, dx: 0, dy: 0 }) : FM.zz(p)
                    text: "z"
                    color: face.bodyColor
                    font.family: Tokens.fontSans
                    font.pixelSize: face.proto.zz.size
                    font.weight: Font.Bold
                    x: modelData[0] + zv.dx
                    y: modelData[1] - baselineOffset + zv.dy
                    opacity: zv.opacity
                }
            }
            // blocked / alert: status badge (amber = needs you, red = urgent)
            Blob {
                readonly property var b: face.decor.badge || [0, 0, 0]
                visible: face.decor.badge !== undefined
                d: face.ell(b[0], b[1], b[2], b[2], 0)
                fill: face.decor.color ? Tokens[face.decor.color] : Tokens.amber
                stroke: Tokens.bg
                strokeW: face.proto.badgeStroke
            }
        }
    }
}
