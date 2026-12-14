/** Settings in the Cindro sheet (S12): tiles with summaries, search, the panel and its rows. */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

const text = (t: keyof typeof vars.type) => ({
  fontFamily: vars.type[t].family,
  fontSize: vars.type[t].size,
  fontWeight: vars.type[t].weight,
  lineHeight: vars.type[t].line,
  letterSpacing: vars.type[t].tracking,
});

const focusRing = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

/** Skeletons show only after `skeletonDelay` (MOTION §4): a fast answer never flashes one. */
const appear = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

export const tiles = style({ display: "grid", gridTemplateColumns: "1fr 1fr", gap: vars.space.s3 });

/** F09's tile: the current one is lifted paper (s1, control edge, e1), hover s4, a press shrinks. */
export const tile = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s1,
  minHeight: vars.size.control,
  padding: `${vars.space.s4} ${vars.space.s5}`,
  borderRadius: vars.radius.tile,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}, box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&[aria-current='true']": { background: vars.color.s1, borderColor: vars.color.controlLine, boxShadow: vars.elevation.e1.shadow },
    // P06: a tile whose panel has something that needs a look (Safety's problems).
    "&[data-alert='true']": { borderColor: vars.color.terraText },
    "&:focus-visible": focusRing,
  },
});

export const tileTitle = style(text("title"));

export const tileSummary = style({
  ...text("small"),
  color: vars.color.mut,
  selectors: {
    // P03: a summary that says something needs you (to set up, to sign in again, to OK) reads in terracotta.
    "&[data-tone='needs']": { color: vars.color.terraText },
    "&[data-tone='wait']": { color: vars.color.amberText },
    // P06: Safety's problems also read a weight up, with the tile's terra border.
    "[data-alert='true'] > &": { fontWeight: vars.weight.medium },
  },
});

/** A quiet bar the height of the line it stands for, while Core hasn't said: never a made-up value. */
export const summaryWait = style([ui.skeletonBarLast, { display: "block", height: `calc(${vars.type.small.size} * ${vars.type.small.line})` }]);

/** The bar's own fade-in, after the delay; its shimmer runs on the inner bar. */
export const summaryWaitIn = style({
  display: "block",
  width: "100%",
  opacity: 0,
  animation: `${appear} ${vars.duration.fade} ${vars.curve.out} ${vars.duration.skeletonDelay} forwards`,
});

export const searchWrap = style({ position: "relative", display: "flex", alignItems: "center" });

