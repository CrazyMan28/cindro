/**
 * S08: the bot panel in B+ "Paper plus". The side slot is quiet paper; each part is a small titled
 * group (a label kicker over one paper card of rows), not a settings list. Blue is live, amber
 * waits on you, green is done (BRIEF §1). Every control is at least the 44 px target (DESIGN §4.3).
 */
import { createVar, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";
import * as ui from "../../ui/ui.css";

const focusRing = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;

/** What the panel sits on (the page, or a sheet's paper), and its side padding: the sticky tabs bar covers both. */
const surface = createVar();
const gutter = createVar();

export const panel = style({
  vars: { [surface]: vars.color.bg, [gutter]: vars.space.s7 },
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s6,
  padding: vars.space.s7,
  minHeight: 0,
});

export const head = style({ display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", columnGap: vars.space.s5, rowGap: vars.space.s1 });
export const faceButton = style({
  gridRow: "1 / span 3",
  padding: 0,
  border: "none",
  background: "transparent",
  borderRadius: vars.radius.pill,
  cursor: "pointer",
  selectors: { "&:focus-visible": focusRing, "&:active": { transform: `scale(${vars.pressScale})` } },
});
/** The serif title style at its own weight (Instrument Serif has one), never a faux bold. */
export const name = style({
  gridColumn: "2",
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
  letterSpacing: vars.type.title.tracking,
  overflowWrap: "anywhere",
  selectors: { "&:focus-visible": focusRing },
});
export const role = style({ gridColumn: "2 / span 2", margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const line = style({ gridColumn: "2 / span 2", margin: 0, color: vars.color.text, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
/** Pin (and a sheet's Close) at the top right, on the name's line. */
export const headTools = style({ gridColumn: "3", gridRow: "1", alignSelf: "start", display: "flex", alignItems: "center", gap: vars.space.s3 });
export const pin = style([
  ui.button.secondary,
  {
    selectors: {
      '&[data-pinned="true"]': { background: vars.color.fg, color: vars.color.inkFg },
      // Pinned and hovered keeps the ink pill (at least 4.5:1), lifted a little.
      '&[data-pinned="true"]:hover': { background: vars.color.softFg, color: vars.color.inkFg },
    },
  },
]);

/** The tabs stay put while the tab's body scrolls under them. */
export const tabsBar = style({
  position: "sticky",
  top: 0,
  zIndex: Z.float,
  marginInline: `calc(${gutter} * -1)`,
  paddingInline: gutter,
  paddingBlock: vars.space.s2,
  background: surface,
});
export const tabs = style({
  display: "flex",
  gap: vars.space.s2,
  padding: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s2,
});
export const tab = style({
  position: "relative",
  isolation: "isolate",
  // Each label stays on one line ("How it works" in the 276 px side slot); the longer one takes more.
  flex: "1 1 auto",
  whiteSpace: "nowrap",
  paddingInline: vars.space.s2,
  minHeight: vars.size.control,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  color: vars.color.mut,
  font: "inherit",
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  cursor: "pointer",
  transition: `color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[aria-selected="true"]': { color: vars.color.fg },
    "&:focus-visible": focusRing,
  },
});
/** The chosen tab's pill: one element that glides between tabs. */
export const tabPill = style({
  position: "absolute",
  inset: 0,
  zIndex: Z.under,
  borderRadius: vars.radius.pill,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
});
export const tabText = style({ position: "relative" });

/** One grid cell: while the tab changes, the leaving body and the coming one overlap in it. */
export const tabPanel = style({ display: "grid", minHeight: 0, borderRadius: vars.radius.r2, selectors: { "&:focus-visible": focusRing } });
export const body = style({ gridArea: "1 / 1", display: "flex", flexDirection: "column", gap: vars.space.s6, minHeight: 0, minWidth: 0 });

export const group = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, margin: 0 });
export const groupHead = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s3, minHeight: vars.size.control });
/** A section kicker: the label style (DESIGN §4.2). */
export const groupTitle = style({
  margin: 0,
  color: vars.color.mut,
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  lineHeight: vars.type.label.line,
  textTransform: vars.type.label.transform,
});

/** One paper card of rows, hairlines between them. */
export const list = style({
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  overflow: "hidden",
});
/** Separate cards (suggestions: each is a one-tap send). */
export const cards = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const row = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  color: vars.color.text,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  selectors: { "& + &": { borderTop: `${vars.size.hairline} solid ${vars.color.line}` } },
});
/** A suggestion's own card. */
export const card = style([row, { borderRadius: vars.radius.r2, background: vars.color.s1, border: `${vars.size.hairline} solid ${vars.color.line}` }]);
/** A row with a state chip and an action: the label has the first line, chip and action the next. */
export const rowStack = style([row, { flexWrap: "wrap", rowGap: vars.space.s2, paddingBlock: vars.space.s3 }]);
export const rowMain = style({ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: vars.space.s1, overflowWrap: "anywhere" });
export const rowLabel = style([rowMain, { flexBasis: "100%" }]);
export const rowSub = style({ color: vars.color.mut, fontSize: vars.type.chip.size });
/** A row's action at the end of its second line. */
export const rowAction = style([ui.button.secondary, { marginInlineStart: "auto" }]);

/** A whole-row button (a suggestion, a folder). */
export const rowButton = style({
  flex: 1,
  minWidth: 0,
  minHeight: vars.size.control,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: 0,
  border: "none",
  borderRadius: vars.radius.r1,
  background: "transparent",
  color: "inherit",
  font: "inherit",
  textAlign: "start",
  cursor: "pointer",
  overflowWrap: "anywhere",
  selectors: { "&:focus-visible": focusRing },
});
export const glyph = style({ flex: "none", color: vars.color.mut });
export const chevron = style({ flex: "none", color: vars.color.mut });

export const chip = style({
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  height: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.mut,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  whiteSpace: "nowrap",
  selectors: {
    '&[data-tone="live"]': { background: vars.color.blueDim, color: vars.color.blueText },
    '&[data-tone="needs"]': { background: vars.color.amberDim, color: vars.color.amberText },
    '&[data-tone="good"]': { background: vars.color.greenDim, color: vars.color.greenText },
    '&[data-tone="bad"]': { background: vars.color.redDim, color: vars.color.redText },
  },
});

export const small = style([ui.button.secondary]);
export const primary = style([ui.button.primary]);
/** A group's own action in its title row: quiet, but a full target. */
export const quietAction = style([ui.button.secondary, { flex: "none" }]);
export const iconOnly = style({
  flex: "none",
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  cursor: "pointer",
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:focus-visible": focusRing,
    "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" },
  },
});

/** The computer, one line until L01's stream: a glyph, its name and hint, its state chip. */
export const computer = style([row, { margin: 0, borderRadius: vars.radius.r2, background: vars.color.s1, border: `${vars.size.hairline} solid ${vars.color.line}` }]);
export const computerName = style({ color: vars.color.fg, fontWeight: vars.weight.medium });

export const nowLine = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const quiet = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const inline = style({ margin: 0, display: "flex", alignItems: "center", gap: vars.space.s3, color: vars.color.text, fontSize: vars.type.small.size });

export const field = style({
  width: "100%",
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  background: vars.color.s1,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  selectors: { "&:focus-visible": focusRing },
});
export const area = style([field, { resize: "vertical", lineHeight: vars.type.small.line }]);
export const formRow = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3, justifyContent: "flex-end", position: "relative" });

export const menu = style({
  position: "absolute",
  right: 0,
  top: "100%",
  marginTop: vars.space.s2,
  display: "flex",
  flexDirection: "column",
  padding: vars.space.s2,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  boxShadow: vars.elevation.e3.shadow,
  transformOrigin: "top right",
  zIndex: Z.float,
});
export const menuItem = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  border: "none",
  borderRadius: vars.radius.r2,
  background: "transparent",
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  textAlign: "start",
  cursor: "pointer",
  selectors: { "&:hover, &:focus-visible": { background: vars.color.s3, outline: "none" } },
});

export const crumbs = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s1, color: vars.color.mut, fontSize: vars.type.small.size });
export const crumbStep = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s1 });
export const crumb = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s3}`,
  border: "none",
  borderRadius: vars.radius.r1,
  background: "transparent",
  color: vars.color.blueText,
  font: "inherit",
  cursor: "pointer",
  selectors: { "&:focus-visible": focusRing, '&[aria-current="location"]': { color: vars.color.fg, cursor: "default" } },
});
export const hiddenInput = style({ position: "absolute", width: vars.size.hairline, height: vars.size.hairline, opacity: 0, overflow: "hidden" });

export const empty = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s3,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} dashed ${vars.color.line2}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
});
export const emptyTitle = style({ margin: 0, color: vars.color.text, fontWeight: vars.weight.medium });

export const noteBody = style({ margin: 0, color: vars.color.text, whiteSpace: "pre-wrap", overflowWrap: "anywhere" });
export const noteTitle = style({ margin: 0, color: vars.color.fg, fontWeight: vars.weight.semibold });

/** The team column (large windows, a bot's page): who else you can switch to. */
export const team = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, padding: vars.space.s5 });
export const teamLink = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r2,
  color: vars.color.text,
  textDecoration: "none",
  selectors: {
    "&:hover": { background: vars.color.s2 },
    '&[aria-current="page"]': { background: vars.color.s1, color: vars.color.fg, boxShadow: vars.elevation.e1.shadow },
    "&:focus-visible": focusRing,
  },
});
export const teamText = style({ minWidth: 0, display: "flex", flexDirection: "column" });
export const teamName = style({ fontWeight: vars.weight.medium, fontSize: vars.type.small.size });
export const teamLine = style({ color: vars.color.mut, fontSize: vars.type.chip.size, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

/** The side sheet (medium): the panel on the sheet's paper. */
export const sheetSide = style({ vars: { [surface]: vars.color.s1, [gutter]: vars.space.s7 } });

/**
 * The compact bottom sheet: always 92% tall, moved down to show half (DESIGN §6.6) with the
 * independent `translate`, so the rise and a drag (motion's transform) compose with it. It draws
 * its own handle (the grab button), not the shell sheet's.
 */
export const sheetDetent = style({
  vars: { [surface]: vars.color.s1, [gutter]: vars.space.s6 },
  height: vars.viewport.detentFull,
  maxHeight: vars.viewport.detentFull,
  translate: "0 0",
  transition: `translate ${vars.duration.card} ${vars.curve.out}`,
  selectors: {
    "&::before": { display: "none" },
    '&[data-detent="half"]': { translate: `0 ${vars.viewport.detentDrop}` },
  },
});
/** The handle: a full-size target that draws the small B+ bar. */
export const grabber = style({
  flex: "none",
  alignSelf: "center",
  display: "grid",
  placeItems: "center",
  width: vars.size.handleHit,
  height: vars.size.handleHit,
  marginBlock: `calc(${vars.space.s3} * -1)`,
  padding: 0,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  cursor: "grab",
  touchAction: "none",
  selectors: {
    "&::after": { content: "", width: vars.size.handleW, height: vars.size.handleH, borderRadius: vars.radius.pill, background: vars.color.line2 },
    "&:focus-visible": focusRing,
  },
});
