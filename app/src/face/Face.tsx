/**
 * A living bot face (PLAN F03). It shows only a state the bot is really in (see faceState.ts),
 * moves by its personality, and never re-renders per frame: the state loop, tricks, blinks,
 * glances and pointer tracking are Web Animations (or a style write in a frame callback) started
 * from effects; a trick's expression swap is a data attribute set directly on the SVG. Reduced
 * motion (OS or Cindro setting), tiny faces and offline faces hold a still pose.
 *
 * Headroom: hop lifts the body about 10% of the face's size above its box and bigjump about 14%
 * (the badge and thinking dots sit in the viewBox padding). The SVG overflows visibly, so give a
 * face that much free space above it (or wrap it in padding) where it must not overlap.
 */
import { useCallback, useEffect, useId, useImperativeHandle, useRef, useSyncExternalStore, type ReactNode, type Ref } from "react";
import * as s from "./face.css";
import { bodyShape, composeTransform, easing, keyframesFor, pickExpression } from "./faceMath";
import { faceLabel } from "./faceState";
import { blinkPlan, glancePlan, nextTrick, personality as personalityOf, tapTrick, TRICK_STATES, type Personality } from "./personality";
import { faceSpec, type Body, type Expression, type StateName, type TrickName } from "./spec";

/** Imperative hooks for later motion units (wake, bounce, hover peek). No-ops on a still face. */
export interface FaceHandle {
  /** Play a trick now, unless one is already playing. Returns whether it played. */
  play: (trick: TrickName) => boolean;
  /** Blink once (only open eyes blink). */
  blink: () => void;
}

export interface FaceProps {
  name: string;
  /** One of the spec's bodies (aliases accepted). */
  body?: string;
  /** The bot's colour. */
  color: string;
  personality?: string;
  state: StateName;
  /** What the bot is doing right now, for the accessible label. */
  activity?: string;
  /** Rendered size in CSS pixels. */
  size?: number;
  /** The bot's id, as `data-bot-id` on the svg (shared-element motion finds faces by it). */
  botId?: string;
  className?: string;
  /** The svg element. */
  ref?: Ref<SVGSVGElement>;
  handle?: Ref<FaceHandle>;
  /** The state's decor (orbit, dots, waves, Zs, badge). Off for the wake's waking face (S01). */
  decor?: boolean;
  /** The ground shadow under the body. Off where the face floats (the wake, S01). */
  shadow?: boolean;
}

const REDUCE = "(prefers-reduced-motion: reduce)";

function reducedNow(): boolean {
  const mq = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(REDUCE) : undefined;
  return Boolean(mq?.matches) || document.documentElement.dataset.motion === "reduced";
}

function subscribeReduced(onChange: () => void): () => void {
  const mq = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(REDUCE) : undefined;
  mq?.addEventListener("change", onChange);
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  return () => {
    mq?.removeEventListener("change", onChange);
    mo.disconnect();
  };
}

const useReduced = () => useSyncExternalStore(subscribeReduced, reducedNow, () => false);

type Anim = Pick<Animation, "cancel" | "finished"> & Partial<Pick<Animation, "commitStyles">>;
const play = (el: Element | null, kf: Keyframe[], opts: KeyframeAnimationOptions): Anim | undefined =>
  el && typeof el.animate === "function" ? el.animate(kf, opts) : undefined;
const ignore = () => undefined;

const T = faceSpec.timers;
const D = faceSpec.details;
const LOOK_MS = faceSpec.interaction.lookTransitionMs;
const LOOK_EASE = easing(D.lookCurve);
const translate = (x: number, y: number) => `translate(${String(x)}px, ${String(y)}px)`;
/** The rest pose as the same function list the loops use, so easing into a loop interpolates cleanly. */
const REST = composeTransform({ ...faceSpec.motionModel.defaults }, faceSpec.layers.pivot);

/** A blink: close over details.blinkMs, hold shut until timers.blinkCloseMs, open over blinkMs. */
const BLINK_MS = T.blinkCloseMs + D.blinkMs;
const BLINK: Keyframe[] = (() => {
  const pivot = [0, D.eyeNormal.cy] as const;
  const open = composeTransform({ tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 }, pivot);
  const shut = composeTransform({ tx: 0, ty: 0, rot: 0, sx: 1, sy: D.blinkScaleY }, pivot);
  const ease = easing(D.blinkCurve);
  return [
    { offset: 0, transform: open, easing: ease },
    { offset: D.blinkMs / BLINK_MS, transform: shut, easing: ease },
    { offset: T.blinkCloseMs / BLINK_MS, transform: shut, easing: ease },
    { offset: 1, transform: open, easing: ease },
  ];
})();
/** Expressions with open eyes: only these blink (arcs, hearts and rings never squash). */
const BLINKS: readonly string[] = ["normal", "wide"] satisfies Expression[];
/** Pointer tracking reaches one face width beyond the face's edge (half a face from its centre, plus one). */
const NEAR = 0.5 + 1;
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

