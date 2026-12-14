/**
 * A bot's How it works tab (P02): calm paper parts, one line each until you open them. Editors
 * unfold in place under the line that opened them (BRIEF §4: things move where you look). Every
 * control is at least 44 px to touch, and every edge a person must find is 3:1 (WCAG 1.4.11).
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;

/** Press feedback in the same frame, released with the tap curve (MOTION §4), as ui.button. */
const press = {
  transition: [`transform ${vars.duration.tap} ${vars.curve.out}`, `background-color ${vars.duration.tap} ${vars.curve.out}`, `color ${vars.duration.tap} ${vars.curve.out}`].join(", "),
} as const;
const pressed = { transform: `scale(${vars.pressScale})` } as const;

export const parts = style({ display: "flex", flexDirection: "column", gap: vars.space.s4 });

export const part = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s5,
  borderRadius: vars.radius.tile,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  // A Settings row lands here with the part focused (P02).
  selectors: { "&:focus-visible": focus },
});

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

// `hidden` must win over the flex display: the Brain and Chief of staff tabpanels stay mounted, hidden.
export const editor = style({ display: "flex", flexDirection: "column", gap: vars.space.s4, margin: 0, padding: 0, border: "none", minWidth: 0, selectors: { "&[hidden]": { display: "none" } } });
/** The editor unfolds from its opener: it grows from the top edge. */
export const unfold = style({ transformOrigin: "top center", minWidth: 0 });
export const label = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, color: vars.color.mut, fontSize: vars.type.chip.size, minWidth: 0 });
/** A caption over a group of choices: the same as a field's label, always visible. */
export const caption = style({ color: vars.color.mut, fontSize: vars.type.chip.size });
export const pair = style({ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(8rem, 1fr))", gap: vars.space.s3 });
export const buttons = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center" });

/** Look in the studio: the face on its own small stage, large and centred. */
export const stage = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s3,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  background: vars.elevation.e1.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e1.border}`,
  boxShadow: vars.elevation.e1.shadow,
});

/** A wrapping set of chips that act as one radio group. */
export const choices = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const choice = style({
  ...press,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: "transparent",
  color: vars.color.fg,
  fontSize: vars.type.chip.size,
  cursor: "pointer",
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:active": pressed,
    "&[aria-checked='true']": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
    "&:focus-visible": focus,
  },
});

/** A colour swatch: the chosen one is ringed (never shown by colour alone: it is also checked). */
export const swatch = style({
  ...press,
  flex: "none",
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  cursor: "pointer",
  selectors: {
    "&:active": pressed,
    "&[aria-checked='true']": { borderColor: vars.color.fg, boxShadow: `inset 0 0 0 ${vars.size.focus} ${vars.color.s2}`, borderWidth: vars.size.focus },
    "&:focus-visible": focus,
  },
});
/** The colours in one row that scrolls sideways on a phone. */
export const swatches = style({ display: "flex", gap: vars.space.s2, overflowX: "auto", paddingBlock: vars.space.s1 });

/** A routine, a loop or an order: its words take the row; one action and ⋯ sit at its end. */
export const item = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  columnGap: vars.space.s2,
  rowGap: vars.space.s2,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
});
export const itemWide = style({ gridColumn: "1 / -1" });
export const itemText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0, overflowWrap: "anywhere" });
export const itemName = style({ color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
export const itemSub = style({ color: vars.color.mut, fontSize: vars.type.chip.size });
export const itemEnd = style({ display: "flex", alignItems: "center", gap: vars.space.s1 });
/** A row's one state, said once: terracotta while it needs you, green while it runs. */
export const stateLine = style({
  fontSize: vars.type.chip.size,
  color: vars.color.mut,
  selectors: {
    "&[data-tone='needs']": { color: vars.color.terraText },
    "&[data-tone='on']": { color: vars.color.greenText },
  },
});

/** The ⋯ button and its menu, anchored at the row's end. */
export const menuWrap = style({ position: "relative", flex: "none" });
export const dots = style({
  ...press,
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  cursor: "pointer",
  selectors: { "&:hover, &[aria-expanded='true']": { background: vars.color.s4 }, "&:active": pressed, "&:focus-visible": focus },
});
export const menuDanger = style({ color: vars.color.redText });
/** Chief of staff's five areas wrap onto a second line in the side column instead of running off it. */
export const areaTabs = style({ flexWrap: "wrap", borderRadius: vars.radius.r3 });
/** A menu item reads on one line, even from a row in the 276 px side column. */
export const menuLine = style({ whiteSpace: "nowrap" });

/** A change waiting for your OK: what it waits for, and Open or Cancel. */
export const held = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  background: vars.color.terraDim,
  color: vars.color.terraText,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
});
export const heldWords = style({ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: vars.space.s1, overflowWrap: "anywhere" });
export const heldDot = style({ flex: "none", alignSelf: "center", width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.terra });

/** VIPs: each a chip with a 44 px × that removes it. */
export const vip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  padding: `0 0 0 ${vars.space.s4}`,
  minHeight: vars.size.control,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  color: vars.color.fg,
  fontSize: vars.type.chip.size,
});
export const vipRemove = style({
  ...press,
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  cursor: "pointer",
  selectors: { "&:hover": { background: vars.color.s4, color: vars.color.fg }, "&:active": pressed, "&:focus-visible": focus, "&:disabled": { opacity: vars.opacity.disabled, cursor: "not-allowed" } },
});

/** A sub-area's heading inside an open part. */
export const subhead = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.semibold });

/** More: a quiet fold at the end of the tab, not a card. */
export const fold = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, paddingInline: vars.space.s2 });
export const foldButton = style({
  ...press,
  alignSelf: "flex-start",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  cursor: "pointer",
  selectors: { "&:hover": { color: vars.color.fg, background: vars.color.s4 }, "&:active": pressed, "&:focus-visible": focus },
});
export const chevron = style({
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${foldButton}[aria-expanded='true'] &`]: { transform: "rotate(180deg)" } },
});

/** While Core hasn't answered: the parts' own shapes, never sample data. */
export const outline = style([part, { gap: vars.space.s4 }]);
export const outlineTitle = style({ width: "40%", height: vars.type.title.size, borderRadius: vars.radius.r2, background: vars.color.s4 });
export const outlineLine = style({ width: "70%", height: vars.type.small.size, borderRadius: vars.radius.r2, background: vars.color.s3 });
export const outlinePill = style({ width: "35%", height: vars.size.control, borderRadius: vars.radius.pill, background: vars.color.s4 });

/** A gone bot: where to go next. */
export const gone = style([part, { alignItems: "flex-start" }]);
