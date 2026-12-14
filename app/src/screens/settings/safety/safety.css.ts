/** Settings › Safety (P06): the step ladder, issue rows and the status line. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

/** A vertical radio group: each step a row with a rung that fills up to the chosen one. */
export const steps = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, margin: 0, padding: 0, minWidth: 0 });

export const step = style({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid transparent`,
  background: "transparent",
  color: vars.color.mut,
  fontFamily: vars.type.small.family,
  fontSize: vars.type.small.size,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg, background: vars.color.s2 },
    "&[aria-checked='true']": { color: vars.color.fg, background: vars.color.s1, borderColor: vars.color.line, boxShadow: vars.elevation.e1.shadow },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

/** The rung: hollow below the choice, filled at and above it. */
export const rung = style({
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  background: "transparent",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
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

/** Progress and waiting words: quiet, never an alarm colour. */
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

export const botRow = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 12em)", alignItems: "center", gap: vars.space.s3 });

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

/** A fold's line that needs you (P09): terracotta, as BRIEF uses it. */
export const needsLine = style({ margin: 0, color: vars.color.terraText, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "anywhere" });

/** An inner fold's summary row: the whole row opens it (P09). */
export const innerToggle = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s3,
  width: "100%",
  minHeight: vars.size.chip,
  margin: 0,
  padding: `${vars.space.s1} ${vars.space.s2}`,
  marginInline: `calc(${vars.space.s2} * -1)`,
  boxSizing: "content-box",
  border: "none",
  borderRadius: vars.radius.r2,
  background: "transparent",
  color: vars.color.mut,
  textAlign: "start",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s3, color: vars.color.fg },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

export const chevron = style({
  flex: "none",
  transition: `transform ${vars.duration.card} ${vars.curve.out}`,
  selectors: { "&[data-open='true']": { transform: "rotate(180deg)" } },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});
