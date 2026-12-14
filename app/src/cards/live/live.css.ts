/**
 * A live card (L03) in the B+ paper look: a paper surface, our type and our spacing. A bot's
 * spec chooses structure and data, never the look: sizes snap to token steps, and colours show
 * only on marks (charts, drawings, badges' dots, progress fill).
 */
import { globalStyle, style, styleVariants } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const frame = style({
  margin: 0,
  width: "100%",
  maxWidth: vars.size.page,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
});
export const head = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s3} ${vars.space.s4} ${vars.space.s3} ${vars.space.s6}`,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});
export const liveDot = style({
  flex: "none",
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.green,
  boxShadow: `0 0 0 ${vars.space.s1} ${vars.color.greenDim}`,
});
export const headTitle = style({
  flex: 1,
  minWidth: 0,
  margin: 0,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  lineHeight: vars.type.label.line,
  color: vars.color.fg,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
export const iconButton = style([
  ui.button.quiet,
  { minHeight: vars.size.pillAction, minWidth: vars.size.pillAction, padding: `0 ${vars.space.s3}`, fontSize: vars.type.small.size, selectors: { "&:focus-visible": focus } },
]);
export const bodyWrap = style({ padding: vars.space.s6, minWidth: 0 });
export const notice = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

export const body = style({ display: "flex", flexDirection: "column", gap: vars.space.s4, minWidth: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });

export const column = style({ display: "flex", flexDirection: "column", gap: vars.space.s4, minWidth: 0 });
export const row = style({ display: "flex", flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: vars.space.s4, minWidth: 0 });
export const grid = style({ display: "grid", gap: vars.space.s4, minWidth: 0 });
export const box = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  padding: vars.space.s5,
  borderRadius: vars.radius.tile,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});
export const section = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, minWidth: 0 });
export const grow = style({ flex: 1 });
export const align = styleVariants({ left: { textAlign: "left", alignItems: "flex-start" }, center: { textAlign: "center", alignItems: "center" }, right: { textAlign: "right", alignItems: "flex-end" } });

export const h = styleVariants({
  1: { margin: 0, fontSize: vars.type.title.size, fontWeight: vars.type.title.weight, lineHeight: vars.type.title.line, color: vars.color.fg },
  2: { margin: 0, fontSize: vars.type.h2.size, fontWeight: vars.type.h2.weight, lineHeight: vars.type.h2.line, color: vars.color.fg },
  3: { margin: 0, fontSize: vars.type.label.size, fontWeight: vars.type.label.weight, lineHeight: vars.type.label.line, color: vars.color.fg },
});
export const text = style({ margin: 0, minWidth: 0, overflowWrap: "anywhere" });
export const textSize = styleVariants({
  small: { fontSize: vars.type.small.size, lineHeight: vars.type.small.line },
  body: {},
  big: { fontSize: vars.type.h2.size, lineHeight: vars.type.h2.line },
  title: { fontSize: vars.type.title.size, lineHeight: vars.type.title.line, fontWeight: vars.type.title.weight, color: vars.color.fg },
  display: { fontSize: vars.type.display.size, lineHeight: vars.type.display.line, fontWeight: vars.type.display.weight, color: vars.color.fg, fontVariantNumeric: vars.type.timer.numeric },
});
export const bold = style({ fontWeight: vars.font.weightBold, color: vars.color.fg });
export const italic = style({ fontStyle: "italic" });
export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size });
/** Max lines: the height is set to that many lines (`lh`) and the rest is hidden. */
export const clamp = style({ overflow: "hidden" });
export const waiting = style({ color: vars.color.faint, fontSize: vars.type.small.size, fontStyle: "italic" });

export const badge = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  alignSelf: "flex-start",
  minHeight: vars.size.badge,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.softFg,
  fontSize: vars.type.tag.size,
  fontWeight: vars.type.tag.weight,
});
export const dot = style({ flex: "none", width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.mut });
export const divider = style({ border: 0, margin: 0, alignSelf: "stretch", background: vars.color.line, height: vars.size.hairline });
export const dividerV = style({ border: 0, margin: 0, alignSelf: "stretch", background: vars.color.line, width: vars.size.hairline, height: "auto" });
export const rect = style({ borderRadius: vars.radius.r1, background: vars.color.s3, minHeight: vars.space.s6 });

export const meter = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });
export const meterHead = style({ display: "flex", justifyContent: "space-between", gap: vars.space.s3, fontSize: vars.type.small.size, color: vars.color.mut });
export const meterValue = style({ color: vars.color.fg, fontVariantNumeric: vars.type.timer.numeric, fontWeight: vars.font.weightBold });
export const track = style({ height: vars.space.s2, borderRadius: vars.radius.pill, background: vars.color.s3, overflow: "hidden" });
export const fillBar = style({ height: "100%", borderRadius: vars.radius.pill, background: vars.color.terra, transformOrigin: "left center" });
export const gauge = style({ display: "flex", flexDirection: "column", alignItems: "center", gap: vars.space.s1, minWidth: vars.size.brainTile });
export const gaugeSvg = style({ width: "100%", maxWidth: vars.size.brainTile, overflow: "visible" });
export const gaugeTrack = style({ fill: "none", stroke: vars.color.s3, strokeLinecap: "round" });
export const gaugeFill = style({ fill: "none", stroke: vars.color.terra, strokeLinecap: "round" });
export const gaugeValue = style({ fontSize: vars.type.title.size, fontWeight: vars.type.title.weight, color: vars.color.fg, fontVariantNumeric: vars.type.timer.numeric, marginTop: `calc(-1 * ${vars.space.s8})` });
export const gaugeLabel = style({ fontSize: vars.type.small.size, color: vars.color.mut });

export const list = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" });
export const listRow = style({ display: "flex", alignItems: "center", gap: vars.space.s4, padding: `${vars.space.s3} 0`, borderBottom: `${vars.size.hairline} solid ${vars.color.line}`, selectors: { "&:last-child": { borderBottom: 0 } } });
export const timelineRow = style([listRow, { borderBottom: 0, borderLeft: `${vars.size.underline} solid ${vars.color.line}`, paddingLeft: vars.space.s5 }]);
export const rowText = style({ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" });
export const rowSub = style({ color: vars.color.mut, fontSize: vars.type.small.size });

export const tableWrap = style({ overflowX: "auto", minWidth: 0 });
export const table = style({ width: "100%", borderCollapse: "collapse", fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
globalStyle(`${table} th`, { textAlign: "left", fontWeight: vars.type.label.weight, color: vars.color.mut, padding: `${vars.space.s2} ${vars.space.s3}`, borderBottom: `${vars.size.hairline} solid ${vars.color.line2}` });
globalStyle(`${table} td`, { padding: `${vars.space.s2} ${vars.space.s3}`, borderBottom: `${vars.size.hairline} solid ${vars.color.line}`, color: vars.color.text });

export const link = style({ color: vars.color.terraText, textDecorationThickness: vars.size.hairline, textUnderlineOffset: vars.size.underline, selectors: { "&:focus-visible": focus } });
export const image = style({ maxWidth: "100%", height: "auto", borderRadius: vars.radius.r1, alignSelf: "flex-start" });
export const drawing = style({ width: "100%", maxWidth: vars.size.page, height: "auto", alignSelf: "flex-start" });
export const markdown = style({ minWidth: 0 });
globalStyle(`${markdown} > :first-child`, { marginTop: 0 });
globalStyle(`${markdown} > :last-child`, { marginBottom: 0 });

export const chart = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, minWidth: 0 });
export const chartTitle = style({ margin: 0, fontSize: vars.type.small.size, fontWeight: vars.type.label.weight, color: vars.color.mut });
export const chartSvg = style({ width: "100%", height: "auto", overflow: "visible" });
export const axis = style({ stroke: vars.color.line, strokeWidth: vars.size.hairline });
export const axisText = style({ fill: vars.color.faint, fontSize: vars.type.tiny.size, fontFamily: vars.font.sans });
export const legend = style({ display: "flex", flexWrap: "wrap", gap: `${vars.space.s2} ${vars.space.s5}`, fontSize: vars.type.small.size, color: vars.color.mut, margin: 0, padding: 0, listStyle: "none" });
export const legendItem = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s2 });

export const button = style([ui.button.secondary, { alignSelf: "flex-start", selectors: { "&:focus-visible": focus } }]);
export const buttonPrimary = style([ui.button.primary, { alignSelf: "flex-start", selectors: { "&:focus-visible": focus } }]);
export const verdict = styleVariants({
  right: { color: vars.color.greenText, fontSize: vars.type.small.size, fontWeight: vars.type.label.weight },
  wrong: { color: vars.color.redText, fontSize: vars.type.small.size, fontWeight: vars.type.label.weight },
});
export const alert = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });

export const field = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0, fontSize: vars.type.small.size, color: vars.color.mut });
export const fieldRow = style({ display: "flex", alignItems: "center", gap: vars.space.s3, minHeight: vars.size.control, color: vars.color.text, fontSize: vars.type.body.size, cursor: "pointer" });
export const input = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s2,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});
export const textarea = style([input, { padding: vars.space.s4, minHeight: vars.size.askInputMin, resize: "vertical" }]);
export const check = style({ width: vars.size.check, height: vars.size.check, accentColor: vars.color.terra, selectors: { "&:focus-visible": focus } });
export const slider = style({ width: "100%", accentColor: vars.color.terra, selectors: { "&:focus-visible": focus } });
export const toggle = style({
  position: "relative",
  flex: "none",
  width: vars.size.toggleW,
  height: vars.size.toggleH,
  borderRadius: vars.radius.pill,
  border: 0,
  padding: 0,
  background: vars.color.s4,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { '&[aria-checked="true"]': { background: vars.color.terra }, "&:focus-visible": focus },
});
export const knob = style({
  position: "absolute",
  top: vars.size.knobInset,
  left: vars.size.knobInset,
  width: vars.size.knob,
  height: vars.size.knob,
  borderRadius: vars.radius.pill,
  background: vars.color.knob,
  boxShadow: vars.elevation.e1.shadow,
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${toggle}[aria-checked="true"] &`]: { transform: `translateX(${vars.size.knobTravel})` } },
});
export const fieldset = style({ border: 0, margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });
export const legendText = style({ padding: 0, fontSize: vars.type.small.size, color: vars.color.mut });
export const segments = style({ display: "inline-flex", flexWrap: "wrap", gap: vars.space.s1, padding: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3, alignSelf: "flex-start" });
export const segment = style({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.pillAction,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  cursor: "pointer",
  selectors: { "&:has(input:checked)": { background: vars.color.s1, color: vars.color.fg, boxShadow: vars.elevation.e1.shadow }, "&:has(input:focus-visible)": focus },
});
export const hiddenInput = style([ui.srOnly]);

