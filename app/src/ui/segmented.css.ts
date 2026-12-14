/**
 * A segmented choice (P01): one paper track, the chosen segment inked (the same "chosen" look as
 * a chosen chip, P02 review M3), 44 px tall, arrow keys move. A choice waiting for your OK has a
 * dashed terracotta edge.
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

export const track = style({
  display: "inline-flex",
  flexWrap: "wrap",
  gap: vars.space.s1,
  padding: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
});

export const seg = style({
  minHeight: vars.size.control,
  minWidth: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid transparent`,
  background: "transparent",
  color: vars.color.text,
  fontFamily: vars.type.chip.family,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg },
    "&:active:not(:disabled)": { transform: `scale(${vars.pressScale})` },
    "&:disabled": { cursor: "progress" },
    "&[aria-checked='true']": {
      background: vars.color.fg,
      color: vars.color.inkFg,
    },
    "&[data-pending='true']": {
      borderColor: vars.color.terra,
      borderStyle: "dashed",
      color: vars.color.terraText,
    },
    "&:focus-visible": {
      outline: `${vars.size.focus} solid ${vars.color.focus}`,
      outlineOffset: vars.size.focusGap,
    },
  },
});
