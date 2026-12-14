/**
 * L01 the Stage in B+ "Paper plus": the whole window under the top bar. A quiet paper bar on top
 * (Close · face and name · where it runs · More), and the computer's picture on a dark glass
 * well with 24 px gutters, shaped like the desktop (so the peek grows into it uniformly). Blue
 * means you hold the controls (live input); amber waits.
 */
import { createVar, globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";
import { app as shell } from "../../shell/shell.css";
import * as ui from "../../ui/ui.css";

/** On a compact window (a phone, the Dock). */
const compact = `${shell}[data-size='compact'] &`;

const focusRing = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;

/** The desktop's width ÷ height, set inline from `agent_desktop.info` (16:9 until Core says). */
export const ratio = createVar();

export const srOnly = ui.srOnly;

export const stage = style({
  position: "relative",
  display: "grid",
  gridTemplateRows: "auto 1fr auto",
  gap: vars.space.s5,
  width: "100%",
  height: "100%",
  minHeight: 0,
  padding: `${vars.space.s5} ${vars.space.s8} ${vars.space.s7}`,
  background: vars.color.bg,
  selectors: {
    "&:focus-visible": { outline: "none" },
    [compact]: { padding: `${vars.space.s3} ${vars.space.s3} ${vars.space.s5}`, gap: vars.space.s3 },
  },
});

export const bar = style({ display: "flex", alignItems: "center", gap: vars.space.s5, minWidth: 0 });
export const close = style([
  ui.button.secondary,
  { display: "inline-flex", alignItems: "center", gap: vars.space.s2, flexShrink: 0 },
]);
export const who = style({ display: "flex", alignItems: "center", gap: vars.space.s4, minWidth: 0, flex: 1 });
export const titles = style({ display: "flex", flexDirection: "column", minWidth: 0 });
export const title = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.font.serif,
  fontSize: vars.type.h2.size,
  lineHeight: vars.type.h2.line,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
export const where = style({
  margin: 0,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
});
export const barButtons = style({ display: "flex", alignItems: "center", gap: vars.space.s3, flexShrink: 0 });

/** Shown but not usable now (taking, waking): it looks it, and doesn't press. */
const notNow = {
  '&[aria-disabled="true"]': { opacity: vars.opacity.disabled, cursor: "not-allowed", boxShadow: "none", transform: "none" },
} as const;
export const quiet = style([ui.button.secondary, { selectors: notNow }]);
export const primary = style([ui.button.primary, { selectors: notNow }]);
/** "Forge waits while you drive", in the bar while you hold the controls on another tab. */
export const heldChip = style([ui.pillBase, { color: vars.color.blueText, background: vars.color.blueDim }]);
/** More, Apps and Page: open, they read as pressed (the ink pill). */
export const toggle = style([
  ui.button.secondary,
  { selectors: { '&[aria-expanded="true"], &[aria-expanded="true"]:hover:not(:disabled)': { background: vars.color.fg, color: vars.color.inkFg } } },
]);

/** The grid cell the well sits in: the well is as big as fits at the desktop's shape. */
export const wellBox = style({
  position: "relative",
  minHeight: 0,
  minWidth: 0,
  display: "grid",
  placeItems: "center",
  containerType: "size",
});

/** The well the picture sits in: dark glass in both themes, so a desktop reads as a screen. */
export const well = style({
  position: "relative",
  aspectRatio: ratio,
  width: `min(100cqw, calc(100cqh * ${ratio}))`,
  borderRadius: vars.radius.card,
  background: vars.color.term,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  boxShadow: vars.elevation.e2.shadow,
  overflow: "hidden",
  selectors: {
    '&[data-driving="true"]': { borderColor: vars.color.blue, boxShadow: `0 0 0 ${vars.size.hairline} ${vars.color.blue}, ${vars.elevation.e3.shadow}` },
  },
});

/** The picture area: fills the well; touch is ours (no browser scroll or zoom) while you drive. */
export const picture = style({
  position: "absolute",
  inset: 0,
  touchAction: "none",
  outline: "none",
  selectors: {
    "&:focus-visible": { boxShadow: `inset 0 0 0 ${vars.size.focus} ${vars.color.focus}` },
    '&[data-driving="true"]': { cursor: "default" },
  },
});
export const slot = style({ position: "absolute", inset: 0, borderRadius: 0, transition: `opacity ${vars.duration.fade} ${vars.curve.ease}` });
globalStyle(`${slot} canvas`, {
  width: "100%",
  height: "100%",
  objectFit: "contain",
  background: "transparent",
});
/** A stale picture under words is dimmed, so it reads as old. */
globalStyle(`${picture}[data-dim="true"] ${slot}`, { opacity: vars.opacity.disabled });
export const zoom = style({ position: "absolute", inset: 0, transformOrigin: "0 0" });

/** What the picture says while it isn't live: centred words on a solid glass pill. */
export const veil = style({
  position: "absolute",
  inset: 0,
  display: "grid",
  placeItems: "center",
  alignContent: "center",
  gap: vars.space.s4,
  pointerEvents: "none",
  textAlign: "center",
  padding: vars.space.s7,
});
export const veilWords = style({
  margin: 0,
  padding: `${vars.space.s2} ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  background: vars.color.term,
  color: vars.color.termFg,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
});
/** The live region, kept while there is nothing to say. */
export const veilQuiet = style([ui.srOnly]);
const breathe = keyframes({ "0%, 100%": { opacity: 1 }, "50%": { opacity: vars.opacity.track } });
/** Still → it breathes while waiting (never a glow); still under reduced motion. */
export const veilDot = style({
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.blue,
  animation: `${breathe} ${vars.duration.shimmer} ${vars.curve.ease} infinite`,
  "@media": { "(prefers-reduced-motion: reduce)": { animation: "none" } },
  selectors: { ':root[data-motion="reduced"] &': { animation: "none" } },
});
export const veilButton = style([ui.button.secondary, { pointerEvents: "auto" }]);

export const foot = style({ display: "flex", alignItems: "center", gap: vars.space.s4, flexWrap: "wrap", minHeight: vars.size.control });
export const status = style({
  margin: 0,
  minWidth: 0,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.text,
  selectors: {
    '&[data-tone="error"]': { color: vars.color.redText },
    '&[data-tone="wait"]': { color: vars.color.amberText },
    // You drive: the one live state, in a blue pill (like the Now pill).
    '&[data-tone="yours"]': {
      display: "inline-flex",
      alignItems: "center",
      minHeight: vars.size.chip,
      padding: `0 ${vars.space.s5}`,
      borderRadius: vars.radius.pill,
      background: vars.color.blueDim,
      color: vars.color.blueText,
      fontWeight: vars.weight.medium,
    },
  },
});
const nudge = keyframes({ "0%, 100%": { transform: "translateX(0)" }, "33%": { transform: `translateX(calc(${vars.space.s1} / 2))` }, "66%": { transform: `translateX(calc(${vars.space.s1} / -2))` } });
/** A new problem nudges once (MOTION §3.11); not under reduced motion. */
export const statusWords = style({
  display: "inline-block",
  selectors: {
    '[data-tone="error"] > &': { animation: `${nudge} ${vars.duration.tap} ${vars.curve.out}` },
    ':root[data-motion="reduced"] [data-tone="error"] > &': { animation: "none" },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { selectors: { '[data-tone="error"] > &': { animation: "none" } } } },
});
export const hint = style({ color: vars.color.mut, fontSize: vars.type.chip.size, selectors: { [compact]: { display: "none" } } });
export const statusYours = style([status, { color: vars.color.blueText }]);
export const statusWait = style([status, { color: vars.color.amberText }]);
export const statusError = style([status, { color: vars.color.redText }]);
/** Terracotta: it needs you (an answer, a choice). */
export const statusNeeds = style([status, { color: vars.color.terraText }]);
/** A link inside a status line ("Send again"). */
export const inlineLink = style([ui.link, { display: "inline", minHeight: 0, fontSize: "inherit" }]);
export const spacer = style({ flex: 1 });

/** The apps drawer and the limits: small paper cards over the picture, rising from what opened them. */
const card = {
  position: "absolute",
  right: vars.space.s8,
  width: `min(${vars.size.stageDrawer}, calc(100% - 2 * ${vars.space.s7}))`,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  padding: vars.space.s6,
  borderRadius: vars.radius.modal,
  background: vars.elevation.e3.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e3.border}`,
  boxShadow: vars.elevation.e3.shadow,
  overflow: "auto",
  zIndex: Z.float,
  outline: "none",
} as const;
/** Apps: above the foot, from the Apps button (bottom right). */
export const drawer = style({
  ...card,
  bottom: `calc(${vars.space.s7} + ${vars.size.control} + ${vars.space.s4})`,
  maxHeight: `min(${vars.size.stageDrawerMax}, calc(100% - 2 * (${vars.size.control} + ${vars.space.s7})))`,
  transformOrigin: "bottom right",
  selectors: {
    [compact]: { left: vars.space.s3, right: vars.space.s3, width: "auto", bottom: `calc(${vars.space.s5} + ${vars.size.control} + ${vars.space.s3})` },
  },
});
/** The limits: under the bar, from More (top right). */
export const limits = style({
  ...card,
  top: `calc(${vars.space.s5} + ${vars.size.control} + ${vars.space.s4})`,
  maxHeight: `min(${vars.size.stageDrawerMax}, calc(100% - 2 * (${vars.size.control} + ${vars.space.s7})))`,
  transformOrigin: "top right",
  selectors: {
    [compact]: { left: vars.space.s3, right: vars.space.s3, width: "auto", top: `calc(${vars.space.s3} + ${vars.size.control} + ${vars.space.s3})` },
  },
});
/** Segments a finger can hit on a phone. */
globalStyle(`${shell}[data-size='compact'] ${limits} [role='radio']`, { minHeight: vars.size.control });
export const drawerTitle = style({ margin: 0, color: vars.color.fg, fontFamily: vars.font.serif, fontSize: vars.type.title.size, lineHeight: vars.type.title.line });
export const drawerLede = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const drawerProblem = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s3 });
export const appList = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s1 });
export const app = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s1,
  width: "100%",
  minHeight: vars.size.control,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  border: "none",
  borderRadius: vars.radius.r2,
  background: "transparent",
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  font: "inherit",
  selectors: {
    "&:hover": { background: vars.color.s3 },
    "&:focus-visible": focusRing,
    "&:active": { transform: `scale(${vars.pressScale})` },
  },
});
export const appName = style({ fontWeight: vars.weight.medium });
export const appWords = style({ color: vars.color.mut, fontSize: vars.type.chip.size });
export const fieldset = style({ margin: 0, padding: 0, border: "none", display: "flex", flexDirection: "column", gap: vars.space.s5 });
export const choice = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const choiceName = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });

