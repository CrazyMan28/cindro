/**
 * Face styles. Every number here comes from the face spec (identity, shared with Core) and every
 * colour, weight and UI timing from the app's tokens. Loops and tricks run as Web Animations
 * (Face.tsx); the small decor loops (orbit, dots, waves, zz, mouth, hearts, dizzy rings) are CSS
 * animations. Both stop, and hover and press do nothing, on a still face (`data-motion="still"`:
 * reduced motion, tiny or offline).
 */
import { createVar, fallbackVar, globalStyle, keyframes, style } from "@vanilla-extract/css";
import { cssCurve } from "../design/cssCurve";
import { vars } from "../design/theme.css";
import { composeTransform } from "./faceMath";
import { faceSpec, type Expression } from "./spec";

const ms = (n: number) => `${String(n)}ms`;
const d = faceSpec.details;
const sd = faceSpec.stateDecor;
const ix = faceSpec.interaction;
const pivot = faceSpec.layers.pivot;

/** The personality tempo; decor marked `tempoScaled` multiplies its duration by it. */
export const tempo = createVar();
/** What the badge ring cuts out of: the surface behind the face (defaults to bg). */
export const cutout = createVar();
const tempoMs = (n: number) => `calc(${ms(n)} * ${tempo})`;

export const root = style({
  vars: { [tempo]: "1" },
  display: "block",
  overflow: "visible",
  flexShrink: 0,
  WebkitTapHighlightColor: "transparent",
  selectors: {
    '&[data-motion="live"]': { cursor: "pointer" },
    '&[data-state="offline"]': { opacity: sd.offline.opacity },
  },
});

/** Body and its outline. Offline greys only these, so the ink still reads (a grey filter over all is murky in dark). */
export const bodyGroup = style({});
globalStyle(`${root}[data-state="offline"] ${bodyGroup}`, {
  filter: `grayscale(${String(sd.offline.grayscale)}) brightness(${String(sd.offline.brightness)})`,
});

/** Transform layers: SVG user units, origin at the viewBox origin (pivots are in the transform). */
export const layer = style({ transformBox: "view-box", transformOrigin: "0 0" });

const at = (sx: number, sy: number) => composeTransform({ tx: 0, ty: 0, rot: 0, sx, sy }, pivot);

export const squash = style([
  layer,
  {
    transition: `transform ${ms(ix.hoverSquash.ms)} ${cssCurve(d.hoverCurve)}`,
    selectors: {
      [`${root}[data-motion="live"]:hover &`]: { transform: at(ix.hoverSquash.sx, ix.hoverSquash.sy) },
      [`${root}[data-motion="live"]:active &`]: {
        transform: at(ix.press.sx, ix.press.sy),
        transition: `transform ${ms(ix.press.ms)} ${cssCurve(d.pressCurve)}`,
      },
    },
  },
]);

export const shadow = style({ fill: vars.color.faceShadow });
/** A 1-unit outline behind the body: transparent in dark, line2 on paper so light bodies don't vanish (DESIGN §11). */
export const outline = style({ fill: vars.color.faceOutline, stroke: vars.color.faceOutline });
export const shine = style({ fill: vars.color.faceLight });
export const ink = style({ fill: vars.color.faceInk });
export const glint = style({ fill: vars.color.faceLight });
export const arc = style({
  fill: "none",
  stroke: vars.color.faceInk,
  strokeWidth: d.arcStroke,
  strokeLinecap: "round",
  strokeLinejoin: "round",
});
export const arcThin = style([arc, { strokeWidth: d.arcStrokeThin }]);
export const blush = style({ fill: vars.color.faceBlush, opacity: faceSpec.expressions.blush.opacity });
/** A thin ink edge (details.edge) keeps decor and hearts visible on any bot colour and theme. */
const edge = { stroke: vars.color.faceInk, strokeWidth: d.edge.stroke } as const;

/** Expression parts are hidden unless the face's current expression lists them. */
export const part = style({ display: "none" });
const EXPRESSIONS: Expression[] = ["normal", "happy", "sleep", "wide", "wink", "love", "dizzy"];
for (const e of EXPRESSIONS) {
  globalStyle(`${root}[data-expr="${e}"] ${part}[data-expr-part~="${e}"]`, { display: "inline" });
}

const pulse = keyframes({ "0%, 100%": { transform: "scale(1)" }, "50%": { transform: `scale(${String(d.heartBeatScale)})` } });
export const heart = style({
  ...edge,
  fill: vars.color.faceBlush,
  strokeLinejoin: "round",
  // Each heart beats about its own centre.
  transformBox: "fill-box",
  transformOrigin: "center",
  animation: `${pulse} ${ms(faceSpec.expressions.love.beatMs)} ${cssCurve(d.heartCurve)} infinite`,
});

const spin = keyframes({ from: { transform: "rotate(0deg)" }, to: { transform: "rotate(360deg)" } });
export const dizzyRing = style([
  arcThin,
  {
    strokeWidth: d.dizzyStroke,
    strokeDasharray: String(d.dizzyDash),
    transformBox: "fill-box",
    transformOrigin: "center",
    animation: `${spin} ${ms(faceSpec.expressions.dizzy.spinMs)} linear infinite`,
  },
]);

