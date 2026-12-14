/** Home (S02): the rows inside Needs you, Happening now and Coming up, and the setup tray. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const list = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, margin: 0, padding: 0, listStyle: "none" });

/** One row: what it is on the left, when or how on the right. */
export const row = style({
  display: "grid",
  gridTemplateColumns: "1fr auto",
  alignItems: "baseline",
  columnGap: vars.space.s4,
  rowGap: vars.space.s1,
  width: "100%",
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  font: "inherit",
  textAlign: "start",
});

export const action = style([
  row,
  {
    cursor: "pointer",
    transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
    selectors: {
      "&:hover": { background: vars.color.s2 },
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
    },
  },
]);

export const title = style({ fontSize: vars.type.body.size, lineHeight: vars.type.body.line, color: vars.color.fg });

export const meta = style({ fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut, whiteSpace: "nowrap" });

/** A row's second line: the status of live work, or what kind of ask it is. */
export const sub = style({ gridColumn: "1 / -1", fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });

/** Needs you's kind tag: terracotta, the colour of waiting on you. */
export const kind = style({ fontSize: vars.type.small.size, color: vars.color.terraText, whiteSpace: "nowrap" });

export const when = style([meta, { fontVariantNumeric: vars.type.timer.numeric }]);

export const summary = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s4, flexWrap: "wrap" });

/** The quiet "Finish setting up · N left" tray (BRIEF §3 Setup chat). */
export const tray = style({
  alignSelf: "flex-start",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.terraDim,
  color: vars.color.terraText,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:active": { transform: `scale(${vars.pressScale})` }, "&:focus-visible": focus },
});

export const fresh = style({ margin: 0, fontSize: vars.type.small.size, color: vars.color.mut });

export const dot = style({
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.faint,
  selectors: { '&[data-online="true"]': { background: vars.semantic.verified } },
});

export const device = style({ display: "flex", alignItems: "center", gap: vars.space.s3, fontSize: vars.type.small.size, color: vars.color.fg });

/** One part of the activity rail: its label, then its rows. */
export const railPart = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });

/** L03: pinned live cards, side by side as the width allows. */
export const pinned = style({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 18rem), 1fr))",
  gap: vars.space.s4,
  alignItems: "start",
});