/** The peek on the bot's panel: the thumbnail on the glass (the desktop's shape), its state, and Open. */
export const peek = style({
  position: "relative",
  margin: 0,
  width: "100%",
  maxWidth: vars.size.computerThumb,
  aspectRatio: ratio,
  flexShrink: 0,
  borderRadius: vars.radius.card,
  overflow: "hidden",
  background: vars.color.term,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  transition: `box-shadow ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[data-state="working"]': { borderColor: vars.color.blueDim },
    // Hover lifts a card (MOTION §4).
    "&:hover": { boxShadow: vars.elevation.e2.shadow },
  },
});
/** An empty screen's outline (asleep, or before the first frame): a window and a taskbar. */
export const peekEmpty = style({ position: "absolute", inset: 0, opacity: vars.opacity.track });
export const peekEmptyWindow = style({
  position: "absolute",
  inset: `${vars.space.s5} ${vars.space.s7} calc(${vars.space.s7} + ${vars.space.s5})`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.termDim}`,
});
export const peekEmptyBar = style({ position: "absolute", left: 0, right: 0, bottom: 0, height: vars.space.s5, background: vars.color.termDim });
export const peekSlot = style({ position: "absolute", inset: 0 });
globalStyle(`${peekSlot} canvas`, { width: "100%", height: "100%", objectFit: "cover" });
export const peekOpen = style({
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-end",
  alignItems: "flex-start",
  padding: vars.space.s5,
  border: "none",
  borderRadius: "inherit",
  // Solid glass under the words, so they read over a bright window.
  background: `linear-gradient(to top, ${vars.color.term}, ${vars.color.term} 30%, transparent 70%)`,
  color: vars.color.termFg,
  textAlign: "left",
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  selectors: {
    "&:focus-visible": { ...focusRing, outlineOffset: `calc(-1 * ${vars.size.focus})` },
  },
});
export const peekWords = style({ display: "flex", flexDirection: "column", gap: vars.space.s1 });
export const peekState = style({ margin: 0, fontWeight: vars.weight.semibold, color: vars.color.termFg });
export const peekHint = style({ margin: 0, color: vars.color.termDim });
const reveal = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
/** The "opens big" mark: shown on hover or focus, always on touch. */
export const peekGlyph = style({
  position: "absolute",
  top: vars.space.s4,
  right: vars.space.s4,
  color: vars.color.termFg,
  opacity: 0,
  selectors: {
    [`${peekOpen}:hover &, ${peekOpen}:focus-visible &`]: { opacity: 1, animation: `${reveal} ${vars.duration.fade} ${vars.curve.ease}` },
  },
  "@media": { "(hover: none)": { opacity: 1 } },
});


