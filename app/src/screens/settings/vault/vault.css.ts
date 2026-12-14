/**
 * Vault and About (P07): rows that wrap instead of squeezing, inner folds with a chevron, switches
 * with their words beside them, steppers, choice pills and a styled select.
 */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";
import * as ui from "../../../ui/ui.css";

const focus = {
  outline: `${vars.size.focus} solid ${vars.color.focus}`,
  outlineOffset: vars.size.focusGap,
} as const;

/** Wraps a Vault or About body: a button that can't act yet looks it. */
export const scope = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, minWidth: 0 });
globalStyle(`${scope} button[aria-disabled="true"]`, { opacity: vars.opacity.disabled, cursor: "not-allowed", boxShadow: "none" });
// Secret fields fill like the plain ones beside them (not greyed out).
globalStyle(`${scope} input[type="password"]`, { background: vars.color.s1 });
// A legend reads as a form's title, not a notch in its border.
globalStyle(`${scope} legend`, { float: "left", width: "100%", marginBottom: vars.space.s1 });
// A link styled as a pill is a pill: no underline.
globalStyle(`${scope} a`, { textDecoration: "none", width: "fit-content" });

/** A row: words first, actions after; the actions drop below the words when there's no room. */
export const row = style({ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: vars.space.s3, rowGap: vars.space.s2, minWidth: 0 });
export const rowText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, flex: "1 1 10rem", minWidth: 0, overflowWrap: "anywhere" });
export const rowEnd = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, marginLeft: "auto" });

/** A quiet 44 px icon button (Remove). */
export const icon = style({
  display: "inline-grid",
  placeItems: "center",
  flex: "none",
  width: vars.size.control,
  height: vars.size.control,
  padding: 0,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s4, color: vars.color.redText }, "&:focus-visible": focus },
});
export const glyph = style({ width: vars.size.glyph, height: vars.size.glyph });

// ------------------------------------------------------------------ inner folds

/** The folds inside a section: one list, hairlines between. */
export const folds = style({ display: "flex", flexDirection: "column", minWidth: 0, borderTop: `${vars.size.hairline} solid ${vars.color.line}` });
export const fold = style({
  minWidth: 0,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
  scrollMarginTop: vars.space.s6,
  selectors: { "&:focus-visible": focus },
});
export const foldHead = style({ margin: 0, font: "inherit" });
export const foldButton = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  gridTemplateAreas: '"title chevron" "line chevron"',
  alignItems: "center",
  columnGap: vars.space.s3,
  rowGap: vars.space.s1,
  width: "100%",
  minHeight: vars.size.control,
  padding: `${vars.space.s4} ${vars.space.s1}`,
  border: "none",
  borderRadius: vars.radius.r2,
  background: "transparent",
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s4 }, "&:focus-visible": focus },
});
export const foldTitle = style({ gridArea: "title", fontSize: vars.type.body.size, lineHeight: vars.type.body.line, fontWeight: vars.weight.semibold, minWidth: 0 });
export const foldLine = style({ gridArea: "line", color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, fontWeight: vars.weight.regular, minWidth: 0, overflowWrap: "anywhere" });
export const chevron = style({
  gridArea: "chevron",
  width: vars.size.glyph,
  height: vars.size.glyph,
  color: vars.color.mut,
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${foldButton}[aria-expanded="true"] &`]: { transform: "rotate(180deg)" } },
});
export const foldBody = style({ overflow: "hidden" });
export const foldInner = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, padding: `${vars.space.s1} 0 ${vars.space.s5}`, minWidth: 0 });

// ------------------------------------------------------------------ controls

/** A switch with its words beside it: the whole row is the target. */
export const switchRow = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  color: vars.color.text,
  fontSize: vars.type.small.size,
  cursor: "pointer",
});
export const toggle = style([ui.toggle]);

/** Pills to choose one (radios) or several (checkboxes); the input itself is hidden. */
export const choices = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, margin: 0, padding: 0, border: "none", minWidth: 0 });
export const choicesLegend = style({ padding: 0, marginBottom: vars.space.s2, color: vars.color.mut, fontSize: vars.type.chip.size });
export const choice = style({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: "transparent",
  color: vars.color.text,
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:has(input:checked)": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
    "&:has(input:focus-visible)": focus,
  },
});
export const choiceInput = style([ui.srOnly, { margin: 0 }]);
export const choiceMark = style({ width: vars.size.glyph, height: vars.size.glyph, flex: "none" });

/** A select that looks like the inputs, with its own chevron. */
export const selectWrap = style({ position: "relative", display: "flex", minWidth: 0 });
export const select = style({
  flex: "1 1 auto",
  minWidth: 0,
  minHeight: vars.size.control,
  padding: `0 calc(${vars.space.s4} * 2 + ${vars.size.glyph}) 0 ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontSize: vars.type.body.size,
  appearance: "none",
  cursor: "pointer",
  selectors: { "&:focus-visible": focus },
});
export const selectIcon = style({ position: "absolute", right: vars.space.s4, top: "50%", transform: "translateY(-50%)", width: vars.size.glyph, height: vars.size.glyph, color: vars.color.mut, pointerEvents: "none" });

/** A command or a matcher: mono, wraps anywhere. */
export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, overflowWrap: "anywhere", wordBreak: "break-word" });

/** A stepper: − value + (the value is the spinbutton; the buttons are for the pointer). */
export const stepRow = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
export const stepper = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s1, flex: "none" });
export const stepButton = style({
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.control,
  height: vars.size.control,
  padding: 0,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: "transparent",
  color: vars.color.fg,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover:not([aria-disabled='true'])": { background: vars.color.s4 }, "&:focus-visible": focus },
});
export const stepValue = style({
  display: "inline-grid",
  placeItems: "center",
  minWidth: vars.size.control,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s2}`,
  borderRadius: vars.radius.r2,
  color: vars.color.fg,
  fontSize: vars.type.body.size,
  fontWeight: vars.weight.semibold,
  fontVariantNumeric: vars.type.timer.numeric,
  cursor: "default",
  selectors: { "&:focus-visible": focus, '&[data-changed="true"]': { color: vars.color.terraText } },
});

/** A picked file, as a chip. */
export const fileChip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s4,
  color: vars.color.fg,
  fontSize: vars.type.chip.size,
  maxWidth: "100%",
  overflowWrap: "anywhere",
});
export const hiddenInput = style([ui.srOnly]);

/** A bar that fills to how much of a limit is used. */
export const meter = style({ position: "relative", height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.s4, overflow: "hidden", minWidth: 0 });
export const meterFill = style({ position: "absolute", inset: 0, right: "auto", borderRadius: vars.radius.pill, background: vars.color.fg });

/** A state in words with its glyph (Saved ✓), never a pill that looks like a button. */
export const state = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s1 });