interface Layers {
  svg: SVGSVGElement;
  react: SVGGElement;
  eyes: SVGGElement;
  look: SVGGElement;
}

/** Where the eyes are (look layer offset), kept across lives so a new state continues from it. */
interface Eyes {
  at: [number, number];
}

/** The face's imperative life: tricks, blinks, glances and pointer tracking. Lives in an effect. */
function startLife({ svg, react, eyes, look }: Layers, state: StateName, p: Personality, eyesAt: Eyes) {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const anims = new Set<Anim>();
  let alive = true;
  const base: Expression = pickExpression(state);

  const after = (ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (alive) fn();
    }, ms);
    timers.add(t);
  };
  /** Calls `done` once the animation ends, however it ends; ended animations are never kept. */
  const watch = (a: Anim | undefined, done: (finished: boolean) => void) => {
    if (!a) {
      done(false);
      return;
    }
    anims.add(a);
    a.finished.then(
      () => {
        anims.delete(a);
        if (alive) done(true);
      },
      () => {
        anims.delete(a);
        if (alive) done(false);
      },
    );
  };

  // ---- tricks: one at a time; the idle schedule always carries on ----
  let trick: Anim | undefined;
  let holding = false;
  const busy = () => trick !== undefined || holding;
  const playTrick = (name: TrickName, holdMs: number): boolean => {
    if (busy()) return false;
    const t = faceSpec.tricks[name];
    svg.dataset.expr = pickExpression(state, name);
    holding = true;
    after(holdMs, () => {
      holding = false;
      svg.dataset.expr = base;
    });
    const a = play(t.layer === "look" ? look : react, keyframesFor(name), { duration: t.ms, iterations: t.repeat ?? 1 });
    trick = a;
    watch(a, () => {
      if (trick === a) trick = undefined;
    });
    return true;
  };
  const scheduleTrick = () => {
    const { inMs, trick: name } = nextTrick(p, Math.random);
    after(inMs, () => {
      playTrick(name, T.trickDurationMs);
      scheduleTrick();
    });
  };

  // ---- blinks ----
  const blinkOnce = (then: () => void) => {
    if (!BLINKS.includes(svg.dataset.expr ?? base)) {
      then();
      return;
    }
    watch(play(eyes, BLINK, { duration: BLINK_MS }), then);
  };
  const scheduleBlink = () => {
    const { inMs, double } = blinkPlan(p, Math.random);
    after(inMs, () => {
      blinkOnce(() => {
        if (!double) {
          scheduleBlink();
          return;
        }
        after(T.doubleBlinkGapMs, () => {
          blinkOnce(scheduleBlink);
        });
      });
    });
  };

  // ---- glances: at most one look animation; a finished one is committed to style and dropped ----
  let glance: Anim | undefined;
  let home: [number, number] = [...eyesAt.at];
  const settleGlance = () => {
    const a = glance;
    glance = undefined;
    if (!a) return;
    try {
      a.commitStyles?.();
    } catch {
      // Not rendered (hidden): there is no pose to hold.
    }
    a.cancel();
  };
  const glanceTo = (x: number, y: number) => {
    const [fx, fy] = eyesAt.at;
    settleGlance();
    eyesAt.at = [x, y];
    home = [x, y];
    const a = play(look, [{ transform: translate(fx, fy) }, { transform: translate(x, y) }], {
      duration: LOOK_MS,
      easing: LOOK_EASE,
      fill: "forwards",
    });
    glance = a;
    watch(a, (finished) => {
      if (finished && glance === a) settleGlance();
    });
  };
  let tracking = false;
  const scheduleGlance = () => {
    const { inMs, x, y } = glancePlan(p, Math.random);
    after(inMs, () => {
      if (!tracking) glanceTo(x, y);
      scheduleGlance();
    });
  };

  // ---- pointer tracking (interaction.pointerTrack): the eyes follow a pointer over or near the face ----
  let point: [number, number] | undefined;
  let frame: number | undefined;
  const follow = () => {
    frame = undefined;
    if (!alive || !point) return;
    const r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dx = (point[0] - (r.left + r.width / 2)) / r.width;
    const dy = (point[1] - (r.top + r.height / 2)) / r.height;
    if (Math.abs(dx) <= NEAR && Math.abs(dy) <= NEAR) {
      if (!tracking) {
        tracking = true;
        settleGlance();
      }
      const at: [number, number] = [clamp1(dx) * faceSpec.interaction.pointerTrack.x, clamp1(dy) * faceSpec.interaction.pointerTrack.y];
      eyesAt.at = at;
      look.style.transform = translate(...at);
    } else if (tracking) {
      tracking = false;
      glanceTo(...home);
    }
  };
  const onMove = (e: PointerEvent) => {
    point = [e.clientX, e.clientY];
    frame ??= requestAnimationFrame(follow);
  };
  window.addEventListener("pointermove", onMove, { passive: true });

  if (TRICK_STATES.includes(state)) scheduleTrick();
  scheduleBlink();
  // Sleeping eyes are shut; thinking holds its thinkingLook.
  if (state !== "sleeping" && state !== "thinking") scheduleGlance();

  return {
    tap: () => playTrick(tapTrick(Math.random), T.tapTrickDurationMs),
    play: (name: TrickName) => playTrick(name, T.tapTrickDurationMs),
    blink: () => {
      blinkOnce(ignore);
    },
    stop: () => {
      settleGlance();
      alive = false;
      timers.forEach(clearTimeout);
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      anims.forEach((a) => {
        a.cancel();
      });
      anims.clear();
      svg.dataset.expr = base;
    },
  };
}

