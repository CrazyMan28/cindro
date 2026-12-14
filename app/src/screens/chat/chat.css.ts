/** The chat (S04): header, Today strip, the virtualized thread, bubbles, thinking, chips, cards. */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };
const press = { transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}` };
const quiet = {
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  font: "inherit",
  cursor: "pointer",
};

/** The page: header, strip, then the thread filling the rest. */
export const space = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  height: "100%",
  minHeight: 0,
  maxWidth: vars.size.page,
  margin: "0 auto",
  width: "100%",
});

export const head = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s4,
  paddingBottom: vars.space.s3,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

/** On medium and compact the header face opens the bot's panel (S08). */
export const faceOpen = style({
  flex: "none",
  padding: 0,
  border: "none",
  background: "transparent",
  borderRadius: vars.radius.pill,
  cursor: "pointer",
  selectors: {
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
    "&:active": { transform: `scale(${vars.pressScale})` },
  },
});

/** Takes what's left of the row; on a phone the tools wrap under it before it squeezes. */
export const who = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: "1 1 8rem" });

export const name = style({ margin: 0, fontSize: vars.type.h2.size, lineHeight: vars.type.h2.line, fontWeight: vars.weight.semibold, color: vars.color.fg, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

export const line = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

export const tools = style({ display: "flex", alignItems: "center", gap: vars.space.s3, flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0, marginLeft: "auto" });

/** The model chip: quiet, amber when the running model isn't the one asked for. */
export const model = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.badge,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s2,
  color: vars.color.mut,
  fontSize: vars.type.tiny.size,
  fontFamily: vars.font.mono,
  whiteSpace: "nowrap",
  selectors: { '&[data-instead="true"]': { background: vars.color.amberDim, color: vars.color.amberText } },
});

/** Simple/Detailed: a small labelled switch. */
export const switcher = style([
  press,
  {
    ...quiet,
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    padding: `${vars.space.s1} ${vars.space.s2}`,
    borderRadius: vars.radius.pill,
    fontSize: vars.type.small.size,
    selectors: { "&:hover": { color: vars.color.fg }, "&:focus-visible": focus },
  },
]);

export const track = style({
  position: "relative",
  width: vars.size.toggleW,
  height: vars.size.toggleH,
  borderRadius: vars.radius.pill,
  background: vars.color.s4,
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${switcher}[aria-checked="true"] &`]: { background: vars.color.terra } },
});

export const knob = style({
  position: "absolute",
  top: vars.size.knobInset,
  left: vars.size.knobInset,
  width: vars.size.knob,
  height: vars.size.knob,
  borderRadius: vars.radius.pill,
  background: vars.color.knob,
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${switcher}[aria-checked="true"] &`]: { transform: `translateX(${vars.size.knobTravel})` } },
});

/** Today (the executive's chat only). */
export const today = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
});

export const todayLine = style({ flex: 1, minWidth: 0, display: "flex", gap: vars.space.s3, flexWrap: "wrap" });
export const todayNeeds = style({ color: vars.color.terraText });
export const todayToggle = style([press, { ...quiet, fontSize: vars.type.small.size, selectors: { "&:hover": { color: vars.color.fg }, "&:focus-visible": focus } }]);

/** The scrolling thread. */
export const scroller = style({
  position: "relative",
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  overscrollBehavior: "contain",
  scrollbarGutter: "stable",
});

export const rows = style({ position: "relative", width: "100%" });

export const slot = style({ position: "absolute", top: 0, left: 0, width: "100%", paddingBottom: vars.space.s4 });

/** Load earlier: pinned to the top of the thread without taking a row (height 0, sticky). */
export const more = style({ position: "sticky", top: 0, zIndex: 1, height: 0, display: "flex", justifyContent: "center", overflow: "visible" });

export const moreButton = style([
  press,
  {
    ...quiet,
    marginTop: vars.space.s2,
    padding: `${vars.space.s1} ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    background: vars.color.s2,
    border: `${vars.size.hairline} solid ${vars.color.line}`,
    fontSize: vars.type.small.size,
    selectors: { "&:hover": { color: vars.color.fg, background: vars.color.s3 }, "&:focus-visible": focus, "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" } },
  },
]);

export const empty = style({ margin: 0, padding: vars.space.s6, textAlign: "center", color: vars.color.mut, fontSize: vars.type.small.size });

/** A message: the user's on the right in the warm ink, the bot's on paper. */
export const msg = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  alignItems: "flex-start",
  selectors: { '&[data-role="user"]': { alignItems: "flex-end" } },
});

