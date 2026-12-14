/**
 * A segmented choice (P01): one paper track whose chosen segment is an ink pill, or a set of
 * chips for many or long options. Every segment is a full 44 px target with the shared press
 * feedback; the chosen one is ink on paper (SEGMENT_COLORS), well over 3:1 in both themes (the
 * same "chosen" look as a chosen chip, P02 review M3). A choice waiting for your OK has a dashed
 * terracotta edge.
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import { SEGMENT_COLORS } from "./segmentColors";
import { pressFeedback } from "./ui.css";

const chosen = {
  background: vars.color[SEGMENT_COLORS.chosen],
  color: vars.color[SEGMENT_COLORS.chosenText],
  boxShadow: vars.elevation.e1.shadow,
} as const;

/** A choice waiting for your OK (P02): a dashed terracotta edge inside the segment; focus still shows its ring. */
const waiting = {
  "&[data-pending='true']": { color: vars.color.terraText },
  "&[data-pending='true']:not(:focus-visible)": {
    outline: `${vars.size.hairline} dashed ${vars.color.terra}`,
    outlineOffset: `calc(${vars.size.hairline} * -1)`,
  },
  // A change is on its way: wait, not "not allowed".
  "&:disabled": { cursor: "progress" },
} as const;

/**
 * Sized to its options (never stretched with dead track to the right); short groups only. In a
 * narrow column (the bot panel's 276 px side slot, P02) it wraps rather than overflow.
 */
export const track = style({
  display: "inline-flex",
  flexWrap: "wrap",
  alignSelf: "flex-start",
  maxWidth: "100%",
  borderRadius: vars.radius.pill,
  background: vars.color[SEGMENT_COLORS.track],
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
});

const base = style([
  pressFeedback,
  {
    minHeight: vars.size.control,
    minWidth: vars.size.control,
    padding: `0 ${vars.space.s5}`,
    borderRadius: vars.radius.pill,
    fontFamily: vars.type.chip.family,
    fontSize: vars.type.chip.size,
    fontWeight: vars.type.chip.weight,
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
  },
]);

export const seg = style([
  base,
  {
    position: "relative",
    border: "none",
    background: "transparent",
    color: vars.color.mut,
    selectors: {
      "&:hover": { color: vars.color.fg },
      "&[aria-checked='true']": { color: chosen.color },
      ...waiting,
    },
  },
]);

/** The chosen segment's ink pill, under its words; it slides between segments. */
export const thumb = style({
  position: "absolute",
  inset: 0,
  borderRadius: vars.radius.pill,
  background: chosen.background,
  boxShadow: chosen.boxShadow,
});

export const segText = style({ position: "relative" });

/** Many or long options: separate chips that wrap, each with its own 3:1 edge. */
export const chips = style({
  display: "flex",
  flexWrap: "wrap",
  gap: vars.space.s2,
});

export const chip = style([
  base,
  {
    border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
    background: "transparent",
    color: vars.color.fg,
    selectors: {
      "&:hover": { background: vars.color.s4 },
      "&[aria-checked='true']": { ...chosen, borderColor: vars.color[SEGMENT_COLORS.chosen] },
      ...waiting,
    },
  },
]);
