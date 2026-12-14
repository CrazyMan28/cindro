/** F12 canvas portal: the slot gives the size; the canvas fills its width and keeps its ratio. */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

export const slot = style({ position: "relative", display: "block", width: "100%", overflow: "hidden", borderRadius: "inherit" });

export const canvas = style({ display: "block", width: "100%", height: "auto", background: vars.color.s2 });

/** Where a canvas waits with no slot: in the document (it keeps its pixels), out of sight. */
export const park = style({
  position: "fixed",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  pointerEvents: "none",
});
