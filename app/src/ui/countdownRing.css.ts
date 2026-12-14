/** The countdown ring (S11's sign-in ring, shared with P04's pairing codes). */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

export const ring = style({ position: "relative", display: "inline-grid", placeItems: "center", flexShrink: 0, width: vars.size.ring, height: vars.size.ring });
export const ringSvg = style({ position: "absolute", inset: 0, width: "100%", height: "100%", transform: "rotate(-90deg)" });
export const ringTrack = style({ fill: "none", stroke: vars.color.line, strokeWidth: vars.size.ringStroke });
export const ringLeft = style({
  fill: "none",
  stroke: vars.semantic.live,
  strokeWidth: vars.size.ringStroke,
  strokeLinecap: "round",
  // The ring runs down smoothly between the seconds (S11); reduced motion steps it.
  transition: `stroke-dashoffset ${vars.duration.tick} linear, stroke ${vars.duration.card} ${vars.curve.out}`,
  selectors: {
    [`${ring}[data-tone="needsYou"] &`]: { stroke: vars.semantic.needsYou },
    [`${ring}[data-still="true"] &`]: { transition: "none" },
  },
});
