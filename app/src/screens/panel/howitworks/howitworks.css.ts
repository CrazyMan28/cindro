/**
 * A bot's How it works tab (P02): calm paper parts, one line each until you open them. Editors
 * unfold in place under the line that opened them (BRIEF §4: things move where you look).
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;

export const parts = style({ display: "flex", flexDirection: "column", gap: vars.space.s4 });

export const part = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s5,
  borderRadius: vars.radius.tile,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const partHead = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s3, flexWrap: "wrap" });

export const partTitle = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
});

export const summary = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "anywhere" });
export const hint = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line });
export const note = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

/** The face and its words, side by side. */
export const lookRow = style({ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center", gap: vars.space.s4 });
export const lookText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
export const lookName = style({ margin: 0, color: vars.color.fg, fontWeight: vars.weight.semibold, overflowWrap: "anywhere" });

export const editor = style({ display: "flex", flexDirection: "column", gap: vars.space.s4, margin: 0, padding: 0, border: "none", minWidth: 0 });
export const label = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, color: vars.color.mut, fontSize: vars.type.chip.size, minWidth: 0 });
export const pair = style({ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(8rem, 1fr))", gap: vars.space.s3 });
export const buttons = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center" });

/** A wrapping set of chips that act as one radio group. */
export const choices = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const choice = style({
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  background: "transparent",
  color: vars.color.fg,
  fontSize: vars.type.chip.size,
  cursor: "pointer",
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&[aria-checked='true']": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
    "&:focus-visible": focus,
  },
});

/** A colour swatch: the chosen one is ringed (never shown by colour alone: it is also checked). */
export const swatch = style({
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: `${vars.size.focus} solid transparent`,
  cursor: "pointer",
  selectors: {
    "&[aria-checked='true']": { borderColor: vars.color.fg, boxShadow: `inset 0 0 0 ${vars.size.focus} ${vars.color.s2}` },
    "&:focus-visible": focus,
  },
});

/** A routine, a loop or an order: its words, then its controls. */
export const item = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
});
export const itemWide = style({ gridColumn: "1 / -1" });
export const itemText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0, overflowWrap: "anywhere" });
export const itemSub = style({ color: vars.color.mut, fontSize: vars.type.chip.size });

/** An on/off switch: a pill with a knob that slides (aria-checked carries the state). */
export const switchTrack = style({
  position: "relative",
  flex: "none",
  width: `calc(${vars.size.chip} * 1.75)`,
  height: vars.size.chip,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  // The off track's edge keeps 3:1 against the card in both themes (P06 review fix).
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&[aria-checked='true']": { background: vars.color.greenText, boxShadow: "none" },
    "&:focus-visible": focus,
  },
});
export const switchKnob = style({
  position: "absolute",
  top: vars.size.hairline,
  left: vars.size.hairline,
  width: `calc(${vars.size.chip} - ${vars.size.hairline} * 2)`,
  height: `calc(${vars.size.chip} - ${vars.size.hairline} * 2)`,
  borderRadius: vars.radius.pill,
  background: vars.color.fg,
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${switchTrack}[aria-checked='true'] &`]: { transform: `translateX(calc(${vars.size.chip} * 0.75))`, background: vars.color.inkFg } },
});

export const vip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  padding: `0 ${vars.space.s1} 0 ${vars.space.s3}`,
  minHeight: vars.size.chip,
  borderRadius: vars.radius.pill,
  background: vars.color.s4,
  fontSize: vars.type.chip.size,
});

export const subhead = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size, fontWeight: vars.type.chip.weight, letterSpacing: vars.type.chip.tracking });