// ── L02 tabs: Computer · Code · Browser ──────────────────────────────────────────────

/** The Stage's tabs: a quiet segmented row; the ink pill slides to the one shown. */
export const kinds = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  padding: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line}`,
  selectors: { [compact]: { width: "100%", justifyContent: "space-between" } },
});
export const kind = style({
  position: "relative",
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s5}`,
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
    "&:hover": { color: vars.color.fg },
    '&[aria-selected="true"]': { color: vars.color.inkFg },
    "&:focus-visible": focusRing,
    [compact]: { flex: 1 },
  },
});
export const kindPill = style({ position: "absolute", inset: 0, borderRadius: vars.radius.pill, background: vars.color.fg, boxShadow: vars.elevation.e1.shadow });
export const kindWord = style({ position: "relative" });

/** A view that fills the Stage below its bar (Code, Browser). */
const fill = { gridRow: "2 / -1", minHeight: 0, display: "grid", gap: vars.space.s4 } as const;

// ── L02 Code ──────────────────────────────────────────────────────────────────────────

export const code = style({ ...fill, gridTemplateRows: "auto 1fr" });
export const codeEmpty = style({ ...fill, placeContent: "center", justifyItems: "center", textAlign: "center", gap: vars.space.s2 });
export const emptyTitle = style({ margin: 0, color: vars.color.fg, fontFamily: vars.font.serif, fontSize: vars.type.title.size, lineHeight: vars.type.title.line });
export const sessions = style({ display: "flex", gap: vars.space.s2, overflowX: "auto", paddingBottom: vars.space.s1 });
export const session = style([
  ui.button.quiet,
  {
    flexShrink: 0,
    selectors: {
      '&[aria-selected="true"]': { background: vars.color.s4, color: vars.color.fg },
      '&[data-live="true"]::before': {
        content: '""',
        width: vars.size.dot,
        height: vars.size.dot,
        marginRight: vars.space.s2,
        borderRadius: vars.radius.pill,
        background: vars.color.blue,
      },
    },
  },
]);
export const codeSession = style({ minHeight: 0, display: "grid", gridTemplateRows: "auto auto 1fr auto", gap: vars.space.s3 });
export const codeHead = style({ display: "flex", alignItems: "center", gap: vars.space.s4, flexWrap: "wrap" });
export const codeWho = style({ display: "flex", alignItems: "baseline", gap: vars.space.s3, flex: 1, minWidth: 0, flexWrap: "wrap" });
export const codeAgent = style({ color: vars.color.fg, fontWeight: vars.weight.semibold, fontSize: vars.type.body.size });
export const codeMeta = style({ color: vars.color.mut, fontSize: vars.type.small.size });
/** The repo's folder name: a path, so mono. */
export const codeFolder = style([codeMeta, { fontFamily: vars.font.mono }]);
export const codeState = style([
  ui.chip,
  {
    selectors: {
      '&[data-state="running"], &[data-state="queued"]': { color: vars.color.blueText },
      '&[data-state="needs_input"]': { color: vars.color.amberText },
      '&[data-state="failed"]': { color: vars.color.redText },
    },
  },
]);

