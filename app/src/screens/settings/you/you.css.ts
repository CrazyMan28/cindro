/**
 * Settings › You (P01): one paper card per section, a short first view, controls in a calm
 * column. Every control is a 44 px target with the shared press feedback and a 3:1 edge; field
 * names sit above their field; questions are sentences, not capitals.
 */
import { keyframes, style } from "@vanilla-extract/css";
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
  // A fix or a search lands here by focus: the ring shows where it went (review fix).
  selectors: { "&:focus-visible, &:focus": focus },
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

/** A short field name (one or two words), set as a label. */
export const label = style({
  ...text("label"),
  color: vars.color.mut,
  textTransform: vars.type.label.transform,
});

/** A question that names a choice, set as a sentence. */
export const question = style({
  ...text("small"),
  margin: 0,
  color: vars.color.fg,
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
  selectors: {
    "&:focus-visible": focus,
    "&::-webkit-calendar-picker-indicator:focus-visible": focus,
  },
});

/** The voice list: one row per voice, the choice on the first line and its actions under it. */
export const voices = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
});

export const voice = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  columnGap: vars.space.s2,
  rowGap: vars.space.s1,
  padding: vars.space.s1,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:has([aria-checked='true'])": { background: vars.color.s4 },
  },
});

/** Your own voice: its actions get their own line, so its name is never cut short. */
export const voiceMine = style([voice, { gridTemplateColumns: "minmax(0, 1fr)" }]);

/** The actions under your own voice, from the left edge of its name. */
export const actions = style({
  display: "flex",
  flexWrap: "wrap",
  gap: vars.space.s2,
  paddingLeft: vars.space.s7,
});

/** A whole-row block under a voice: the remove ask, the set-up card, a refusal. */
export const rowBlock = style({ gridColumn: "1 / -1" });

export const voiceName = style({
  minWidth: 0,
  overflowWrap: "anywhere",
});

export const voicePick = style([
  ui.pressFeedback,
  {
    ...text("body"),
    display: "flex",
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
  },
]);

/** The radio ring: a 3:1 edge, an ink centre when chosen (state is never only colour). */
export const dot = style({
  flex: "none",
  display: "grid",
  placeItems: "center",
  width: vars.size.check,
  height: vars.size.check,
  borderRadius: vars.radius.pill,
  border: `${vars.size.focus} solid ${vars.color.controlLine}`,
  selectors: {
    "&::after": {
      content: "",
      width: vars.size.dot,
      height: vars.size.dot,
      borderRadius: vars.radius.pill,
      background: "transparent",
    },
    [`${voicePick}[aria-checked='true'] &`]: { borderColor: vars.color.fg },
    [`${voicePick}[aria-checked='true'] &::after`]: { background: vars.color.fg },
  },
});

export const tag = style({ ...text("small"), color: vars.color.mut });

/** A compact action (Listen, Rename, Remove, a day): a 44 px target with a 3:1 edge. */
export const small = style([
  ui.pressFeedback,
  {
    ...text("chip"),
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: vars.size.control,
    minWidth: vars.size.control,
    padding: `0 ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
    background: "transparent",
    color: vars.color.fg,
    cursor: "pointer",
    selectors: {
      "&:hover:not(:disabled)": { background: vars.color.s4 },
      "&[aria-pressed='true']": { background: vars.color.s4 },
    },
  },
]);

/** The file picker's label is the button; its input is visually hidden but keeps the focus ring. */
export const fileLabel = style([
  small,
  {
    alignSelf: "flex-start",
    selectors: { "&:focus-within": focus },
  },
]);

/** An inline "This will: …" ask or the set-up card: its own block, never over the row. */
export const ask = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  background: vars.color.redDim,
});

export const card = style([ask, { background: vars.color.terraDim }]);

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

/** A status line ("Focus · you turned it on · until 10:42"). */
export const status = style([note, { color: vars.color.fg }]);

const nudge = keyframes({
  "0%": { transform: "translateX(0)" },
  "33%": { transform: `translateX(calc(-1 * ${vars.size.focus}))` },
  "66%": { transform: `translateX(${vars.size.focus})` },
  "100%": { transform: "translateX(0)" },
});

/** A refusal right under what failed, with one next step; it nudges once as it arrives (MOTION §3.11). */
export const refusal = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s3,
  animation: `${nudge} ${vars.duration.tap} ${vars.curve.out} 1`,
});

export const refusalText = style({
  ...text("small"),
  margin: 0,
  color: vars.color.redText,
});

const fadeOut = keyframes({ from: { opacity: 1 }, to: { opacity: 0 } });

/** "Saved" says so, then fades once the moment has passed. */
export const ok = style({
  ...text("small"),
  color: vars.color.greenText,
  animation: `${fadeOut} ${vars.duration.fade} ${vars.curve.ease} ${vars.duration.copied} forwards`,
});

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

/** A time range never breaks in the middle. */
export const nowrap = style({ whiteSpace: "nowrap" });

export const fieldset = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  margin: 0,
  padding: vars.space.s4,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  borderRadius: vars.radius.r3,
});

export const legend = style({
  ...text("label"),
  padding: `0 ${vars.space.s2}`,
  color: vars.color.mut,
  textTransform: vars.type.label.transform,
});

/** The seven days as one even row of 44 px chips. */
export const dayGrid = style({
  display: "grid",
  gridTemplateColumns: `repeat(7, minmax(${vars.size.control}, 1fr))`,
  gap: vars.space.s1,
  overflowX: "auto",
});

export const day = style([
  small,
  {
    padding: 0,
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

/** From and To side by side, each labelled above. */
export const timeLine = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-end",
  gap: vars.space.s3,
});

/** The section's own small actions under its content (Add a time, New mode, Say it instead). */
export const foot = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s2,
});

/** The "More about you" fold's switch. */
export const moreButton = style({ alignSelf: "flex-start" });