export const search = style({
  ...text("body"),
  width: "100%",
  minHeight: vars.size.control,
  padding: `0 ${vars.size.control} 0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s2,
  color: vars.color.fg,
  selectors: {
    "&::placeholder": { color: vars.color.mut },
    "&::-webkit-search-cancel-button": { display: "none" },
    "&:focus-visible": focusRing,
  },
});

/** Clears the search: a 44 px target over a quiet glyph (the native one is hidden). */
export const clear = style({
  position: "absolute",
  right: 0,
  top: 0,
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.control,
  height: vars.size.control,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  color: vars.color.mut,
  cursor: "pointer",
  selectors: { "&:hover": { color: vars.color.fg }, "&:focus-visible": focusRing },
});

export const panel = style({ display: "flex", flexDirection: "column", gap: vars.space.s4 });

/** The rows' grouped surface (BRIEF §5: rows you can see are pressable, not bare words). */
export const rows = style({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  borderRadius: vars.radius.tile,
  border: `${vars.size.hairline} solid ${vars.elevation.e1.border}`,
  background: vars.elevation.e1.bg,
  overflow: "hidden",
});

/**
 * Connected's items as small tiles (BRIEF §3): each its own paper, terracotta-edged while its
 * setup step is open.
 */
export const rowTiles = style({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: vars.space.s3,
});

export const rowTileItem = style({
  display: "flex",
  borderRadius: vars.radius.tile,
  border: `${vars.size.hairline} solid ${vars.elevation.e1.border}`,
  background: vars.elevation.e1.bg,
  overflow: "hidden",
  selectors: { "&:has([data-tone='needs'])": { borderColor: vars.color.terra } },
});

export const rowItem = style({
  selectors: { "& + &": { borderTop: `${vars.size.hairline} solid ${vars.color.line}` } },
});

export const row = style({
  ...text("body"),
  display: "flex",
  alignItems: "center",
  gap: vars.space.s5,
  width: "100%",
  minHeight: vars.size.control,
  padding: `${vars.space.s4} ${vars.space.s5}`,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": { ...focusRing, outlineOffset: `calc(-1 * ${vars.size.focus} - ${vars.size.focusGap})` },
  },
});

export const rowIcon = style({ flex: "none", color: vars.color.mut });

export const rowText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0, flex: 1 });

export const rowLine = style({ ...text("small"), color: vars.color.mut });

/** An open setup step on its row: "Set up" on a terra pill (it needs you). */
export const setUp = style({
  ...text("small"),
  flex: "none",
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.terraDim,
  color: vars.color.terraText,
  fontWeight: vars.weight.medium,
});

/** Where the row goes: a chevron opens a place; a bubble hands off to Cindro's chat. */
export const rowGo = style({ flex: "none", color: vars.color.mut });

/**
 * A row drawn as one of Connected's tiles: its glyph, "Set up" and where it goes on top, its
 * name and line under them, across the tile.
 */
export const tileRow = style([
  row,
  {
    display: "grid",
    gridTemplateColumns: "auto 1fr auto",
    gridTemplateAreas: '"icon pill go" "text text text"',
    alignItems: "center",
    alignContent: "start",
    rowGap: vars.space.s3,
    columnGap: vars.space.s3,
    height: "100%",
  },
]);

globalStyle(`${tileRow} > ${rowIcon}`, { gridArea: "icon" });
globalStyle(`${tileRow} > ${rowText}`, { gridArea: "text" });
globalStyle(`${tileRow} > ${setUp}`, { gridArea: "pill", justifySelf: "start" });
globalStyle(`${tileRow} > ${rowGo}`, { gridArea: "go" });

/** A search hit's tile, after its label. */
export const rowTile = style({ ...text("small"), marginLeft: "auto", color: vars.color.mut });

export const hitCount = style({ ...text("small"), margin: 0, color: vars.color.mut });

/** The computer switch's row: the switch, one live note, and the note's one fix. */
export const toggleItem = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: `${vars.space.s3} ${vars.space.s5}`,
});

/** The live note under a switch: quiet for a no, amber for a run-out, red only for a failure. */
export const status = style({
  ...text("small"),
  margin: 0,
  display: "flex",
  flexDirection: "column",
  color: vars.color.mut,
  selectors: {
    "&:empty": { display: "none" },
    "&[data-tone='needs']": { color: vars.color.terraText },
    "&[data-tone='ran_out']": { color: vars.color.amberText },
    "&[data-tone='failed']": { color: vars.color.redText },
  },
});

export const noteLine = style({ display: "block" });

export const pinForm = style({ display: "flex", flexDirection: "column", alignItems: "stretch", gap: vars.space.s3, width: "100%" });

/** The switch's outline while Core hasn't said (content-shaped, MOTION §4). */
export const switchWait = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s5,
  minHeight: vars.size.control,
  width: "100%",
  opacity: 0,
  animation: `${appear} ${vars.duration.fade} ${vars.curve.out} ${vars.duration.skeletonDelay} forwards`,
});

export const switchWaitTrack = style({ flex: "none", width: vars.size.toggleW, height: vars.size.toggleH, borderRadius: vars.radius.pill, background: vars.color.s4 });

export const note = style({ ...text("small"), margin: 0, color: vars.color.mut });

export const about = style({ ...text("body"), margin: 0, color: vars.color.fg });

export const refusal = style({ ...text("small"), margin: 0, color: vars.color.redText });

/** A search match: a surface step and weight, not a state colour (DESIGN §4.1). */
export const mark = style({ background: vars.color.s4, color: vars.color.fg, fontWeight: vars.weight.medium, borderRadius: vars.radius.r1 });

export const foot = style({ display: "flex", justifyContent: "flex-start" });

export const empty = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s3 });
