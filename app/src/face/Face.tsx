/**
 * A living bot face (PLAN F03). It shows only a state the bot is really in (see faceState.ts),
 * moves by its personality, and never re-renders per frame: the state loop, tricks, blinks and
 * glances are Web Animations on the compositor, started from effects; a trick's expression swap
 * is a data attribute set directly on the SVG. Reduced motion (OS or Cindro setting) and tiny
 * faces hold a still pose.
 */
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import * as s from "./face.css";
import { bodyShape, composeTransform, easing, keyframesFor, pickExpression } from "./faceMath";
import { faceLabel } from "./faceState";
import { blinkPlan, glancePlan, nextTrick, personality as personalityOf, tapTrick, TRICK_STATES } from "./personality";
import { faceSpec, type Expression, type StateName, type TrickName } from "./spec";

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

type Anim = Pick<Animation, "cancel" | "finished">;
const play = (el: Element | null, kf: Keyframe[], opts: KeyframeAnimationOptions): Anim | undefined =>
  el && typeof el.animate === "function" ? el.animate(kf, opts) : undefined;
const ignore = () => undefined;

/** The face's imperative life: tricks, blinks and glances. Lives in an effect, not in React state. */
function startLife(
  svg: SVGSVGElement,
  react: SVGGElement,
  eyes: SVGGElement,
  look: SVGGElement,
  state: StateName,
  tempoOf: ReturnType<typeof personalityOf>,
) {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const anims = new Set<Anim>();
  let alive = true;
  let trick: Anim | undefined;
  let lookAt: [number, number] = [0, 0];
  const base: Expression = pickExpression(state);

  const after = (ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (alive) fn();
    }, ms);
    timers.add(t);
  };
  const track = (a: Anim | undefined, done: () => void) => {
    if (!a) return;
    anims.add(a);
    a.finished.then(() => {
      anims.delete(a);
      if (alive) done();
    }, ignore);
  };

  const playTrick = (name: TrickName, then?: () => void) => {
    trick?.cancel();
    const t = faceSpec.tricks[name];
    svg.dataset.expr = pickExpression(state, name);
    trick = play(react, keyframesFor(name), { duration: t.ms, iterations: t.repeat ?? 1 });
    track(trick, () => {
      svg.dataset.expr = base;
      trick = undefined;
      then?.();
    });
  };

  const scheduleTrick = () => {
    const { inMs, trick: name } = nextTrick(tempoOf, Math.random);
    after(inMs, () => {
      playTrick(name, scheduleTrick);
    });
  };

  const blinkOnce = (then: () => void) => {
    const y = faceSpec.details.eyeNormal.cy;
    const open = composeTransform({ tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 }, [0, y]);
    const shut = composeTransform({ tx: 0, ty: 0, rot: 0, sx: 1, sy: faceSpec.details.blinkScaleY }, [0, y]);
    track(
      play(eyes, [{ transform: open }, { transform: shut }, { transform: open }], {
        duration: faceSpec.timers.blinkCloseMs,
        easing: easing(faceSpec.details.blinkCurve),
      }),
      then,
    );
  };
  const scheduleBlink = () => {
    const { inMs, double } = blinkPlan(tempoOf, Math.random);
    after(inMs, () => {
      blinkOnce(() => {
        if (!double) {
          scheduleBlink();
          return;
        }
        after(faceSpec.timers.doubleBlinkGapMs, () => {
          blinkOnce(scheduleBlink);
        });
      });
    });
  };

  const scheduleGlance = () => {
    const { inMs, x, y } = glancePlan(tempoOf, Math.random);
    after(inMs, () => {
      const from = `translate(${String(lookAt[0])}px, ${String(lookAt[1])}px)`;
      lookAt = [x, y];
      const a = play(look, [{ transform: from }, { transform: `translate(${String(x)}px, ${String(y)}px)` }], {
        duration: faceSpec.interaction.lookTransitionMs,
        easing: easing(faceSpec.details.lookCurve),
        fill: "forwards",
      });
      if (a) anims.add(a);
      scheduleGlance();
    });
  };

  if (TRICK_STATES.includes(state)) scheduleTrick();
  scheduleBlink();
  if (state !== "sleeping") scheduleGlance();

  return {
    tap: () => {
      playTrick(tapTrick(Math.random));
    },
    stop: () => {
      alive = false;
      timers.forEach(clearTimeout);
      anims.forEach((a) => {
        a.cancel();
      });
      trick?.cancel();
      svg.dataset.expr = base;
    },
  };
}

