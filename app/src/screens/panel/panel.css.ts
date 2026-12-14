/**
 * S08: the bot panel in B+ "Paper plus". The side slot is quiet paper; each part is a small titled
 * group, not a settings list. Blue is live, amber waits on you, green is done (BRIEF §1).
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

const focusRing = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;

export const panel = style({ display: "flex", flexDirection: "column", gap: vars.space.s6, padding: vars.space.s7, minHeight: 0 });

export const head = style({ display: "grid", gridTemplateColumns: "auto 1fr", alignItems: "center", columnGap: vars.space.s5, rowGap: vars.space.s2 });
export const faceButton = style({
  gridRow: "span 3",
  padding: 0,
  border: "none",
  background: "transparent",
  borderRadius: vars.radius.pill,
  cursor: "pointer",
  selectors: { "&:focus-visible": focusRing, "&:active": { transform: `scale(${vars.pressScale})` } },
});
export const name = style({ margin: 0, color: vars.color.fg, fontFamily: vars.font.serif, fontSize: vars.type.h2.size, lineHeight: vars.type.h2.line, overflowWrap: "anywhere" });
export const role = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const line = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
export const pin = style([
  ui.button.secondary,
  {
    justifySelf: "start",
    selectors: { '&[aria-pressed="true"]': { background: vars.color.fg, color: vars.color.inkFg } },
  },
]);

export const tabs = style({
  display: "flex",
  gap: vars.space.s2,
  padding: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s2,
});
export const tab = style({
  flex: 1,
  minHeight: vars.size.control,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  color: vars.color.mut,
  font: "inherit",
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[aria-selected="true"]': { background: vars.color.s1, color: vars.color.fg, boxShadow: vars.elevation.e1.shadow },
    "&:focus-visible": focusRing,
  },
});

export const body = style({ display: "flex", flexDirection: "column", gap: vars.space.s6, minHeight: 0 });

export const group = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, margin: 0 });
export const groupTitle = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size, fontWeight: vars.type.chip.weight, letterSpacing: vars.type.chip.tracking });
export const list = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const row = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  color: vars.color.text,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
});
export const rowMain = style({ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: vars.space.s1, overflowWrap: "anywhere" });
export const rowSub = style({ color: vars.color.mut, fontSize: vars.type.chip.size });

/** A whole-row button (a suggestion, a folder, a file). */
export const rowButton = style({
  flex: 1,
  minWidth: 0,
  minHeight: vars.size.control,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: 0,
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  textAlign: "start",
  cursor: "pointer",
  overflowWrap: "anywhere",
  selectors: { "&:focus-visible": focusRing },
});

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
export const iconOnly = style({
  flex: "none",
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.chip,
  height: vars.size.chip,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  cursor: "pointer",
  selectors: { "&:hover": { background: vars.color.s4 }, "&:focus-visible": focusRing },
});

export const computer = style({
  margin: 0,
  width: "100%",
  maxWidth: vars.size.computerThumb,
  aspectRatio: "16 / 10",
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-end",
  gap: vars.space.s1,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  selectors: {
    '&[data-state="awake"]': { borderColor: vars.color.line2, background: vars.color.s1 },
    '&[data-state="working"]': { borderColor: vars.color.blueDim, background: vars.color.s1 },
  },
});
export const computerState = style({ margin: 0, color: vars.color.fg, fontWeight: vars.weight.semibold });

export const quiet = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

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
/** A list's own actions, under it and lined up with its rows (P08 review m2). */
export const actions = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center" });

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
  zIndex: 1,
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
export const crumb = style({
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s2}`,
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

/** The compact bottom sheet: two heights (DESIGN §6.6); the attribute outranks the shell sheet's cap. */
export const sheetDetent = style({
  transition: `height ${vars.duration.card} ${vars.curve.out}, max-height ${vars.duration.card} ${vars.curve.out}`,
  selectors: {
    '&[data-detent="half"]': { height: "50dvh", maxHeight: "50dvh" },
    '&[data-detent="full"]': { height: "92dvh", maxHeight: "92dvh" },
  },
});
export const grabber = style({
  alignSelf: "center",
  width: vars.size.handleW,
  height: vars.size.handleH,
  padding: 0,
  border: "none",
  borderRadius: vars.radius.pill,
  background: vars.color.line2,
  cursor: "grab",
  touchAction: "none",
  selectors: { "&:focus-visible": focusRing },
});
