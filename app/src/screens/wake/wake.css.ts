/**
 * The wake (S01, BRIEF §6.1, MOTION §3.1). The screen starts black in both themes (`wakeBg`), so
 * the point of light reads as light on paper themes too; the glide fades the black away into the
 * frame. The face is pinned dead centre; the name and lines hang in their own layer under it, so
 * nothing they do moves the face.
 */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";

export const root = style({
  position: "fixed",
  inset: 0,
  zIndex: Z.overlay,
  color: vars.color.wakeFg,
  cursor: "default",
  outline: "none",
  userSelect: "none",
  overflow: "hidden",
  // The wake is dark in both themes: the paper theme's face outline (for light bodies on paper)
  // would draw a pale rim on the black.
  vars: { [vars.color.faceOutline]: "transparent" },
});

/** The black, with the glow and particles on it: it fades away on the glide. */
export const backdrop = style({
  position: "absolute",
  inset: 0,
  background: vars.color.wakeBg,
});

/** The face's spot: dead centre, the face's own size. */
export const center = style({
  position: "absolute",
  top: "50%",
  left: "50%",
  width: vars.size.wakeFace,
  height: vars.size.wakeFace,
  marginTop: `calc(${vars.size.wakeFace} / -2)`,
  marginLeft: `calc(${vars.size.wakeFace} / -2)`,
  display: "grid",
  placeItems: "center",
});

/** Two slow breaths: the light and its halo swell and settle, twice, before it becomes the face. */
const breathe = keyframes({
  "0%, 100%": { transform: "scale(1)", opacity: vars.opacity.wakeDotRest },
  "50%": { transform: "scale(1.8)", opacity: 1 },
});

export const dot = style({
  gridArea: "1 / 1",
  animation: `${breathe} ${vars.duration.wakeBreath} ${vars.curve.soft} 2`,
  width: vars.size.wakeDot,
  height: vars.size.wakeDot,
  borderRadius: vars.radius.pill,
  background: "currentColor",
  boxShadow: `0 0 ${vars.size.wakeHalo} ${vars.size.wakeHaloSpread} currentColor`,
});

export const face = style({ gridArea: "1 / 1", transformOrigin: "50% 50%" });

/** The one canvas: the whole screen, so the burst is never clipped to a box. */
export const particles = style({
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  pointerEvents: "none",
});

/** Under the face, out of the flow: the name, then Core's lines. */
export const below = style({
  position: "absolute",
  top: `calc(50% + ${vars.size.wakeFace} / 2 + ${vars.space.s5})`,
  left: 0,
  right: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s4,
  pointerEvents: "none",
});

export const name = style({
  margin: 0,
  fontFamily: vars.type.display.family,
  fontSize: vars.type.display.size,
  fontWeight: vars.type.display.weight,
  lineHeight: vars.type.display.line,
  letterSpacing: vars.type.display.tracking,
  color: vars.color.wakeFg,
});

export const lines = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s2,
  margin: 0,
  padding: 0,
  listStyle: "none",
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
});

export const line = style({ color: vars.color.wakeSoft });
export const lineAmber = style({ color: vars.color.wakeAmber });

export const hint = style({
  position: "absolute",
  left: 0,
  right: 0,
  bottom: vars.space.s7,
  margin: 0,
  textAlign: "center",
  fontSize: vars.type.small.size,
  color: vars.color.wakeSoft,
  pointerEvents: "none",
});

/** The black while the start decides whether the wake plays. */
export const pending = style([root, { background: vars.color.wakeBg }]);

/** The frame under the wake: no box of its own. */
export const frame = style({ display: "contents" });