/** A body's geometry (for the body, its outline and its clip). */
function shapeOf(shape: Body, attrs: (i: number) => Record<string, unknown> = () => ({}), grow = 0): ReactNode {
  if ("path" in shape) return <path d={shape.path} {...attrs(0)} />;
  return shape.circles.map(([cx, cy, r], i) => <circle key={`${String(cx)}-${String(cy)}`} cx={cx} cy={cy} r={r + grow} {...attrs(i)} />);
}

export function Face({ name, body = "blob", color, personality, state, activity, size = 64, botId, className, ref, handle, decor = true, shadow: withShadow = true }: FaceProps) {
  const p = personalityOf(personality);
  const reduced = useReduced();
  const still = reduced || size < T.minLiveSizePx || state === "offline";
  const expr = pickExpression(state);
  const clipId = `face-clip-${useId().replace(/[^\w-]/g, "")}`;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const reactRef = useRef<SVGGElement>(null);
  const stateRef = useRef<SVGGElement>(null);
  const eyesRef = useRef<SVGGElement>(null);
  const lookRef = useRef<SVGGElement>(null);
  const life = useRef<ReturnType<typeof startLife> | undefined>(undefined);
  const eyesAt = useRef<Eyes>({ at: [0, 0] });
  const fromPose = useRef<string | undefined>(undefined);

  const setSvg = useCallback(
    (el: SVGSVGElement | null) => {
      svgRef.current = el;
      if (typeof ref === "function") {
        const cleanup = ref(el);
        return () => {
          svgRef.current = null;
          if (typeof cleanup === "function") cleanup();
          else ref(null);
        };
      }
      if (ref) ref.current = el;
      return () => {
        svgRef.current = null;
        if (ref) ref.current = null;
      };
    },
    [ref],
  );

  useImperativeHandle(handle, () => ({ play: (t) => life.current?.play(t) ?? false, blink: () => life.current?.blink() }), []);

  // The state loop. A state change eases from wherever the face is to the new loop's first frame.
  useEffect(() => {
    const el = stateRef.current;
    if (still || !el) {
      fromPose.current = undefined;
      return undefined;
    }
    const loop = faceSpec.stateLoops[state];
    const frames = loop.frames.length ? keyframesFor(state, "loop") : [];
    let alive = true;
    let current: Anim | undefined;
    const startLoop = () => {
      if (!frames.length) return;
      current = play(el, frames, { duration: loop.ms * (loop.tempo ? p.tempo : 1), iterations: loop.once ? 1 : Infinity });
      current?.finished.catch(ignore);
    };
    const from = fromPose.current;
    fromPose.current = undefined;
    if (from === undefined) startLoop();
    else {
      const ease = play(el, [{ transform: from }, { transform: frames[0]?.transform ?? REST }], { duration: LOOK_MS, easing: LOOK_EASE });
      current = ease;
      if (ease)
        ease.finished.then(() => {
          if (alive) startLoop();
        }, ignore);
      else startLoop();
    }
    return () => {
      alive = false;
      // Read the pose before cancelling: cancel drops it.
      const t = getComputedStyle(el).transform;
      fromPose.current = t && t !== "none" ? t : REST;
      current?.cancel();
    };
  }, [state, p.tempo, still]);

  // Tricks, blinks, glances and pointer tracking.
  useEffect(() => {
    const [svg, react, eyes, look] = [svgRef.current, reactRef.current, eyesRef.current, lookRef.current];
    if (!svg || !react || !eyes || !look) return undefined;
    if (still) {
      look.style.transform = "";
      eyesAt.current.at = [0, 0];
      return undefined;
    }
    const l = startLife({ svg, react, eyes, look }, state, personalityOf(p.id), eyesAt.current);
    life.current = l;
    return () => {
      l.stop();
      life.current = undefined;
    };
  }, [state, p.id, still]);

  // After any life restarts (their cleanups may have run mid-trick), show the current expression.
  useEffect(() => {
    if (svgRef.current) svgRef.current.dataset.expr = expr;
  }, [expr, state, p.id, still]);

  const [vx, vy, vw, vh] = faceSpec.viewBox;
  const shape = bodyShape(body);
  const ex = faceSpec.expressions;
  const eye = D.eyeNormal;
  const { shine, shadow } = faceSpec.decor;
  const thinking = state === "thinking" ? ex.thinkingLook : undefined;

  const normalEye = (cx: number, rot: number, key: string, parts: string) => (
    <g key={key} className={s.part} data-expr-part={parts}>
      <ellipse className={s.ink} cx={cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} transform={`rotate(${String(rot)} ${String(cx)} ${String(eye.cy)})`} />
      <circle className={s.glint} cx={cx + eye.glint.dx} cy={eye.glint.cy} r={eye.glint.r} opacity={eye.glint.opacity} />
    </g>
  );
  const [left, right] = eye.at as readonly [readonly [number, number], readonly [number, number]];
  const clip = `url(#${clipId})`;

  return (
    <svg
      ref={setSvg}
      role="img"
      aria-label={faceLabel(name, state, activity)}
      className={className ? `${s.root} ${className}` : s.root}
      viewBox={`${String(vx)} ${String(vy)} ${String(vw)} ${String(vh)}`}
      width={size}
      height={size}
      data-bot-id={botId}
      data-state={state}
      data-body={body}
      data-expr={expr}
      data-motion={still ? "still" : "live"}
      style={{ [s.tempo.slice(4, -1)]: String(p.tempo) }}
      onClick={() => life.current?.tap()}
    >
      <defs aria-hidden="true">
        <clipPath id={clipId}>{shapeOf(shape)}</clipPath>
      </defs>
      {withShadow && <ellipse aria-hidden="true" className={s.shadow} cx={shadow.cx} cy={shadow.cy} rx={shadow.rx} ry={shadow.ry} opacity={shadow.opacity} />}
      <g aria-hidden="true" ref={reactRef} className={s.layer} data-layer="react">
        <g ref={stateRef} className={s.layer} data-layer="state">
          <g className={s.squash}>
            <g className={s.bodyGroup}>
              <g data-part="outline">
                {"path" in shape
                  ? shapeOf(shape, () => ({ className: s.outline, strokeWidth: shape.strokeRound + 2, strokeLinejoin: "round" }))
                  : shapeOf(shape, () => ({ className: s.outline }), 1)}
              </g>
              <g data-part="body">
                {"path" in shape
                  ? shapeOf(shape, () => ({ fill: color, stroke: color, strokeWidth: shape.strokeRound, strokeLinejoin: "round" }))
                  : shapeOf(shape, () => ({ fill: color }))}
              </g>
            </g>
            <g clipPath={clip}>
              <ellipse
                className={s.shine}
                cx={shine.cx}
                cy={shine.cy}
                rx={shine.rx}
                ry={shine.ry}
                opacity={shine.opacity}
                transform={`rotate(${String(shine.rotate)} ${String(shine.cx)} ${String(shine.cy)})`}
              />
            </g>
            <g transform={thinking ? `translate(${String(thinking[0])} ${String(thinking[1])})` : undefined}>
              <g ref={lookRef} className={s.layer} data-layer="look">
                <g ref={eyesRef} className={s.layer} data-layer="eyes">
                  {normalEye(left[0], left[1], "l", "normal wink")}
                  {normalEye(right[0], right[1], "r", "normal")}
                  <g className={s.part} data-expr-part="happy">
                    {ex.happy.arcs.map((a) => <path key={a} className={s.arc} d={a} />)}
                  </g>
                  <g className={s.part} data-expr-part="sleep">
                    {ex.sleep.arcs.map((a) => <path key={a} className={s.arc} d={a} />)}
                  </g>
                  <g className={s.part} data-expr-part="wide">
                    {ex.wide.circles.map(([cx, cy, r]) => <circle key={`c${String(cx)}`} className={s.ink} cx={cx} cy={cy} r={r} />)}
                    {ex.wide.glints.map(([cx, cy, r]) => <circle key={`g${String(cx)}`} className={s.glint} cx={cx} cy={cy} r={r} />)}
                  </g>
                  <path className={`${s.part} ${s.arc}`} data-expr-part="wink" d={ex.wink.rightArc} />
                  <g className={s.part} data-expr-part="love">
                    {ex.love.hearts.map((h) => <path key={h} className={s.heart} d={h} />)}
                  </g>
                  <g className={s.part} data-expr-part="dizzy">
                    {ex.dizzy.rings.map(([cx, cy, r]) => <circle key={cx} className={s.dizzyRing} cx={cx} cy={cy} r={r} />)}
                  </g>
                </g>
                {state === "blocked" && (
                  <g data-brows="blocked">
                    {ex.brows.blocked.map((b) => <path key={b} className={s.arcThin} d={b} />)}
                  </g>
                )}
                <Mouth state={state} />
                <g className={s.part} data-expr-part="happy love" clipPath={clip}>
                  {ex.blush.ellipses.map(([cx, cy, rx, ry]) => <ellipse key={cx} className={s.blush} cx={cx} cy={cy} rx={rx} ry={ry} />)}
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>
      {state !== "offline" && (
        <g aria-hidden="true">
          {decor && <Decor state={state} color={color} size={size} />}
        </g>
      )}
    </svg>
  );
}

