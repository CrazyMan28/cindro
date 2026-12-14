/** The needs-you glow (MOTION §1, §2, §3.8): a terracotta halo behind a waiting bot's face. */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import { Z } from "../shell/layout";

const breathe = keyframes({
  "0%, 100%": { opacity: vars.opacity.breatheLow, transform: "scale(0.92)" },
  "50%": { opacity: 1, transform: "scale(1.06)" },
});

export const wrap = style({ position: "relative", display: "inline-grid", placeItems: "center", isolation: "isolate" });

/** Fades in and settles out (motion); the halo inside it breathes (CSS), so the two never fight. */
export const layer = style({ position: "absolute", inset: 0, zIndex: Z.under, pointerEvents: "none" });

const halo = {
  position: "absolute",
  inset: `calc(-1 * ${vars.space.s3})`,
  borderRadius: vars.radius.pill,
} as const;

/** Breathing at `breathe` (2.4 s): only transform and opacity move. */
export const glow = style({
  ...halo,
  background: `radial-gradient(closest-side, ${vars.color.terraDim}, transparent)`,
  animation: `${breathe} ${vars.duration.breathe} ${vars.curve.soft} infinite`,
});

/** Reduced motion: a still terracotta ring, so the meaning stays. */
export const ring = style({
  ...halo,
  inset: `calc(-1 * ${vars.size.glowRing})`,
  boxShadow: `0 0 0 ${vars.size.glowRing} ${vars.color.terra}`,
});