export const pager = style({ display: "flex", flexDirection: "column", gap: vars.space.s4, minWidth: 0, overflow: "hidden" });
export const page = style({ minWidth: 0 });
export const pagerFoot = style({ display: "flex", alignItems: "center", justifyContent: "center", gap: vars.space.s3 });
export const pageDot = style({
  width: vars.size.navDot,
  height: vars.size.navDot,
  padding: 0,
  border: 0,
  borderRadius: vars.radius.pill,
  background: vars.color.line2,
  cursor: "pointer",
  selectors: { '&[aria-current="true"]': { background: vars.color.fg, width: vars.space.s6 }, "&:focus-visible": focus },
  transition: `width ${vars.duration.tap} ${vars.curve.out}, background ${vars.duration.tap} ${vars.curve.out}`,
});
export const tabs = style({ display: "flex", gap: vars.space.s2, borderBottom: `${vars.size.hairline} solid ${vars.color.line}`, overflowX: "auto" });
export const tab = style({
  position: "relative",
  border: 0,
  background: "transparent",
  padding: `${vars.space.s3} ${vars.space.s4}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  fontWeight: vars.type.label.weight,
  cursor: "pointer",
  selectors: { '&[aria-selected="true"]': { color: vars.color.fg }, "&:focus-visible": focus },
});
export const tabInk = style({ position: "absolute", left: 0, right: 0, bottom: `calc(-1 * ${vars.size.hairline})`, height: vars.size.underline, borderRadius: vars.radius.pill, background: vars.color.terra });
export const accordion = style({ display: "flex", flexDirection: "column", borderRadius: vars.radius.tile, border: `${vars.size.hairline} solid ${vars.color.line}`, overflow: "hidden" });
export const fold = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  width: "100%",
  border: 0,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  background: "transparent",
  padding: `${vars.space.s4} ${vars.space.s5}`,
  color: vars.color.fg,
  font: "inherit",
  fontWeight: vars.type.label.weight,
  textAlign: "left",
  cursor: "pointer",
  selectors: { "&:first-child": { borderTop: 0 }, "&:focus-visible": focus },
});
export const foldChevron = style({ color: vars.color.mut, transition: `transform ${vars.duration.tap} ${vars.curve.out}`, selectors: { '[aria-expanded="true"] > &': { transform: "rotate(90deg)" } } });
export const foldBody = style({ padding: `0 ${vars.space.s5} ${vars.space.s5}`, overflow: "hidden" });

