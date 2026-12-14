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
  alignItems: "center",
  gap: vars.space.s4,
  paddingBottom: vars.space.s3,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const who = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 });

export const name = style({ margin: 0, fontSize: vars.type.h2.size, lineHeight: vars.type.h2.line, fontWeight: vars.weight.semibold, color: vars.color.fg });

export const line = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

export const tools = style({ display: "flex", alignItems: "center", gap: vars.space.s3, flexWrap: "wrap", justifyContent: "flex-end" });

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
export const note = style({ display: "flex", alignItems: "center", gap: vars.space.s1, color: vars.color.mut, fontSize: vars.type.tiny.size });
export const noteBad = style([note, { color: vars.color.redText }]);
export const noteIcon = style({ flex: "none" });

/** A bubble on its way reads lighter; one waiting offline is dashed; a refused or stopped one has a red edge. */
globalStyle(`${bubble}[data-pending="sending"], ${bubble}[data-pending="queued"], ${bubble}[data-pending="waiting"]`, { opacity: vars.opacity.pending });
globalStyle(`${bubble}[data-pending="waiting"]`, { borderStyle: "dashed", borderColor: vars.color.line2 });
globalStyle(`${bubble}[data-pending="failed"], ${bubble}[data-pending="stopped"]`, { borderColor: vars.color.red });

/** A pending bubble's pictures, above its words. */
export const bubbleImages = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, marginBottom: vars.space.s2 });
export const bubbleImage = style({ display: "block", maxHeight: vars.size.bubbleImage, maxWidth: "100%", borderRadius: vars.radius.r1 });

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

/** Retry on a refused or stopped send: the main action there, a soft pill (44 px to tap on touch). */
export const retryButton = style([
  press,
  {
    ...quiet,
    display: "inline-flex",
    alignItems: "center",
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    background: vars.color.s3,
    color: vars.color.fg,
    fontSize: vars.type.small.size,
    fontWeight: vars.weight.semibold,
    selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focus },
    "@media": { "(pointer: coarse)": { minHeight: vars.size.control } },
  },
]);

/* ── S05: the composer ─────────────────────────────────────────────── */

/** On compact the composer stands in for the floating ask bar (shell): inset from the edges. */
const compact = "[data-size='compact'] &";

/** Holds the composer and its / menu (the menu floats above it); room under the well. */
export const dock = style({
  position: "relative",
  flex: "none",
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  paddingBottom: vars.space.s5,
  selectors: {
    [compact]: {
      padding: `${vars.space.s2} ${vars.space.s4} calc(${vars.space.s3} + env(safe-area-inset-bottom))`,
    },
  },
});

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
  selectors: {
    "&:focus-within": { boxShadow: `0 0 0 ${vars.size.focus} ${vars.color.focus}, ${vars.elevation.e3.shadow}` },
    [compact]: { paddingLeft: vars.space.s4 },
  },
});

/** The field: grows with the text up to eight lines, then scrolls (script sizes it where field-sizing is missing). */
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
    // The well's ring is the field's: never a second box inside it.
    "&:focus-visible": { outline: "none" },
    "&::placeholder": { fontFamily: vars.type.ask.family, fontStyle: "italic", fontSize: vars.type.ask.size, color: vars.color.mut },
  },
});

/** The row under the field: modes and tools on the left (they may wrap), Stop and Send on the right (never apart). */
/** In a compact window the row tightens so it keeps one line (review UI #10). */
const tightInCompact = { [compact]: { gap: vars.space.s1 } };
export const composerRow = style({ display: "flex", alignItems: "center", gap: vars.space.s2, selectors: tightInCompact });
export const composerTools = style({ display: "flex", alignItems: "center", gap: vars.space.s2, flexWrap: "wrap", minWidth: 0, flex: 1, selectors: tightInCompact });
export const composerActions = style({ display: "flex", alignItems: "center", gap: vars.space.s2, flexWrap: "nowrap", flex: "none", marginLeft: "auto", selectors: tightInCompact });

/** A round icon button (attach, commands). */
export const iconButton = style([
  press,
  {
    ...quiet,
    display: "inline-grid",
    placeItems: "center",
    flex: "none",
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
    "@media": {
      // A mouse needs less than a finger: in a compact window on a fine pointer the icons shrink a little.
      "(pointer: fine)": { selectors: { [compact]: { width: vars.size.toolFine, height: vars.size.toolFine } } },
    },
  },
]);

