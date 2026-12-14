/** Settings › You (P01): one paper card per section, controls in a calm column. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";
import * as ui from "../../../ui/ui.css";

const text = (t: keyof typeof vars.type) => ({
  fontFamily: vars.type[t].family,
  fontSize: vars.type[t].size,
  fontWeight: vars.type[t].weight,
  lineHeight: vars.type[t].line,
  letterSpacing: vars.type[t].tracking,
});

const focus = {
  outline: `${vars.size.focus} solid ${vars.color.focus}`,
  outlineOffset: vars.size.focusGap,
} as const;

export const sections = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
});

export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  padding: vars.space.s5,
  borderRadius: vars.radius.tile,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  selectors: { "&:focus-visible": focus },
});

export const heading = style({
  ...text("title"),
  margin: 0,
  color: vars.color.fg,
});

export const field = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  minWidth: 0,
});

export const label = style({
  ...text("label"),
  color: vars.color.mut,
  textTransform: vars.type.label.transform,
});

export const line = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s3,
});

export const input = style({
  ...text("body"),
  minHeight: vars.size.control,
  minWidth: 0,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  selectors: { "&:focus-visible": focus },
});

export const voices = style({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
});

export const voice = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
});

/** A voice's actions sit together at the row's end, whatever the label's length. */
export const actions = style({
  display: "inline-flex",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  gap: vars.space.s2,
});

/** The label keeps one line; the full name stays in the radio's accessible name. */
export const voiceName = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const voicePick = style({
  ...text("body"),
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  minWidth: 0,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s3}`,
  border: "none",
  borderRadius: vars.radius.r2,
  background: "transparent",
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  selectors: { "&:focus-visible": focus },
});

/** The radio dot: filled terracotta-free ink when chosen (state is shown, never only by colour). */
export const dot = style({
  flex: "none",
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  border: `${vars.size.focus} solid ${vars.color.line2}`,
  selectors: {
    [`${voicePick}[aria-checked='true'] &`]: {
      borderColor: vars.color.fg,
      background: vars.color.fg,
    },
  },
});

export const tag = style({ ...text("small"), color: vars.color.mut });

export const small = style({
  ...text("chip"),
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  background: "transparent",
  color: vars.color.fg,
  cursor: "pointer",
  selectors: {
    '&:hover:not([aria-disabled="true"])': { background: vars.color.s4 },
    "&:focus-visible": focus,
    // aria-disabled keeps the button focusable (its reason can be read) but looks and feels off.
    '&[aria-disabled="true"]': { opacity: vars.opacity.disabled, cursor: "not-allowed" },
  },
});

export const danger = style([
  small,
  { color: vars.color.redText, borderColor: vars.color.redDim },
]);

export const primary = style([
  small,
  {
    background: vars.color.fg,
    color: vars.color.inkFg,
    borderColor: vars.color.fg,
    selectors: { '&:hover:not([aria-disabled="true"])': { background: vars.color.fg } },
  },
]);

/** The file picker's label is the button; its input is visually hidden but keeps the focus ring. */
export const fileLabel = style([
  small,
  {
    display: "inline-flex",
    alignItems: "center",
    selectors: { "&:focus-within": focus },
  },
]);

export const card = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  background: vars.color.terraDim,
});

export const cardTitle = style({
  ...text("body"),
  margin: 0,
  fontWeight: vars.type.label.weight,
  color: vars.color.fg,
});

export const note = style({
  ...text("small"),
  margin: 0,
  color: vars.color.mut,
});

export const refusal = style({
  ...text("small"),
  margin: 0,
  color: vars.color.redText,
});

export const ok = style({ ...text("small"), color: vars.color.greenText });

export const rules = style({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
});

export const rule = style({
  ...text("body"),
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: vars.space.s3,
  color: vars.color.fg,
});

export const fieldset = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: 0,
  padding: vars.space.s4,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  borderRadius: vars.radius.r3,
});

export const legend = style({
  ...text("label"),
  padding: `0 ${vars.space.s2}`,
  color: vars.color.mut,
  textTransform: vars.type.label.transform,
});

export const day = style([
  small,
  {
    minWidth: vars.size.chip,
    padding: `0 ${vars.space.s3}`,
    selectors: {
      "&[aria-pressed='true']": {
        background: vars.color.fg,
        color: vars.color.inkFg,
        borderColor: vars.color.fg,
      },
    },
  },
]);

/** Visually hidden, still focusable (the file input under its label). */
export const hidden = style([ui.srOnly]);

/** From and To side by side, each labelled above, with Add on their baseline. */
export const timeLine = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-end",
  gap: vars.space.s3,
});

/** P08 › What Cindro knows: a kind's lines as quiet paper rows, its button at the row's end. */
export const item = style({
  ...text("body"),
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
  color: vars.color.fg,
  overflowWrap: "anywhere",
});
/** A line being changed: the whole text in sight, its buttons on their own row. */
export const editForm = style({ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const area = style({
  ...text("body"),
  width: "100%",
  minWidth: 0,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  resize: "vertical",
  selectors: { "&:focus-visible": focus },
});
export const buttons = style({ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: vars.space.s2 });
/** An add field takes the row's room; its button sits after it. */
export const grow = style({ flex: "1 1 12rem" });
/** "This will: …": the red paper every confirm that deletes sits on. */
export const confirm = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  background: vars.color.redDim,
  color: vars.color.fg,
});
export const dangerSolid = style([ui.button.dangerSolid]);
/** A kind's heading ("WHAT YOU LIKE"): the uppercase label, as Look's are. */
export const kindTitle = style([label, { margin: 0 }]);