/** The mouth, as the references draw it: talking flaps, wide is an o, happy and love smile, others none. */
function Mouth({ state }: { state: StateName }) {
  const m = faceSpec.expressions.mouth;
  if (state === "talking") {
    const [cx, cy, rx, ry] = m.talking.ellipse;
    return <ellipse data-mouth="talking" className={s.mouthTalking} cx={cx} cy={cy} rx={rx} ry={ry} />;
  }
  const [cx, cy, rx, ry] = m.wide.ellipse;
  return (
    <>
      <path data-mouth="smile" className={`${s.part} ${s.arcThin}`} data-expr-part="happy love" d={m.smile} />
      <ellipse data-mouth="wide" className={`${s.part} ${s.ink}`} data-expr-part="wide" cx={cx} cy={cy} rx={rx} ry={ry} />
    </>
  );
}

function Decor({ state, color, size }: { state: StateName; color: string; size: number }): ReactNode {
  const sd = faceSpec.stateDecor;
  const busy = size >= T.minDecorSizePx;
  switch (state) {
    case "working":
    case "using_tool":
      return busy ? (
        <g className={s.orbit} data-decor="orbit" data-orbit={state}>
          {sd[state].orbit.map(([cx, cy, r]) => (
            <circle key={`${String(cx)}-${String(cy)}`} className={s.orbitDot} cx={cx} cy={cy} r={r} fill={color} />
          ))}
        </g>
      ) : null;
    case "thinking":
      return (
        <g data-decor="dots">
          {sd.thinking.dots.map(([cx, cy, r]) => <circle key={cx} className={s.dot} cx={cx} cy={cy} r={r} fill={color} />)}
        </g>
      );
    case "listening":
      return busy ? (
        <g data-decor="waves">
          {sd.listening.waves.map((w) => <path key={w} className={s.wave} d={w} stroke={color} />)}
        </g>
      ) : null;
    case "sleeping":
      return busy ? (
        <g data-decor="zz">
          {sd.sleeping.zz.map(([x, y]) => (
            <text key={x} className={s.zz} x={x} y={y} fill={color}>
              z
            </text>
          ))}
        </g>
      ) : null;
    case "blocked":
    case "approval":
    case "alert": {
      const b = sd[state];
      const [cx, cy, r0] = b.badge;
      // Small faces keep the badge as big as it is on a badgeMinPx face.
      const r = size < D.badgeMinPx ? (r0 * D.badgeMinPx) / size : r0;
      return (
        <g className={s.badgePop} data-decor="badge">
          <circle className={b.color === "red" ? s.badgeFailed : s.badgeNeedsYou} cx={cx} cy={cy} r={r} />
          <text className={s.badgeGlyph} x={cx} y={cy + r * D.badgeGlyph.baseline} fontSize={r * D.badgeGlyph.size}>
            {b.glyph}
          </text>
        </g>
      );
    }
    default:
      return null;
  }
}
