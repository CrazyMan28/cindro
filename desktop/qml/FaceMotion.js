.pragma library
.import "FaceSpec.js" as FaceSpec
// FaceMotion.js — the bot-face motion math for the desktop (QML), implementing
// design/face-spec.json "motionModel" exactly so the desktop and Android faces move
// identically. Pure functions only (no QML types): BotFace.qml drives its layers from
// these, and design/test_face_motion_qml.mjs checks them against
// design/face-fixtures.json (tolerance 1e-3). Do not tweak timings, curves or
// amplitudes here — change face-spec.json and regenerate instead.

// ---- cubic-bezier (CSS semantics): solve x(s) = u by bisection, return y(s) -------
// y may overshoot (spring curves). Same 60-step bisection as gen_face_fixtures.py.
function cubicBezier(c, u) {
    if (u <= 0) return 0.0
    if (u >= 1) return 1.0
    var x1 = c[0], y1 = c[1], x2 = c[2], y2 = c[3]
    function bx(s) { var r = 1 - s; return 3 * r * r * s * x1 + 3 * r * s * s * x2 + s * s * s }
    function by(s) { var r = 1 - s; return 3 * r * r * s * y1 + 3 * r * s * s * y2 + s * s * s }
    var lo = 0.0, hi = 1.0
    for (var i = 0; i < 60; i++) {
        var mid = (lo + hi) / 2
        if (bx(mid) < u) lo = mid
        else hi = mid
    }
    return by((lo + hi) / 2)
}

var PROPS = ["tx", "ty", "sx", "sy", "rot"]

function identity(defaults) {
    var d = defaults || { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 }
    return { tx: d.tx, ty: d.ty, sx: d.sx, sy: d.sy, rot: d.rot }
}

// ---- motionModel.segment: sample frames at progress p (one play) -----------------
// Frames sorted by t; find a.t <= p <= b.t; u = (p-a.t)/(b.t-a.t); e = bezier(curve)(u);
// value = a + (b-a)*e. A property missing from a frame takes its default (identity),
// never the neighbour value. Past the last frame: the last frame's values.
function sample(curve, frames, p, defaults) {
    var d = defaults || { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 }
    if (!frames || frames.length === 0)
        return identity(d)
    var fr = frames.slice().sort(function(a, b) { return a.t - b.t })
    p = Math.min(Math.max(p, 0.0), 1.0)
    function v(f, k) { return f[k] !== undefined ? f[k] : d[k] }
    for (var i = 0; i + 1 < fr.length; i++) {
        var a = fr[i], b = fr[i + 1]
        if (a.t <= p && p <= b.t) {
            var u = (b.t === a.t) ? 0.0 : (p - a.t) / (b.t - a.t)
            var e = cubicBezier(curve, u)
            var out = {}
            for (var j = 0; j < PROPS.length; j++) {
                var k = PROPS[j]
                out[k] = v(a, k) + (v(b, k) - v(a, k)) * e
            }
            return out
        }
    }
    var last = fr[fr.length - 1]
    var res = {}
    for (var m = 0; m < PROPS.length; m++)
        res[PROPS[m]] = v(last, PROPS[m])
    return res
}

// ---- loops & tricks as playable animations --------------------------------------------
// Returns { ms, totalMs, repeat, curve, frames, pivot, layer, once } or null.
// motionModel.tempo: loops with tempo:true are multiplied by the personality tempo.
function loopAnim(spec, state, tempo) {
    var l = spec.stateLoops[state]
    if (!l || !l.frames || l.frames.length === 0 || !(l.ms > 0))
        return null
    var ms = l.ms * (l.tempo ? tempo : 1)
    return { ms: ms, totalMs: ms, repeat: 1, curve: l.curve, frames: l.frames,
             pivot: spec.layers.pivot, layer: "state", once: l.once === true }
}
// motionModel.same: a trick with "same" uses that trick's frames with its own
// ms / curve / repeat. motionModel.repeat: N plays within N*ms.
function trickAnim(spec, name) {
    var t = spec.tricks[name]
    if (!t)
        return null
    var base = t.same !== undefined ? spec.tricks[t.same] : t
    var repeat = t.repeat || 1
    return { ms: t.ms, totalMs: t.ms * repeat, repeat: repeat,
             curve: t.curve || base.curve, frames: base.frames,
             pivot: t.pivot || base.pivot || spec.layers.pivot,
             layer: t.layer || base.layer || "react", once: true }
}
// Transform of `anim` at overall progress q in [0,1] (q spans totalMs = repeat*ms).
function at(spec, anim, q) {
    var d = spec.motionModel.defaults
    if (!anim)
        return identity(d)
    var p = q
    if (anim.repeat > 1) {
        var x = Math.min(Math.max(q, 0), 1) * anim.repeat
        p = (x >= anim.repeat) ? 1 : x - Math.floor(x)
    }
    return sample(anim.curve, anim.frames, p, d)
}