/** The terminal: the same dark glass as the computer's well, in both themes. */
export const termWell = style({
  position: "relative",
  minHeight: vars.size.stageDrawer,
  borderRadius: vars.radius.card,
  background: vars.color.term,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  boxShadow: vars.elevation.e2.shadow,
  overflow: "hidden",
  padding: vars.space.s5,
  selectors: { [compact]: { minHeight: vars.size.computerThumb, padding: vars.space.s3 } },
});
export const xterm = style({
  position: "absolute",
  inset: vars.space.s5,
  color: vars.color.termFg,
  background: vars.color.term,
  outlineColor: vars.color.blue,
  fontFamily: vars.font.mono,
  selectors: { [compact]: { inset: vars.space.s3 } },
});
/** The terminal's lines for screen readers (xterm draws them for eyes). */
export const termLines = style([ui.srOnly]);
/** The same lines shown plainly while xterm loads, or if it can't. */
export const termList = style({
  position: "absolute",
  inset: vars.space.s5,
  margin: 0,
  padding: 0,
  listStyle: "none",
  overflow: "auto",
  color: vars.color.termFg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.term.size,
  lineHeight: vars.type.term.line,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  selectors: { [compact]: { inset: vars.space.s3 } },
});
globalStyle(`${termList} > [data-tone="tool"]`, { color: vars.color.termBlue });
globalStyle(`${termList} > [data-tone="input"], ${termList} > [data-tone="out"]`, { color: vars.color.termDim });
globalStyle(`${termList} > [data-tone="you"]`, { color: vars.color.termOk });
globalStyle(`${termList} > [data-tone="pending"]`, { color: vars.color.termOk, opacity: vars.opacity.disabled, fontStyle: "italic" });
export const ask = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  flexWrap: "wrap",
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.amber}`,
});
export const deny = style([ui.button.danger]);
export const askWords = style({ margin: 0, flex: 1, minWidth: 0, color: vars.color.fg, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const tell = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const tellRow = style({ display: "flex", alignItems: "flex-end", gap: vars.space.s3 });
export const tellBox = style({
  flex: 1,
  minHeight: vars.size.control,
  maxHeight: vars.size.stageDrawer,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: "none",
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  resize: "none",
  selectors: { "&:focus-visible": focusRing, "&:disabled": { opacity: vars.opacity.disabled, cursor: "not-allowed" } },
});

// ── L02 Browser ───────────────────────────────────────────────────────────────────────

export const browser = style({ ...fill, gridTemplateRows: "auto auto 1fr auto", gap: vars.space.s3 });
/** The browser's page on the same dark glass as the computer's well; it fills its row (a page has no fixed shape). */
export const browserWell = style({
  position: "relative",
  minHeight: 0,
  minWidth: 0,
  borderRadius: vars.radius.card,
  background: vars.color.term,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  boxShadow: vars.elevation.e2.shadow,
  overflow: "hidden",
  selectors: {
    '&[data-driving="true"]': { borderColor: vars.color.blue, boxShadow: `0 0 0 ${vars.size.hairline} ${vars.color.blue}, ${vars.elevation.e3.shadow}` },
  },
});
export const browserTabs = style({ display: "flex", alignItems: "center", gap: vars.space.s2, minWidth: 0 });
export const tabStrip = style({ display: "flex", gap: vars.space.s1, overflowX: "auto", minWidth: 0 });
export const browserTab = style({
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  maxWidth: vars.size.stageDrawer,
  borderRadius: vars.radius.r2,
  background: "transparent",
  color: vars.color.mut,
  transition: `background ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { '&[data-active="true"]': { background: vars.color.s2, color: vars.color.fg, boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line}` } },
});
export const browserTabName = style({
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s2} 0 ${vars.space.s4}`,
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  fontSize: vars.type.small.size,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  cursor: "pointer",
  selectors: { "&:focus-visible": focusRing, '&[aria-disabled="true"]': { cursor: "default" } },
});
export const iconButton = style({
  display: "inline-grid",
  placeItems: "center",
  flexShrink: 0,
  width: vars.size.chip,
  height: vars.size.chip,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  color: vars.color.mut,
  cursor: "pointer",
  selectors: {
    "&:hover:not([aria-disabled='true'])": { background: vars.color.s4, color: vars.color.fg },
    "&:focus-visible": focusRing,
    "&[aria-disabled='true']": { opacity: vars.opacity.disabled, cursor: "default" },
  },
});
export const browserTabClose = style([iconButton, { width: vars.size.control, height: vars.size.chip, borderRadius: vars.radius.r2 }]);
export const browserBar = style({ display: "flex", alignItems: "center", gap: vars.space.s2, minWidth: 0 });
export const address = style({
  flex: 1,
  minWidth: 0,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  color: vars.color.fg,
  font: "inherit",
  fontFamily: vars.font.mono,
  fontSize: vars.type.small.size,
  selectors: { "&:focus-visible": focusRing, "&:read-only": { color: vars.color.mut } },
});
export const browserPicture = style({ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", userSelect: "none" });
export const pageLine = style({ margin: 0, display: "flex", gap: vars.space.s3, minWidth: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const pageTitle = style({ color: vars.color.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
export const pageUrl = style({ fontFamily: vars.font.mono, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
