/** A segmented choice (P01): one paper track, the chosen segment raised, arrow keys move. */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

export const track = style({
  display: "inline-flex",
  flexWrap: "wrap",
  gap: vars.space.s1,
  padding: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const seg = style({
  position: "relative",
  minHeight: vars.size.chip,
  minWidth: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  fontFamily: vars.type.chip.family,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg },
    "&[aria-checked='true']": {
      background: vars.color.s1,
      color: vars.color.fg,
      boxShadow: vars.elevation.e1.shadow,
    },
    "&:focus-visible": {
      outline: `${vars.size.focus} solid ${vars.color.focus}`,
      outlineOffset: vars.size.focusGap,
    },
    // A finger-sized target (DESIGN §4.3: 44 px) round the chip-tall segment, without moving
    // anything: the hit area reaches past the track's padding above and below.
    "&::before": {
      content: "",
      position: "absolute",
      inset: `calc((${vars.size.control} - ${vars.size.chip}) / -2) 0`,
    },
  },
});