// ---- motionModel.compose: affine matrix of one layer ----------------------------------
// translate(pivot) * translate(tx,ty) * rotate(rot deg) * scale(sx,sy) * translate(-pivot)
// Returned as [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y + f). BotFace.qml
// realises the same order with QML transforms [Scale(pivot), Rotation(pivot), Translate].
function compose(t, pivot) {
    var r = t.rot * Math.PI / 180
    var cs = Math.cos(r), sn = Math.sin(r)
    var a = cs * t.sx, b = sn * t.sx, c = -sn * t.sy, dd = cs * t.sy
    var px = pivot[0], py = pivot[1]
    return [a, b, c, dd,
            px + t.tx - (a * px + c * py),
            py + t.ty - (b * px + dd * py)]
}

// ---- timers (motionModel.tempo: all timers are multiplied by the tempo) ---------------
function scaledMs(ms, tempo) { return ms * tempo }
function randomMs(range, tempo, rnd) {
    var r = rnd !== undefined ? rnd : Math.random()
    return Math.round((range[0] + r * (range[1] - range[0])) * tempo)
}

// ---- expression rules ("state in [a, b] or trick==zoom") -----------------------------
function ruleMatch(rule, vars) {
    var parts = rule.split(" or ")
    for (var i = 0; i < parts.length; i++) {
        var p = parts[i].trim()
        var m = p.match(/^(\w+)\s*==\s*(\w+)$/)
        if (m && vars[m[1]] === m[2])
            return true
        m = p.match(/^(\w+)\s+in\s+\[([^\]]*)\]$/)
        if (m) {
            var opts = m[2].split(",").map(function(s) { return s.trim() })
            if (opts.indexOf(vars[m[1]]) >= 0)
                return true
        }
    }
    return false
}
function pickExpression(spec, state, trick) {
    var rules = spec.expressions.pick
    var vars = { state: state, trick: trick }
    for (var i = 0; i < rules.length; i++) {
        if (rules[i]["else"] !== undefined)
            return rules[i]["else"]
        if (ruleMatch(rules[i]["if"], vars))
            return rules[i].expr
    }
    return "normal"
}

// ---- decor & micro-motion ------------------------------------------------------------
// Values the spec does not (yet) carry, taken verbatim from the prototype CSS
// (docs/redesign/prototype/styles.css .bf.gb rules). Kept in ONE place so the
// Android port can mirror them; candidates to lift into face-spec.json.
// Fine details (blink, eye geometry, strokes, decor motion) come from face-spec.json
// "details" so Android draws the same numbers.
var PROTO = FaceSpec.spec.details

// Phase in [0,1) of staggered decor element i (CSS animation-delay = i*staggerMs).
function phase(q, i, staggerMs, cycleMs) {
    if (!(cycleMs > 0)) return 0
    var p = q - i * (staggerMs || 0) / cycleMs
    return p - Math.floor(p)
}
// thinking dot opacity (tdot: .15 → 1 @50% → .15, CSS default "ease" per half)
function dotOpacity(p) {
    var lo = PROTO.dotOpacity[0], hi = PROTO.dotOpacity[1]
    var ease = PROTO.dotCurve
    return p < 0.5 ? lo + (hi - lo) * cubicBezier(ease, p / 0.5)
                   : hi + (lo - hi) * cubicBezier(ease, (p - 0.5) / 0.5)
}
// listening wave: opacity 0 → .9 @40% → 0, x -3 → 4 (ease-out over the whole cycle)
function wave(p) {
    var w = PROTO.wave
    var easeOut = w.curve
    var op = p < w.peakAt ? w.peak * cubicBezier(easeOut, p / w.peakAt)
                          : w.peak * (1 - cubicBezier(easeOut, (p - w.peakAt) / (1 - w.peakAt)))
    return { opacity: op, dx: w.dx[0] + (w.dx[1] - w.dx[0]) * cubicBezier(easeOut, p) }
}
// sleeping z: opacity 0 → .9 @30% → 0, drift (0,0) → (8,-18) (ease-in)
function zz(p) {
    var z = PROTO.zz
    var easeIn = z.curve
    var e = cubicBezier(easeIn, p)
    var op = p < z.peakAt ? z.peak * cubicBezier(easeIn, p / z.peakAt)
                          : z.peak * (1 - cubicBezier(easeIn, (p - z.peakAt) / (1 - z.peakAt)))
    return { opacity: op, dx: z.drift[0] * e, dy: z.drift[1] * e }
}

// Offline filter: grayscale(1) brightness(b) on an {r,g,b} in 0..1.
function offlineRgb(c, brightness) {
    var l = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * brightness
    return { r: l, g: l, b: l }
}