export function Face({ name, body = "blob", color, personality, state, activity, size = 64 }: FaceProps) {
  const p = personalityOf(personality);
  const reduced = useReduced();
  const still = reduced || size < faceSpec.timers.minLiveSizePx;
  const expr = pickExpression(state);

  const svgRef = useRef<SVGSVGElement>(null);
  const reactRef = useRef<SVGGElement>(null);
  const stateRef = useRef<SVGGElement>(null);
  const eyesRef = useRef<SVGGElement>(null);
  const lookRef = useRef<SVGGElement>(null);
  const life = useRef<ReturnType<typeof startLife> | undefined>(undefined);

  // The state loop.
  useEffect(() => {
    const loop = faceSpec.stateLoops[state];
    if (still || !loop.frames.length) return undefined;
    const a = play(stateRef.current, keyframesFor(state, "loop"), {
      duration: loop.ms * (loop.tempo ? p.tempo : 1),
      iterations: loop.once ? 1 : Infinity,
    });
    return () => a?.cancel();
  }, [state, p.tempo, still]);

  // Tricks, blinks and glances.
  useEffect(() => {
    const [svg, react, eyes, look] = [svgRef.current, reactRef.current, eyesRef.current, lookRef.current];
    if (still || !svg || !react || !eyes || !look) return undefined;
    const l = startLife(svg, react, eyes, look, state, personalityOf(p.id));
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
  const eye = faceSpec.details.eyeNormal;
  const { shine, shadow } = faceSpec.decor;
  const [tlx, tly] = state === "thinking" ? ex.thinkingLook : [0, 0];

  const normalEye = (cx: number, rot: number, key: string, parts: string) => (
    <g key={key} className={s.part} data-expr-part={parts}>
      <ellipse className={s.ink} cx={cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} transform={`rotate(${String(rot)} ${String(cx)} ${String(eye.cy)})`} />
      <circle className={s.glint} cx={cx + eye.glint.dx} cy={eye.glint.cy} r={eye.glint.r} opacity={eye.glint.opacity} />
    </g>
  );
  const [left, right] = eye.at as readonly [readonly [number, number], readonly [number, number]];

  return (
    <svg
      ref={svgRef}
      role="img"
      aria-label={faceLabel(name, state, activity)}
      className={s.root}
      viewBox={`${String(vx)} ${String(vy)} ${String(vw)} ${String(vh)}`}
      width={size}
      height={size}
      data-state={state}
      data-expr={expr}
      data-motion={still ? "still" : "live"}
      style={{ [s.tempo.slice(4, -1)]: String(p.tempo) }}
      onClick={() => life.current?.tap()}
    >
      <ellipse className={s.shadow} cx={shadow.cx} cy={shadow.cy} rx={shadow.rx} ry={shadow.ry} opacity={shadow.opacity} />
      <g ref={reactRef} className={s.layer} data-layer="react">
        <g ref={stateRef} className={s.layer} data-layer="state">
          <g className={s.squash}>
            <g data-part="body">
              {"path" in shape ? (
                <path d={shape.path} fill={color} stroke={color} strokeWidth={shape.strokeRound} strokeLinejoin="round" />
              ) : (
                shape.circles.map(([cx, cy, r]) => <circle key={`${String(cx)}-${String(cy)}`} cx={cx} cy={cy} r={r} fill={color} />)
              )}
            </g>
            <ellipse
              className={s.shine}
              cx={shine.cx}
              cy={shine.cy}
              rx={shine.rx}
              ry={shine.ry}
              opacity={shine.opacity}
              transform={`rotate(${String(shine.rotate)} ${String(shine.cx)} ${String(shine.cy)})`}
            />
            <g transform={`translate(${String(tlx)} ${String(tly)})`}>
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
                    {ex.love.hearts.map((h) => <path key={h} className={`${s.heart} ${s.heartFill}`} d={h} />)}
                  </g>
                  <g className={s.part} data-expr-part="dizzy">
                    {ex.dizzy.rings.map(([cx, cy, r]) => <circle key={cx} className={s.dizzyRing} cx={cx} cy={cy} r={r} />)}
                  </g>
                </g>
              </g>
            </g>
            <g className={s.part} data-expr-part="happy love">
              {ex.blush.ellipses.map(([cx, cy, rx, ry]) => <ellipse key={cx} className={s.blush} cx={cx} cy={cy} rx={rx} ry={ry} />)}
            </g>
            {state === "blocked" && ex.brows.blocked.map((b) => <path key={b} className={s.arcThin} d={b} />)}
            <Mouth state={state} />
          </g>
        </g>
      </g>
      <Decor state={state} color={color} />
    </svg>
  );
}

function Mouth({ state }: { state: StateName }) {
  const m = faceSpec.expressions.mouth;
  if (state === "talking") {
    const [cx, cy, rx, ry] = m.talking.ellipse;
    return <ellipse className={s.mouthTalking} cx={cx} cy={cy} rx={rx} ry={ry} />;
  }
  const [cx, cy, rx, ry] = m.wide.ellipse;
  return (
    <>
      <path className={`${s.part} ${s.arcThin}`} data-expr-part="normal happy wink love dizzy" d={m.smile} />
      <ellipse className={`${s.part} ${s.ink}`} data-expr-part="wide" cx={cx} cy={cy} rx={rx} ry={ry} />
    </>
  );
}

function Decor({ state, color }: { state: StateName; color: string }): ReactNode {
  const sd = faceSpec.stateDecor;
  switch (state) {
    case "working":
    case "using_tool":
      return (
        <g className={s.orbit} data-decor="orbit" data-orbit={state} fill={color}>
          {sd[state].orbit.map(([cx, cy, r]) => <circle key={`${String(cx)}-${String(cy)}`} cx={cx} cy={cy} r={r} />)}
        </g>
      );
    case "thinking":
      return (
        <g data-decor="dots">
          {sd.thinking.dots.map(([cx, cy, r]) => <circle key={cx} className={s.dot} cx={cx} cy={cy} r={r} />)}
        </g>
      );
    case "listening":
      return (
        <g data-decor="waves">
          {sd.listening.waves.map((w) => <path key={w} className={s.wave} d={w} />)}
        </g>
      );
    case "sleeping":
      return (
        <g data-decor="zz" aria-hidden="true">
          {sd.sleeping.zz.map(([x, y]) => (
            <text key={x} className={s.zz} x={x} y={y}>
              z
            </text>
          ))}
        </g>
      );
    case "blocked":
    case "approval":
    case "alert": {
      const [cx, cy, r] = sd[state].badge;
      return (
        <g data-decor="badge">
          <circle className={sd[state].color === "red" ? s.badgeRed : s.badgeAmber} cx={cx} cy={cy} r={r} />
        </g>
      );
    }
    default:
      return null;
  }
}
