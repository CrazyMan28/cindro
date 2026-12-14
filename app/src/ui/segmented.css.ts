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
  selectors: { '&[data-fill="true"]': { display: "flex", flexWrap: "nowrap", width: "100%" } },
});

export const seg = style({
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
    [`${track}[data-fill="true"] &`]: { flex: "1 1 0", minWidth: 0, padding: `0 ${vars.space.s2}`, whiteSpace: "nowrap" },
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
  },
});