const flap = keyframes({
  from: { transform: `scaleY(${String(d.mouthFlap[0])})` },
  to: { transform: `scaleY(${String(d.mouthFlap[1])})` },
});
export const mouthTalking = style([
  ink,
  {
    transformBox: "fill-box",
    transformOrigin: "center",
    animation: `${flap} ${ms(faceSpec.expressions.mouth.talking.flapMs)} ${cssCurve(d.mouthCurve)} infinite alternate`,
  },
]);

/* ---- State decor ---- */

const origin = ([x, y]: readonly [number, number]) => `${String(x)}px ${String(y)}px`;
export const orbit = style([
  layer,
  {
    transformOrigin: origin(sd.working.center),
    opacity: d.orbitOpacity,
    animation: `${spin} ${tempoMs(sd.working.spinMs)} linear infinite`,
    selectors: {
      '&[data-orbit="using_tool"]': { transformOrigin: origin(sd.using_tool.center), animationDuration: tempoMs(sd.using_tool.spinMs) },
    },
  },
]);
/** Satellites wear the bot colour (fill attribute) with a faint ink edge. */
export const orbitDot = style({ ...edge, strokeOpacity: d.edge.opacity });

const dotFade = keyframes({
  "0%, 100%": { opacity: d.dotOpacity[0] },
  "50%": { opacity: d.dotOpacity[1] },
});
/** Thinking dots, waves and zz wear the bot colour (an attribute); a faint ink edge keeps them visible. */
export const dot = style({
  ...edge,
  strokeOpacity: d.edge.opacity,
  animation: `${dotFade} ${ms(sd.thinking.cycleMs)} ${cssCurve(d.dotCurve)} infinite`,
  selectors: {
    "&:nth-child(2)": { animationDelay: ms(sd.thinking.staggerMs) },
    "&:nth-child(3)": { animationDelay: ms(sd.thinking.staggerMs * 2) },
  },
});

const waveIn = keyframes({
  "0%": { opacity: 0, transform: `translateX(${String(d.wave.dx[0])}px)` },
  [`${String(d.wave.peakAt * 100)}%`]: { opacity: d.wave.peak },
  "100%": { opacity: 0, transform: `translateX(${String(d.wave.dx[1])}px)` },
});
export const wave = style({
  fill: "none",
  strokeWidth: d.wave.stroke,
  strokeLinecap: "round",
  opacity: 0,
  animation: `${waveIn} ${ms(sd.listening.cycleMs)} ${cssCurve(d.wave.curve)} infinite`,
  selectors: { "&:nth-child(2)": { animationDelay: ms(sd.listening.staggerMs) } },
});

const zzRise = keyframes({
  "0%": { opacity: 0, transform: "translate(0, 0)" },
  [`${String(d.zz.peakAt * 100)}%`]: { opacity: d.zz.peak },
  "100%": { opacity: 0, transform: `translate(${String(d.zz.drift[0])}px, ${String(d.zz.drift[1])}px)` },
});
export const zz = style({
  ...edge,
  strokeOpacity: d.edge.opacity,
  paintOrder: "stroke",
  fontFamily: vars.font.sans,
  fontWeight: vars.font.weightBold,
  fontSize: d.zz.size,
  opacity: 0,
  animation: `${zzRise} ${ms(sd.sleeping.cycleMs)} ${cssCurve(d.zz.curve)} infinite`,
  selectors: { "&:nth-child(2)": { animationDelay: ms(d.zzStaggerMs) } },
});

const pop = keyframes({ from: { transform: "scale(0)" }, to: { transform: "scale(1)" } });
/** Badges pop in (a UI motion, so token timing). */
export const badgePop = style({
  transformBox: "fill-box",
  transformOrigin: "center",
  animation: `${pop} ${vars.duration.card} ${vars.curve.out} both`,
});
export const badge = style({ stroke: fallbackVar(cutout, vars.color.bg), strokeWidth: d.badgeStroke });
/** Needs an answer or an approval: terracotta (needs you). */
export const badgeNeedsYou = style([badge, { fill: vars.semantic.needsYou }]);
/** Urgent: failed red. */
export const badgeFailed = style([badge, { fill: vars.semantic.failed }]);
export const badgeGlyph = style({
  fill: vars.color.faceInk,
  fontFamily: vars.font.sans,
  fontWeight: vars.font.weightBold,
  textAnchor: "middle",
});

/* ---- Still: reduced motion (OS or Cindro setting) and tiny faces ---- */

globalStyle(`${root}[data-motion="still"] *`, { animation: "none", transition: "none" });
globalStyle(`${root}[data-motion="still"] ${wave}, ${root}[data-motion="still"] ${zz}`, { opacity: d.wave.peak });

/** The box a shared face moves in (SharedFace): just the face, never stretched by its row. */
export const shared = style({ display: "inline-flex", flex: "none" });
