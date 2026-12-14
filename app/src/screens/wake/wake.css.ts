/** The wake (S01, BRIEF §6.1, MOTION §3.1): black, then a point of light that becomes the face. */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";

export const root = style({
  position: "fixed",
  inset: 0,
  zIndex: Z.overlay,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: vars.space.s5,
  background: vars.color.bg,
  color: vars.color.fg,
  cursor: "default",
  outline: "none",
  userSelect: "none",
});

export const stage = style({
  position: "relative",
  display: "grid",
  placeItems: "center",
  width: vars.size.wakeGlow,
  height: vars.size.wakeGlow,
});

const layer = { gridArea: "1 / 1", position: "relative" } as const;

export const glow = style({
  ...layer,
  width: vars.size.wakeGlow,
  height: vars.size.wakeGlow,
  borderRadius: vars.radius.pill,
  background: "radial-gradient(closest-side, currentColor, transparent)",
  pointerEvents: "none",
});

/** Two breaths: the light swells and settles, twice, before it becomes the face. */
const breathe = keyframes({ "0%, 100%": { transform: "scale(1)" }, "50%": { transform: "scale(1.6)" } });

export const dot = style({
  ...layer,
  animation: `${breathe} ${vars.duration.wakeBreath} ${vars.curve.soft} 2`,
  width: vars.size.wakeDot,
  height: vars.size.wakeDot,
  borderRadius: vars.radius.pill,
  background: "currentColor",
  boxShadow: `0 0 ${vars.size.wakeDot} currentColor`,
});

export const face = style({ ...layer });

export const particles = style({
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  pointerEvents: "none",
});

export const name = style({
  margin: 0,
  fontFamily: vars.type.display.family,
  fontSize: vars.type.display.size,
  fontWeight: vars.type.display.weight,
  lineHeight: vars.type.display.line,
  letterSpacing: vars.type.display.tracking,
  color: vars.color.fg,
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
  color: vars.color.softFg,
  minHeight: vars.size.control,
});

export const hint = style({
  position: "absolute",
  bottom: vars.space.s7,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
});
