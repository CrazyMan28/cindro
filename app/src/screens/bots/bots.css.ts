/** Team (S03): the pinned faces row, the chat list with nested subagents, and Hire a bot. */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };
const press = { transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}, opacity ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}` };
/** Desktop pointers only: touch has no hover, so what hides until hover stays shown there. */
const finePointer = "(hover: hover) and (pointer: fine)";

export const srOnly = style({
  position: "absolute",
  width: vars.size.hairline,
  height: vars.size.hairline,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
});

// ── the pinned faces row ─────────────────────────────────────────────────────

export const facesWrap = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });

const edge = vars.size.fadeEdge;

/**
 * The pinned faces: one tab stop, scrolls sideways when there are many (a touch swipe, or a mouse
 * wheel), with a soft fade at an edge that has more beyond it. Room around each face for its glow.
 */
export const faces = style({
  display: "flex",
  gap: vars.space.s5,
  margin: 0,
  padding: vars.space.s3,
  overflowX: "auto",
  overflowY: "hidden",
  scrollbarWidth: "none",
  touchAction: "pan-x",
  selectors: {
    "&[data-fade-start]:not([data-fade-end])": {
      maskImage: `linear-gradient(to right, transparent, black ${edge})`,
      WebkitMaskImage: `linear-gradient(to right, transparent, black ${edge})`,
    },
    "&[data-fade-end]:not([data-fade-start])": {
      maskImage: `linear-gradient(to left, transparent, black ${edge})`,
      WebkitMaskImage: `linear-gradient(to left, transparent, black ${edge})`,
    },
    "&[data-fade-start][data-fade-end]": {
      maskImage: `linear-gradient(to right, transparent, black ${edge}, black calc(100% - ${edge}), transparent)`,
      WebkitMaskImage: `linear-gradient(to right, transparent, black ${edge}, black calc(100% - ${edge}), transparent)`,
    },
  },
});

export const faceItem = style({ flex: "none", touchAction: "pan-x", userSelect: "none", WebkitUserSelect: "none" });

/** The face itself carries hover, press and focus (no tile behind it). */
export const faceArt = style([press, { display: "inline-grid", borderRadius: vars.radius.pill }]);

export const face = style([
  press,
  {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: vars.space.s2,
    padding: 0,
    border: "none",
    background: "transparent",
    color: vars.color.mut,
    font: "inherit",
    fontSize: vars.type.small.size,
    cursor: "pointer",
    touchAction: "pan-x",
    WebkitTouchCallout: "none",
    outline: "none",
    selectors: {
      "&:hover": { color: vars.color.fg },
    },
  },
]);

globalStyle(`${face}:focus-visible ${faceArt}`, focus);
globalStyle(`${face}:active ${faceArt}`, { transform: `scale(${vars.pressScale})` });

export const faceName = style({ maxWidth: vars.size.control, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

/** No pins yet: a dashed slot where the first face will go, with the hint beside it. */
export const slotRow = style({ display: "flex", alignItems: "center", gap: vars.space.s4, padding: vars.space.s3 });

export const slot = style({
  flex: "none",
  display: "grid",
  placeItems: "center",
  width: vars.size.facePin,
  height: vars.size.facePin,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} dashed ${vars.color.controlLine}`,
  color: vars.color.faint,
});

export const hint = style({ margin: 0, fontSize: vars.type.small.size, color: vars.color.mut });

// ── the chat list ────────────────────────────────────────────────────────────

export const list = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, margin: 0, padding: 0, listStyle: "none" });

export const item = style({ listStyle: "none" });

/** A bot's row: face, name and its live line, its time, the ✦ badge and the dot, then the pin. */
export const row = style([
  press,
  {
    display: "flex",
    alignItems: "center",
    gap: vars.space.s2,
    paddingInlineEnd: vars.space.s2,
    borderRadius: vars.radius.r2,
    selectors: {
      "&:hover, &:has(a:focus-visible)": { background: vars.color.s4 },
      "&:has(a:active)": { background: vars.color.s4Hover },
    },
  },
]);

export const open = style({
  flex: 1,
  minWidth: 0,
  display: "grid",
  gridTemplateColumns: "auto 1fr auto",
  alignItems: "center",
  columnGap: vars.space.s4,
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  color: vars.color.fg,
  textDecoration: "none",
  selectors: { "&:focus-visible": focus },
});

export const who = style({ display: "flex", flexDirection: "column", minWidth: 0 });

