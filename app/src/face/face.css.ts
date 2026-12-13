/**
 * Face styles. Every number here comes from the face spec (identity, shared with Core) and every
 * colour from the app's tokens. Loops and tricks run as Web Animations (Face.tsx); the small decor
 * loops (orbit, dots, waves, zz, mouth, hearts, dizzy rings) are CSS animations. Both stop under
 * reduced motion and for tiny faces (`data-motion="still"`).
 */
import { createVar, globalStyle, keyframes, style } from "@vanilla-extract/css";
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
const tempoMs = (n: number) => `calc(${ms(n)} * ${tempo})`;

export const root = style({
  vars: { [tempo]: "1" },
  display: "block",
  overflow: "visible",
  flexShrink: 0,
  WebkitTapHighlightColor: "transparent",
  selectors: {
    '&[data-state="offline"]': {
      filter: `grayscale(${String(faceSpec.stateDecor.offline.grayscale)}) brightness(${String(faceSpec.stateDecor.offline.brightness)})`,
      opacity: faceSpec.stateDecor.offline.opacity,
    },
  },
});

/** Transform layers: SVG user units, origin at the viewBox origin (pivots are in the transform). */
export const layer = style({ transformBox: "view-box", transformOrigin: "0 0" });

const at = (sx: number, sy: number) => composeTransform({ tx: 0, ty: 0, rot: 0, sx, sy }, pivot);

export const squash = style([
  layer,
  {
    transition: `transform ${ms(ix.hoverSquash.ms)} ${cssCurve(d.hoverCurve)}`,
    selectors: {
      [`${root}:hover &`]: { transform: at(ix.hoverSquash.sx, ix.hoverSquash.sy) },
      [`${root}:active &`]: {
        transform: at(ix.press.sx, ix.press.sy),
        transition: `transform ${ms(ix.press.ms)} ${cssCurve(d.pressCurve)}`,
      },
    },
  },
]);

export const shadow = style({ fill: vars.color.faceInk });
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
export const blush = style({ fill: vars.color.red, opacity: faceSpec.expressions.blush.opacity });
export const heartFill = style({ fill: vars.color.red });

/** Expression parts are hidden unless the face's current expression lists them. */
export const part = style({ display: "none" });
const EXPRESSIONS: Expression[] = ["normal", "happy", "sleep", "wide", "wink", "love", "dizzy"];
for (const e of EXPRESSIONS) {
  globalStyle(`${root}[data-expr="${e}"] ${part}[data-expr-part~="${e}"]`, { display: "inline" });
}

const pulse = keyframes({ "0%, 100%": { transform: "scale(1)" }, "50%": { transform: `scale(${String(d.heartBeatScale)})` } });
export const heart = style([
  layer,
  {
    transformOrigin: "50px 48px",
    animation: `${pulse} ${ms(faceSpec.expressions.love.beatMs)} ${cssCurve(d.heartCurve)} infinite`,
  },
]);

const spin = keyframes({ from: { transform: "rotate(0deg)" }, to: { transform: "rotate(360deg)" } });
export const dizzyRing = style([
  arcThin,
  {
    strokeWidth: d.dizzyStroke,
    strokeDasharray: `${String(d.dizzyDash)} 8`,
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

export const orbit = style([
  layer,
  {
    transformOrigin: "50px 50px",
    opacity: d.orbitOpacity,
    animation: `${spin} ${tempoMs(sd.working.spinMs)} linear infinite`,
    selectors: {
      '&[data-orbit="using_tool"]': { animationDuration: tempoMs(sd.using_tool.spinMs) },
    },
  },
]);

const dotFade = keyframes({
  "0%, 100%": { opacity: d.dotOpacity[0] },
  "50%": { opacity: d.dotOpacity[1] },
});
export const dot = style({
  fill: vars.color.mut,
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
  stroke: vars.color.mut,
  strokeWidth: d.wave.stroke,
  strokeLinecap: "round",
  opacity: 0,
  animation: `${waveIn} ${ms(sd.listening.cycleMs)} ${cssCurve(d.wave.curve)} infinite`,
  selectors: { "&:nth-child(2)": { animationDelay: ms(sd.listening.staggerMs) } },
});

const zzRise = keyframes({
  "0%": { opacity: 0, transform: "translate(0px, 0px)" },
  [`${String(d.zz.peakAt * 100)}%`]: { opacity: d.zz.peak },
  "100%": { opacity: 0, transform: `translate(${String(d.zz.drift[0])}px, ${String(d.zz.drift[1])}px)` },
});
export const zz = style({
  fill: vars.color.mut,
  fontFamily: vars.font.sans,
  fontWeight: 700,
  fontSize: d.zz.size,
  opacity: 0,
  animation: `${zzRise} ${ms(sd.sleeping.cycleMs)} ${cssCurve(d.zz.curve)} infinite`,
  selectors: { "&:nth-child(2)": { animationDelay: ms(d.zzStaggerMs) } },
});

export const badge = style({ stroke: vars.color.bg, strokeWidth: d.badgeStroke });
export const badgeAmber = style([badge, { fill: vars.color.amber }]);
export const badgeRed = style([badge, { fill: vars.color.red }]);

/* ---- Still: reduced motion (OS or Cindro setting) and tiny faces ---- */

globalStyle(`${root}[data-motion="still"] *`, { animation: "none", transition: "none" });
globalStyle(`${root}[data-motion="still"] ${wave}, ${root}[data-motion="still"] ${zz}`, { opacity: d.wave.peak });