/** Send and Stop as round icon buttons in a compact window: 44 for a finger, 36 for a mouse. */
const roundInCompact = { [compact]: { justifyContent: "center", width: vars.size.control, minWidth: vars.size.control, padding: 0, gap: 0 } };
const roundFine = {
  "(pointer: fine)": {
    selectors: { [compact]: { width: vars.size.toolFine, minWidth: vars.size.toolFine, minHeight: vars.size.toolFine, height: vars.size.toolFine } },
  },
};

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
    overflow: "hidden",
    transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}, filter ${vars.duration.tap} ${vars.curve.out}`,
    selectors: {
      "&:hover:not(:disabled)": { filter: `brightness(${vars.tint.inkHover})` },
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default", transform: "none" },
      ...roundInCompact,
    },
    "@media": roundFine,
  },
]);
/** Send's icon and word, cross-faded when it turns into Queue. */
export const sendFace = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s2 });

/**
 * Send's and Stop's word. In a compact window only the icon shows, so modes, image, Commands, Stop
 * and Send keep one row (DESIGN §6.5); the word stays in the accessible name.
 */
export const actionWord = style({
  selectors: {
    [compact]: { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" },
  },
});


/** Stop beside Send while a turn runs: the one loud control then. */
export const stopTurn = style([
  press,
  {
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    flex: "none",
    minHeight: vars.size.control,
    padding: `0 ${vars.space.s5}`,
    border: `${vars.size.hairline} solid ${vars.color.redDim}`,
    borderRadius: vars.radius.pill,
    background: vars.color.redDim,
    color: vars.color.redText,
    font: "inherit",
    fontSize: vars.type.button.size,
    fontWeight: vars.type.button.weight,
    whiteSpace: "nowrap",
    cursor: "pointer",
    selectors: {
      "&:hover:not(:disabled)": { background: vars.color.red, color: vars.color.inkFg },
      "&:active": { transform: `scale(${vars.pressScale})` },
      "&:focus-visible": focus,
      "&:disabled": { cursor: "default", opacity: vars.opacity.pending },
      ...roundInCompact,
    },
    "@media": roundFine,
  },
]);

/** The mode pill: Chat · Plan (· Co-worker). The pressed segment is a raised card in light, ink in dark. */
export const modes = style({ display: "inline-flex", flex: "none", gap: vars.space.s1, padding: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3 });
export const mode = style([
  press,
  {
    ...quiet,
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    fontSize: vars.type.small.size,
    fontWeight: vars.weight.semibold,
    whiteSpace: "nowrap",
    selectors: {
      [compact]: { padding: `0 ${vars.space.s3}` },
      "&:hover": { color: vars.color.fg },
      "&:focus-visible": focus,
      '&[aria-pressed="true"]': { background: vars.color.modeOn, color: vars.color.modeOnFg, boxShadow: vars.elevation.e1.shadow },
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" },
    },
    "@media": { "(pointer: coarse)": { minHeight: vars.size.modeTouch } },
  },
]);

/** A one-line note above the field (plan mode from elsewhere, a picture being read, the image hint). */
export const fieldNote = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s2,
  margin: 0,
  minHeight: vars.size.pillAction,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  "@media": { "(pointer: coarse)": { minHeight: vars.size.control } },
});
export const noteGlyph = style({ flex: "none" });

/** "Forge's brain can't see images" with a Switch pill: amber, one short row. */
export const hint = style([fieldNote, { color: vars.color.amberText }]);

/** A small soft pill inside a note (Switch, Open Safety): 28 px, 44 px to touch. */
export const softPill = style([
  press,
  {
    ...quiet,
    display: "inline-flex",
    alignItems: "center",
    flex: "none",
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    background: vars.color.s4,
    color: vars.color.fg,
    fontSize: vars.type.small.size,
    fontWeight: vars.weight.semibold,
    selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focus },
    "@media": { "(pointer: coarse)": { minHeight: vars.size.control } },
  },
]);

/** Attached images: a thumbnail tag each with Remove; one scrolling row on the phone. */
export const attach = style({
  display: "flex",
  flexWrap: "wrap",
  gap: vars.space.s2,
  listStyle: "none",
  margin: 0,
  padding: 0,
  selectors: { [compact]: { flexWrap: "nowrap", overflowX: "auto" } },
});
export const attachTag = style({
  display: "inline-flex",
  alignItems: "center",
  flex: "none",
  gap: vars.space.s2,
  padding: `${vars.space.s1} 0 ${vars.space.s1} ${vars.space.s1}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.fg,
  fontSize: vars.type.small.size,
  maxWidth: vars.size.measure,
});
export const attachThumb = style({ flex: "none", width: vars.size.thumb, height: vars.size.thumb, borderRadius: vars.radius.pill, objectFit: "cover" });
export const attachName = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
export const attachRemove = style([
  iconButton,
  {
    width: vars.size.pillAction,
    height: vars.size.pillAction,
    "@media": { "(pointer: coarse)": { width: vars.size.control, height: vars.size.control } },
  },
]);

/** The / menu: a card above the composer, at most 420 px (60% of the window, 55% on the phone). */
export const slash = style({
  position: "absolute",
  insetInline: 0,
  bottom: "100%",
  marginBottom: vars.space.s3,
  marginInline: "auto",
  width: "100%",
  maxWidth: vars.size.askDialog,
  maxHeight: `min(60dvh, ${vars.size.slashMenu})`,
  overflowY: "auto",
  padding: `${vars.space.s2} ${vars.space.s4} ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.elevation.e4.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e4.border}`,
  boxShadow: vars.elevation.e4.shadow,
  transformOrigin: "bottom center",
  zIndex: Z.float,
  selectors: {
    [compact]: { insetInline: vars.space.s4, width: "auto", maxHeight: `min(55dvh, ${vars.size.slashMenu})` },
  },
});
export const slashGroup = style({ listStyle: "none", margin: 0, padding: 0 });
export const slashLabel = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s2,
  padding: `${vars.space.s3} ${vars.space.s3} ${vars.space.s1}`,
  color: vars.color.mut,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
});
export const slashItem = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s4,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r1,
  color: vars.color.fg,
  cursor: "pointer",
  selectors: {
    "&:hover": { background: vars.color.s4 },
    '&[aria-selected="true"]': { background: vars.color.pick, boxShadow: `inset ${vars.size.focus} 0 0 ${vars.color.focus}` },
  },
});
export const slashName = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, whiteSpace: "nowrap" });
export const slashDesc = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.mut, fontSize: vars.type.small.size });
export const slashEmpty = style({ margin: 0, padding: vars.space.s4, color: vars.color.mut, fontSize: vars.type.small.size });
