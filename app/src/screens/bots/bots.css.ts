/** Team (S03): the pinned faces row, the chat list with nested subagents, and Hire a bot. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };
const press = { transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}` };

/** The pinned faces: one tab stop, scrolls sideways when there are many. */
export const faces = style({
  display: "flex",
  gap: vars.space.s5,
  margin: 0,
  padding: `${vars.space.s2} 0`,
  overflowX: "auto",
  listStyle: "none",
  scrollbarWidth: "none",
});

export const faceItem = style({ flex: "none", listStyle: "none" });

export const face = style([
  press,
  {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: vars.space.s2,
    padding: vars.space.s2,
    border: "none",
    borderRadius: vars.radius.tile,
    background: "transparent",
    color: vars.color.mut,
    font: "inherit",
    fontSize: vars.type.small.size,
    cursor: "grab",
    touchAction: "pan-y",
    selectors: {
      "&:hover": { background: vars.color.s3, color: vars.color.fg },
      "&:active": { cursor: "grabbing" },
      "&:focus-visible": focus,
    },
  },
]);

export const hint = style({ margin: 0, fontSize: vars.type.small.size, color: vars.color.mut });

export const list = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, margin: 0, padding: 0, listStyle: "none" });

export const item = style({ listStyle: "none" });

/** A bot's row: face, then name and its live line, then the ✦ badge and the pin. */
export const row = style({ display: "flex", alignItems: "center", gap: vars.space.s2, borderRadius: vars.radius.r2 });

export const open = style([
  press,
  {
    flex: 1,
    minWidth: 0,
    display: "grid",
    gridTemplateColumns: "auto 1fr auto",
    alignItems: "center",
    columnGap: vars.space.s4,
    padding: `${vars.space.s3} ${vars.space.s3}`,
    borderRadius: vars.radius.r2,
    color: vars.color.fg,
    textDecoration: "none",
    selectors: {
      "&:hover": { background: vars.color.s3 },
      "&:focus-visible": focus,
    },
  },
]);

export const who = style({ display: "flex", flexDirection: "column", minWidth: 0 });

export const name = style({ fontSize: vars.type.body.size, lineHeight: vars.type.body.line, color: vars.color.fg });

export const line = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
  selectors: { '&[data-needs="true"]': { color: vars.color.terraText } },
});

export const tail = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });

/** The amber dot: this bot is waiting on you. */
export const needs = style({ width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.terra });

export const badge = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.badge,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.blueDim,
  color: vars.color.blueText,
  fontSize: vars.type.small.size,
  fontVariantNumeric: vars.type.timer.numeric,
  whiteSpace: "nowrap",
});

export const pin = style([
  press,
  {
    display: "grid",
    placeItems: "center",
    width: vars.size.control,
    height: vars.size.control,
    border: "none",
    borderRadius: vars.radius.pill,
    background: "transparent",
    color: vars.color.faint,
    cursor: "pointer",
    selectors: {
      "&:hover": { background: vars.color.s3, color: vars.color.fg },
      '&[aria-pressed="true"]': { color: vars.color.terraText },
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
    },
  },
]);

/** Subagents sit under their parent, indented to the parent's name. */
export const subs = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  margin: 0,
  padding: 0,
  paddingInlineStart: vars.space.s9,
  listStyle: "none",
});

export const sub = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

export const spark = style({ color: vars.color.blueText });

export const hire = style([
  press,
  {
    display: "flex",
    alignItems: "center",
    gap: vars.space.s4,
    width: "100%",
    padding: vars.space.s3,
    border: `${vars.size.hairline} dashed ${vars.color.line2}`,
    borderRadius: vars.radius.r2,
    background: "transparent",
    color: vars.color.mut,
    font: "inherit",
    fontSize: vars.type.body.size,
    cursor: "pointer",
    selectors: {
      "&:hover": { background: vars.color.s3, color: vars.color.fg },
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
    },
  },
]);

export const plus = style({
  display: "grid",
  placeItems: "center",
  width: vars.size.faceRow,
  height: vars.size.faceRow,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} dashed ${vars.color.line2}`,
});

export const alert = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s4,
  margin: 0,
  fontSize: vars.type.small.size,
  color: vars.color.terraText,
});

export const retry = style({
  border: "none",
  padding: 0,
  background: "transparent",
  color: vars.color.fg,
  font: "inherit",
  textDecoration: "underline",
  cursor: "pointer",
  selectors: { "&:focus-visible": focus },
});
