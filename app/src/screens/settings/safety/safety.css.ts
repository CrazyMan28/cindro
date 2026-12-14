/** Settings › Safety (P06): the step ladder, issue rows and the status line. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

/** The rung: bigger than a dot so it reads as a step, its edge 3:1 against the card. */
const rungSize = `calc(${vars.size.dot} * 1.75)`;

/**
 * A vertical radio group on a rail: each step a row with a rung, filled up to the chosen one. The
 * rail runs through the rungs' centres from the first to the last.
 */
export const steps = style({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  margin: 0,
  padding: 0,
  minWidth: 0,
  selectors: {
    "&::before": {
      content: "''",
      position: "absolute",
      insetInlineStart: `calc(${vars.space.s3} + ${vars.size.hairline} + (${rungSize} - ${vars.size.focus}) / 2)`,
      top: `calc(${vars.size.control} / 2)`,
      bottom: `calc(${vars.size.control} / 2)`,
      width: vars.size.focus,
      background: vars.color.line2,
      pointerEvents: "none",
    },
  },
});

export const step = style({
  position: "relative",
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid transparent`,
  background: "transparent",
  color: vars.color.text,
  fontFamily: vars.type.small.family,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg, background: vars.color.s2 },
    "&[aria-checked='true']": {
      color: vars.color.fg,
      background: vars.color.s1,
      borderColor: vars.color.line,
      boxShadow: vars.elevation.e1.shadow,
      fontSize: vars.type.body.size,
      lineHeight: vars.type.body.line,
      fontWeight: vars.weight.medium,
    },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

/** The rung: hollow below the choice (over the rail), filled at and above it. */
export const rung = style({
  boxSizing: "border-box",
  width: rungSize,
  height: rungSize,
  borderRadius: vars.radius.pill,
  border: `${vars.size.focus} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  transition: `background-color ${vars.duration.card} ${vars.curve.soft}, border-color ${vars.duration.card} ${vars.curve.soft}`,
  selectors: { "&[data-on='true']": { background: vars.color.fg, borderColor: vars.color.fg } },
});

export const example = style({
  margin: 0,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s2,
  color: vars.color.text,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
});

/** A change waiting for your OK: a terra pill that says where to give it (never an alarm colour). */
export const waitingPill = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  columnGap: vars.space.s2,
  margin: 0,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  background: vars.color.terraDim,
  color: vars.color.terraText,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  fontWeight: vars.weight.medium,
});
export const waitingWhere = style({ fontWeight: vars.weight.regular });

/** Progress words: quiet, never an alarm colour. */
export const progress = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

export const severity = style({
  display: "inline-block",
  width: vars.size.dot,
  height: vars.size.dot,
  marginRight: vars.space.s2,
  borderRadius: vars.radius.pill,
  background: vars.color.amberText,
  selectors: { "&[data-severity='error']": { background: vars.color.redText } },
});

export const select = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontFamily: vars.type.small.family,
  fontSize: vars.type.small.size,
  minWidth: 0,
});


export const textarea = style({
  minHeight: vars.size.control,
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontFamily: vars.type.small.family,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  resize: "vertical",
});

export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, overflowWrap: "anywhere" });

/** Unordered choices: chips, the chosen one inked. */
export const chips = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, minWidth: 0 });

export const chip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: "transparent",
  color: vars.color.text,
  fontFamily: vars.type.small.family,
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover:not([aria-disabled='true'])": { background: vars.color.s2, color: vars.color.fg },
    "&[aria-checked='true']": { background: vars.color.s1, color: vars.color.fg, borderColor: vars.color.fg, fontWeight: vars.weight.medium },
    "&[aria-disabled='true']": { opacity: vars.opacity.disabled, cursor: "default" },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

export const chipDot = style({
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.mut,
  selectors: {
    "&[data-tone='red']": { background: vars.color.redText },
    "&[data-tone='terra']": { background: vars.color.terraText },
    "&[data-tone='green']": { background: vars.color.greenText },
  },
});

/** A rule's kind, as a small tag on its row. */
export const tag = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  color: vars.color.text,
  fontSize: vars.type.chip.size,
  lineHeight: vars.type.small.line,
});

/** The Activity record's rows: dense, no card; what happened, who, and when. */
export const entries = style({ display: "flex", flexDirection: "column", margin: 0, padding: 0, listStyle: "none", minWidth: 0 });

export const entry = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) max-content",
  alignItems: "baseline",
  columnGap: vars.space.s3,
  padding: `${vars.space.s2} 0`,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});

export const entryWhat = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s2,
  minWidth: 0,
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
  color: vars.color.fg,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
});

export const entryWhen = style({ color: vars.color.mut, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line, textAlign: "end" });

/** A refused step, marked so it stands out in the record. */
export const refused = style({
  display: "inline-flex",
  alignItems: "center",
  padding: `0 ${vars.space.s2}`,
  borderRadius: vars.radius.pill,
  background: vars.color.redDim,
  color: vars.color.redText,
  fontSize: vars.type.chip.size,
  lineHeight: vars.type.small.line,
  fontWeight: vars.weight.medium,
});

/** An earlier version a bot made: it stands out from yours. */
export const byBot = style({ color: vars.color.terraText, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line, fontWeight: vars.weight.medium });

/** A section's fold: laid out like Connected's, its motion from Fold (not a CSS animation). */
export const fold = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, minWidth: 0 });

/** Safety check's needs-you strip: only when something needs a look (BRIEF §2 rule 3). */
export const strip = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  background: vars.color.terraDim,
  borderInlineStart: `${vars.size.focus} solid ${vars.color.terraText}`,
  minWidth: 0,
  selectors: { "&[data-severity='error']": { borderInlineStartColor: vars.color.redText } },
});

export const stripCount = style({ margin: 0, color: vars.color.terraText, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line, fontWeight: vars.weight.medium });

export const stripItem = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  paddingTop: vars.space.s3,
  borderTop: `${vars.size.hairline} solid ${vars.color.line2}`,
  minWidth: 0,
});

/** More: the rarer sections, folded under one quiet button. */
export const more = style({ display: "flex", flexDirection: "column", alignItems: "stretch", gap: vars.space.s4, minWidth: 0 });

/** An Off switch row: the face, the words, the button; a row that is off turns red-dim. */
export const switchItem = style({ selectors: { "&[data-off='true']": { background: vars.color.redDim, borderColor: "transparent" } } });
export const switchHead = style({ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3 });
export const offChip = style([refused, { marginInlineStart: vars.space.s2 }]);