export const bubble = style({
  maxWidth: vars.size.measure,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  color: vars.color.text,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  selectors: {
    [`${msg}[data-role="user"] &`]: { background: vars.color.s3, borderColor: "transparent" },
    [`${msg}[data-aside="true"] &`]: { background: "transparent", borderStyle: "dashed", color: vars.color.mut },
  },
});

export const msgFoot = style({ display: "flex", alignItems: "center", gap: vars.space.s3, color: vars.color.faint, fontSize: vars.type.tiny.size });

export const cut = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.tiny.size });

const caret = keyframes({ "0%, 100%": { opacity: 1 }, "50%": { opacity: 0 } });

/** The reply as it streams: a caret at the end. */
export const streaming = style({
  selectors: {
    "&::after": {
      content: '"▍"',
      marginInlineStart: vars.space.s1,
      color: vars.color.terraText,
      animation: `${caret} ${vars.duration.breathe} steps(1) infinite`,
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { selectors: { "&::after": { animation: "none" } } } },
});

export const thinking = style([
  press,
  {
    ...quiet,
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    padding: `${vars.space.s1} ${vars.space.s3}`,
    borderRadius: vars.radius.pill,
    fontSize: vars.type.small.size,
    fontStyle: "italic",
    selectors: { "&:hover": { background: vars.color.s2, color: vars.color.fg }, "&:focus-visible": focus },
  },
]);

export const thinkingText = style({
  margin: `${vars.space.s1} 0 0`,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderInlineStart: `${vars.size.dotLine} solid ${vars.color.line2}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  whiteSpace: "pre-wrap",
});

/** Reply chips, under the bot's question. */
export const chips = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, marginTop: vars.space.s2 });

export const chip = style([
  press,
  {
    minHeight: vars.size.chip,
    padding: `0 ${vars.space.s4}`,
    border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
    borderRadius: vars.radius.pill,
    background: vars.color.bg,
    color: vars.color.fg,
    font: "inherit",
    fontSize: vars.type.chip.size,
    cursor: "pointer",
    selectors: { "&:hover": { background: vars.color.s3 }, "&:active": { transform: `scale(${vars.pressScale})` }, "&:focus-visible": focus },
  },
]);

/** Tool rows, usage and stop markers: small, mono, quiet (Detailed). */
export const meta = style({
  display: "flex",
  alignItems: "baseline",
  gap: vars.space.s3,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
});

export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, color: vars.color.fg });

export const toolOut = style({
  margin: `${vars.space.s1} 0 0`,
  padding: vars.space.s3,
  maxHeight: vars.size.measure,
  overflow: "auto",
  borderRadius: vars.radius.r2,
  background: vars.color.term,
  color: vars.color.termFg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  whiteSpace: "pre-wrap",
});

export const ok = style({ color: vars.color.greenText });
export const bad = style({ color: vars.color.redText });

export const stopped = style({
  alignSelf: "center",
  display: "flex",
  justifyContent: "center",
  color: vars.color.faint,
  fontSize: vars.type.small.size,
  selectors: { "&::before, &::after": { content: '""', flex: 1 } },
});

export const error = style({
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  background: vars.color.redDim,
  color: vars.color.redText,
  fontSize: vars.type.small.size,
});

/** "Caught up · N new": a pill over the thread's bottom edge. */
export const caught = style([
  press,
  {
    position: "absolute",
    insetInline: 0,
    bottom: vars.space.s4,
    margin: "0 auto",
    width: "fit-content",
    padding: `${vars.space.s2} ${vars.space.s4}`,
    border: "none",
    borderRadius: vars.radius.pill,
    background: vars.color.fg,
    color: vars.color.bg,
    font: "inherit",
    fontSize: vars.type.small.size,
    cursor: "pointer",
    boxShadow: vars.elevation.e2.shadow,
    selectors: { "&:focus-visible": focus },
  },
]);

export const threadWrap = style({ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" });

/* ── S05: the pending-send note on a bubble ─────────────────────────── */

/** "Sending…", "Waiting to send …", "Will send after this step": under the user's bubble. */
export const note = style({ display: "flex", alignItems: "center", gap: vars.space.s3, color: vars.color.mut, fontSize: vars.type.tiny.size });
export const noteBad = style({ color: vars.color.redText });

/** Retry / Delete on a failed send: text buttons, 44 px tall to tap. */
export const linkButton = style([
  press,
  {
    ...quiet,
    minHeight: vars.size.control,
    padding: `0 ${vars.space.s2}`,
    color: vars.color.fg,
    fontSize: vars.type.small.size,
    fontWeight: vars.weight.semibold,
    textDecoration: "underline",
    textUnderlineOffset: vars.size.underline,
    selectors: { "&:hover": { color: vars.color.terraText }, "&:focus-visible": focus },
  },
]);

/* ── S05: the composer ─────────────────────────────────────────────── */

/** Holds the composer and its / menu (the menu floats above it). */
export const dock = style({ position: "relative", flex: "none" });

/** The well: e3, radius r3; the ring shows the focus of anything inside it. */
export const composer = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  padding: `${vars.space.s3} ${vars.space.s3} ${vars.space.s3} ${vars.space.s6}`,
  borderRadius: vars.radius.r3,
  background: vars.elevation.e3.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e3.border}`,
  boxShadow: vars.elevation.e3.shadow,
  transition: `box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:focus-within": { boxShadow: `0 0 0 ${vars.size.focus} ${vars.color.focus}, ${vars.elevation.e3.shadow}` } },
});

/** The field: grows with the text up to eight lines, then scrolls. */
export const field = style({
  width: "100%",
  border: 0,
  background: "transparent",
  resize: "none",
  outline: "none",
  padding: `${vars.space.s2} 0 0`,
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  minHeight: `calc(${vars.type.body.size} * ${vars.type.body.line})`,
  maxHeight: `calc(${vars.type.body.size} * ${vars.type.body.line} * 8)`,
  overflowY: "auto",
  fieldSizing: "content",
  selectors: {
    "&::placeholder": { fontFamily: vars.type.ask.family, fontStyle: "italic", fontSize: vars.type.ask.size, color: vars.color.mut },
  },
});

/** The row under the field: mode pill and tools on the left, Stop and Send on the right. */
export const composerRow = style({ display: "flex", alignItems: "center", gap: vars.space.s2, flexWrap: "wrap" });
export const grow = style({ flex: 1 });

/** A round icon button (attach, commands). */
export const iconButton = style([
  press,
  {
    ...quiet,
    display: "inline-grid",
    placeItems: "center",
    width: vars.size.control,
    height: vars.size.control,
    borderRadius: vars.radius.pill,
    color: vars.color.mut,
    selectors: {
      "&:hover": { color: vars.color.fg, background: vars.color.s4Hover },
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
      '&[aria-expanded="true"]': { color: vars.color.fg, background: vars.color.s3 },
    },
  },
]);

/** Send / Queue: one ink pill whose colour never changes; only the label and icon do. */
export const send = style([
  press,
  {
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    minHeight: vars.size.control,
    padding: `0 ${vars.space.s5}`,
    border: "none",
    borderRadius: vars.radius.pill,
    background: vars.color.fg,
    color: vars.color.inkFg,
    font: "inherit",
    fontSize: vars.type.button.size,
    fontWeight: vars.type.button.weight,
    cursor: "pointer",
    selectors: {
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default", transform: "none" },
    },
  },
]);

/** Stop beside Send while a turn runs: the one loud control then. */
export const stopTurn = style([
  press,
  {
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    minHeight: vars.size.control,
    padding: `0 ${vars.space.s5}`,
    border: `${vars.size.hairline} solid ${vars.color.redDim}`,
    borderRadius: vars.radius.pill,
    background: vars.color.redDim,
    color: vars.color.redText,
    font: "inherit",
    fontSize: vars.type.button.size,
    fontWeight: vars.type.button.weight,
    cursor: "pointer",
    selectors: { "&:hover": { background: vars.color.red, color: vars.color.inkFg }, "&:active": { transform: `scale(${vars.pressScale})` }, "&:focus-visible": focus },
  },
]);

/** The mode pill: Chat · Plan (· Co-worker). */
export const modes = style({ display: "inline-flex", gap: vars.space.s1, padding: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3 });
export const mode = style([
  press,
  {
    ...quiet,
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    fontSize: vars.type.small.size,
    fontWeight: vars.weight.semibold,
    selectors: {
      "&:hover": { color: vars.color.fg },
      "&:focus-visible": focus,
      '&[aria-pressed="true"]': { background: vars.color.fg, color: vars.color.inkFg },
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" },
    },
  },
]);
export const modeNote = style({ color: vars.color.mut, fontSize: vars.type.tiny.size });

/** Attached images: small tags with a remove button. */
export const attach = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, listStyle: "none", margin: 0, padding: 0 });
export const attachTag = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  paddingLeft: vars.space.s4,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.fg,
  fontSize: vars.type.small.size,
  maxWidth: vars.size.measure,
});
export const attachName = style({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
export const attachRemove = style([iconButton, { width: vars.size.pillAction, height: vars.size.pillAction }]);

/** "Forge's brain can't see images" with a Switch button. */
export const hint = style({ display: "flex", alignItems: "center", gap: vars.space.s3, color: vars.color.amberText, fontSize: vars.type.small.size });

/** The / menu: a card above the composer. */
export const slash = style({
  position: "absolute",
  insetInline: 0,
  bottom: "100%",
  marginBottom: vars.space.s3,
  marginInline: "auto",
  width: "100%",
  maxWidth: vars.size.askDialog,
  maxHeight: vars.size.askBar,
  overflowY: "auto",
  padding: `${vars.space.s2} ${vars.space.s4} ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.elevation.e4.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e4.border}`,
  boxShadow: vars.elevation.e4.shadow,
  zIndex: Z.float,
});
export const slashGroup = style({ listStyle: "none", margin: 0, padding: 0 });
export const slashLabel = style({
  display: "block",
  padding: `${vars.space.s3} ${vars.space.s3} ${vars.space.s1}`,
  color: vars.color.mut,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
});
export const slashItem = style({
  display: "flex",
  alignItems: "baseline",
  gap: vars.space.s4,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r1,
  color: vars.color.fg,
  cursor: "pointer",
  selectors: { "&:hover, &[aria-selected=\"true\"]": { background: vars.color.s3 } },
});
export const slashName = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, whiteSpace: "nowrap" });
export const slashDesc = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.mut, fontSize: vars.type.small.size });
export const slashEmpty = style({ margin: 0, padding: vars.space.s4, color: vars.color.mut, fontSize: vars.type.small.size });

/** S07: the status line above the composer; it keeps its height when idle, so nothing jumps. */
export const statusLine = style({
  display: "flex",
  alignItems: "center",
  minWidth: 0,
  minHeight: `calc(${vars.type.status.size} * ${vars.type.status.line})`,
  marginBottom: `calc(${vars.space.s4} * -1)`,
  paddingInline: vars.space.s6,
});

/** S11: a setup card the chat shows itself (the pair card), just above the composer. */
export const cardDock = style({ flex: "none", display: "flex", justifyContent: "center", padding: `${vars.space.s2} ${vars.space.s5}` });

// ------------------------------------------------------------------ P08: the Memory chip (Detailed)

export const memoryWrap = style({ position: "relative", flex: "none" });
export const memoryChip = style([
  press,
  {
    ...quiet,
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s1,
    minHeight: vars.size.badge,
    padding: `0 ${vars.space.s3}`,
    borderRadius: vars.radius.pill,
    background: vars.color.s2,
    // A hairline edge, as the model chip beside it has (P08 review m12).
    border: `${vars.size.hairline} solid ${vars.color.line}`,
    fontSize: vars.type.tiny.size,
    whiteSpace: "nowrap",
    selectors: { "&:hover": { color: vars.color.fg }, "&:focus-visible": focus, '&[aria-expanded="true"]': { color: vars.color.fg, background: vars.color.s3 } },
  },
]);
/** Grows from the chip; never wider than the window, whatever the chip's place. */
export const memoryPop = style({
  position: "absolute",
  top: `calc(100% + ${vars.space.s2})`,
  right: 0,
  zIndex: Z.overlay,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  width: `min(${vars.size.nowPillMax}, calc(100vw - 2 * ${vars.space.s5}))`,
  maxHeight: "70vh",
  overflow: "auto",
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  boxShadow: vars.elevation.e2.shadow,
  selectors: { "&:focus-visible": focus },
});
/** On a phone: the app's bottom sheet, a little shorter. */
export const memorySheet = style({ maxHeight: "70dvh" });
export const memoryTitle = style({
  margin: 0,
  fontFamily: vars.type.ask.family,
  fontSize: vars.type.ask.size,
  fontWeight: vars.type.ask.weight,
  lineHeight: vars.type.ask.line,
  color: vars.color.fg,
});
export const memoryPart = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const memoryHead = style({
  margin: 0,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  lineHeight: vars.type.label.line,
  textTransform: vars.type.label.transform,
  color: vars.color.mut,
});
export const memoryList = style({
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.softFg,
});
globalStyle(`${memoryList} > li`, { padding: `${vars.space.s2} 0`, overflowWrap: "anywhere" });
globalStyle(`${memoryList} > li + li`, { borderTop: `${vars.size.hairline} solid ${vars.color.line}` });
export const memoryNone = style({ margin: 0, fontSize: vars.type.small.size, color: vars.color.mut });
export const meter = style({ position: "relative", height: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3, overflow: "hidden" });
export const meterFill = style({ position: "absolute", inset: 0, borderRadius: vars.radius.pill, transformOrigin: "left", background: vars.color.blue });