export const name = style({ fontSize: vars.type.body.size, lineHeight: vars.type.body.line, fontWeight: vars.weight.medium, color: vars.color.fg });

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

export const time = style({
  fontSize: vars.type.tiny.size,
  lineHeight: vars.type.tiny.line,
  fontVariantNumeric: vars.type.timer.numeric,
  color: vars.color.mut,
  whiteSpace: "nowrap",
});

/** The needs-you dot (terracotta: needs you, BRIEF §1). */
export const needs = style({ width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.terra });

export const badge = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  minHeight: vars.size.badge,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.blueDim,
  color: vars.color.blueText,
  fontSize: vars.type.small.size,
  fontVariantNumeric: vars.type.timer.numeric,
  whiteSpace: "nowrap",
});

/** Pinned is ink with a filled pin; unpinned is a faint outline, shown on desktop only on hover or focus. */
export const pin = style([
  press,
  {
    flex: "none",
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
      "&:hover:not(:disabled)": { background: vars.color.s4Hover, color: vars.color.fg },
      "&[data-pinned]": { color: vars.color.fg },
      "&:active:not(:disabled)": { transform: `scale(${vars.pressScale})` },
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" },
      "&:focus-visible": focus,
    },
    "@media": {
      [finePointer]: {
        selectors: { [`${row}:not(:hover):not(:focus-within) &:not([data-pinned])`]: { opacity: 0 } },
      },
    },
  },
]);

/** Subagents hang under their parent: their text lines up with the parent's name, ✦ in the gutter. */
export const subs = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  margin: 0,
  padding: 0,
  paddingInlineStart: `calc(${vars.space.s3} + ${vars.size.faceRow} + ${vars.space.s4})`,
  listStyle: "none",
});

globalStyle(`${subs} ${subs}`, { paddingInlineStart: vars.space.s7 });

export const sub = style([
  press,
  {
    display: "grid",
    gridTemplateColumns: "auto 1fr auto",
    alignItems: "center",
    columnGap: vars.space.s3,
    marginInlineStart: `calc(-1 * (${vars.size.spark} + ${vars.space.s3}))`,
    padding: `${vars.space.s1} ${vars.space.s3} ${vars.space.s1} 0`,
    borderRadius: vars.radius.r1,
    fontSize: vars.type.small.size,
    lineHeight: vars.type.small.line,
    color: vars.color.mut,
    textDecoration: "none",
    selectors: {
      "&:hover": { background: vars.color.s4, color: vars.color.fg },
      "&:active": { background: vars.color.s4Hover },
      "&:focus-visible": focus,
    },
  },
]);

export const subTitle = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

export const spark = style({ display: "inline-grid", color: vars.color.blueText });

/** Helpers whose bot this app doesn't know: their own group after the bots, under a divider. */
export const groupHead = style({
  marginTop: vars.space.s4,
  paddingTop: vars.space.s4,
  paddingInlineStart: vars.space.s3,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const groupTitle = style({
  margin: `0 0 ${vars.space.s2}`,
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  lineHeight: vars.type.label.line,
  textTransform: vars.type.label.transform,
  color: vars.color.mut,
});

/** Hire a bot: a row like the bots', with a ghost face where a face would be. */
export const hire = style([
  press,
  {
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    alignItems: "center",
    columnGap: vars.space.s4,
    width: "100%",
    padding: vars.space.s3,
    border: "none",
    borderRadius: vars.radius.r2,
    background: "transparent",
    color: vars.color.fg,
    font: "inherit",
    textAlign: "start",
    cursor: "pointer",
    selectors: {
      "&:hover": { background: vars.color.s4 },
      "&:active": { background: vars.color.s4Hover, transform: `translateY(${vars.size.hairline})` },
      "&:disabled": { cursor: "progress" },
      "&:focus-visible": focus,
    },
  },
]);

export const ghost = style({
  width: vars.size.faceRow,
  height: vars.size.faceRow,
  borderRadius: vars.radius.pill,
  border: `${vars.size.dotLine} dashed ${vars.color.controlLine}`,
});

export const hireName = style({ fontSize: vars.type.body.size, lineHeight: vars.type.body.line, fontWeight: vars.weight.medium, color: vars.color.fg });

/** A refused pin change: an error (red), never terracotta (needs you). */
export const alert = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: vars.space.s4,
  margin: 0,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  fontSize: vars.type.small.size,
  color: vars.color.redText,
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
