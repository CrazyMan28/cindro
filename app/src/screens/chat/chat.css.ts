/**
 * The chat (S04) in B+ "Paper plus": a serif name over the thread, the bot's words as plain
 * reading text, yours in the one ink-filled bubble, quiet tool and usage rows, soft chips, and
 * a thread padded clear of the phone's floating ask bar.
 */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { app } from "../../shell/shell.css";
import { Z } from "../../shell/layout";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };
const press = { transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}, opacity ${vars.duration.tap} ${vars.curve.out}` };
const quiet = {
  border: "none",
  background: "transparent",
  color: vars.color.mut,
  font: "inherit",
  cursor: "pointer",
};
const pressed = { transform: `scale(${vars.pressScale})` };

/** The phone layout (the shell's compact size). */
const compact = `${app}[data-size='compact'] &`;
/** Under reduced motion (the OS, or Cindro's own setting). */
const calmRoot = ':root[data-motion="reduced"] &';
const calmMedia = "(prefers-reduced-motion: reduce)";

/**
 * Touch: at least a 44 px hit area around a small control, its look unchanged (MOTION §4). The
 * control must be `position: relative`.
 */
const hit = {
  "(pointer: coarse)": {
    selectors: {
      "&::after": { content: '""', position: "absolute", inset: `min(0%, calc(50% - ${vars.size.control} / 2))` },
    },
  },
} as const;

/** The page: header, strip, then the thread filling the rest. */
export const space = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  height: "100%",
  minHeight: 0,
  maxWidth: vars.size.page,
  margin: "0 auto",
  width: "100%",
});

export const head = style({
  display: "flex",
  flexWrap: "nowrap",
  alignItems: "center",
  gap: vars.space.s4,
  padding: `${vars.space.s6} ${vars.space.s6} ${vars.space.s3}`,
  selectors: { [compact]: { gap: vars.space.s3, padding: `${vars.space.s4} ${vars.space.s6} ${vars.space.s2}` } },
});

/** On medium and compact the header face opens the bot's panel (S08). */
export const faceOpen = style({
  flex: "none",
  display: "grid",
  placeItems: "center",
  minWidth: vars.size.control,
  minHeight: vars.size.control,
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

/** The name and the live line: shrinks first, so the line ellipsises instead of vanishing. */
export const who = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 });

/** The bot's name in the display serif (B+ `.b-chead .b-name`). */
export const name = style({
  margin: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: vars.type.h1.family,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  lineHeight: vars.type.h1.line,
  letterSpacing: vars.type.h1.tracking,
  color: vars.color.fg,
  selectors: {
    [compact]: {
      fontSize: vars.type.title.size,
      lineHeight: vars.type.title.line,
      letterSpacing: vars.type.title.tracking,
    },
  },
});

export const line = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  minHeight: `calc(${vars.type.small.size} * ${vars.type.small.line})`,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

export const tools = style({ display: "flex", flexWrap: "nowrap", flexShrink: 0, alignItems: "center", gap: vars.space.s2 });

/** The model chip (B+ `.b-modelchip`): sans, soft. A small amber dot when it isn't the one asked for. */
export const model = style([
  press,
  {
    ...quiet,
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    minHeight: vars.size.pillAction,
    maxWidth: vars.size.measure,
    padding: `0 ${vars.space.s3}`,
    borderRadius: vars.radius.pill,
    background: vars.color.s4,
    color: vars.color.mut,
    fontSize: vars.type.tiny.size,
    fontWeight: vars.weight.medium,
    cursor: "default",
    selectors: {
      '&[data-tap="true"]': { cursor: "pointer" },
      '&[data-tap="true"]:hover': { background: vars.color.s4Hover, color: vars.color.fg },
      '&[data-tap="true"]:active': pressed,
      "&:focus-visible": focus,
      // Phone: the header keeps the bot's name. The model the session asked for is left out;
      // a fallback keeps only its amber dot (the name is in the title and the tap).
      [`${app}[data-size='compact'] &:not([data-tap="true"])`]: { display: "none" },
    },
    "@media": hit,
  },
]);

export const modelName = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", selectors: { [compact]: { display: "none" } } });
export const modelDot = style({ flex: "none", width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.amber });

export const modelWrap = style({ position: "relative", display: "inline-flex", minWidth: 0 });

/** The tap on a fallback chip: one line under it saying what runs and that Core gives no reason. */
export const modelWhy = style({
  position: "absolute",
  top: `calc(100% + ${vars.space.s2})`,
  right: 0,
  zIndex: 1,
  width: "max-content",
  maxWidth: vars.size.measure,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  boxShadow: vars.elevation.e2.shadow,
  borderRadius: vars.radius.r2,
  background: vars.color.amberDim,
  color: vars.color.amberText,
  fontSize: vars.type.small.size,
});

/** Simple · Detailed: a two-part pill (B+ `.b-modes`); the lit part is what the thread shows. */
export const modes = style([
  press,
  {
    ...quiet,
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    padding: vars.size.knobInset,
    borderRadius: vars.radius.pill,
    background: vars.color.s4,
    fontSize: vars.type.tiny.size,
    fontWeight: vars.weight.medium,
    selectors: { "&:focus-visible": focus, "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" } },
    "@media": hit,
  },
]);

export const mode = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.toggleH,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  color: vars.color.mut,
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[data-on="true"]': { background: vars.color.s1, color: vars.color.fg, boxShadow: vars.elevation.e1.shadow },
    [`${modes}:hover &:not([data-on="true"])`]: { color: vars.color.fg },
  },
});

/** Today (the executive's chat only): a soft line, or a small pill when folded. */
export const today = style({
  display: "flex",
  alignItems: "center",
  alignSelf: "flex-start",
  gap: vars.space.s3,
  maxWidth: `calc(100% - ${vars.space.s6} * 2)`,
  margin: `0 ${vars.space.s6}`,
  padding: `${vars.space.s1} ${vars.space.s1} ${vars.space.s1} ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s1,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
  selectors: { '&[data-folded="true"]': { padding: vars.space.s1 } },
});

export const todayLine = style({ minWidth: 0, display: "flex", alignItems: "center", gap: vars.space.s3, flexWrap: "wrap" });
export const todayNeeds = style({
  color: vars.color.terraText,
  fontWeight: vars.weight.medium,
  textDecoration: "none",
  borderRadius: vars.radius.r1,
  selectors: { "&:hover": { textDecoration: "underline" }, "&:focus-visible": focus },
});
export const todayToggle = style([
  press,
  {
    ...quiet,
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s1,
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s3}`,
    borderRadius: vars.radius.pill,
    fontSize: vars.type.small.size,
    selectors: { "&:hover": { color: vars.color.fg, background: vars.color.s4 }, "&:active": pressed, "&:focus-visible": focus },
    "@media": hit,
  },
]);
export const chevron = style({
  flex: "none",
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { '[aria-expanded="true"] > &': { transform: "rotate(180deg)" } },
});

/** The scrolling thread. Reachable from the keyboard (arrows, PgUp/PgDn scroll it). */
export const scroller = style({
  position: "relative",
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  overscrollBehavior: "contain",
  // Both edges, so the bubbles' right edge lines up with the header's.
  scrollbarGutter: "stable both-edges",
  paddingInline: vars.space.s6,
  borderRadius: vars.radius.r1,
  // On a phone too the items (a job card's edge most of all) never touch the screen's edge (S07).
  selectors: { "&:focus-visible": { ...focus, outlineOffset: `calc(${vars.size.focus} * -1)` } },
});

export const rows = style({ position: "relative", width: "100%" });

/**
 * Room under the last row: on the phone the floating ask bar (Now pill, gap, bar, padding) sits
 * over the thread's end, so the last reply and its chips stay clear of it.
 */
export const endSpace = style({
  height: vars.space.s6,
  selectors: { [compact]: { height: `calc(${vars.space.s7} + ${vars.size.chip} + ${vars.space.s3} + ${vars.size.control} + ${vars.space.s5})` } },
});

export const slot = style({ position: "absolute", top: 0, left: 0, width: "100%", paddingBottom: vars.space.s5 });

/** Load earlier: the first row of the thread, so it shows when you reach the top (B+ `.b-loadearlier`). */
export const more = style({ display: "flex", justifyContent: "center", alignItems: "flex-start", paddingTop: vars.space.s2 });

export const moreButton = style([
  press,
  {
    ...quiet,
    position: "relative",
    minHeight: vars.size.chip,
    padding: `0 ${vars.space.s5}`,
    borderRadius: vars.radius.pill,
    background: vars.color.s1,
    boxShadow: `${vars.elevation.e1.shadow}, inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
    fontSize: vars.type.small.size,
    selectors: {
      "&:hover": { color: vars.color.fg, background: vars.color.s4 },
      "&:active": pressed,
      "&:focus-visible": focus,
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" },
    },
    "@media": hit,
  },
]);

/** Content-shaped outlines while the first page loads: bubbles left and right. */
export const ghosts = style({ paddingTop: vars.space.s6 });
globalStyle(`${ghosts} > [role="status"]`, { gap: vars.space.s6 });
// The outline bubbles are the Skeleton's first four bars (Thread's GHOSTS); a slow note follows them.
globalStyle(`${ghosts} > [role="status"] > :nth-child(odd):nth-child(-n+4)`, { width: "70%", height: `calc(${vars.space.s6} * 2)`, borderRadius: vars.radius.r2 });
globalStyle(`${ghosts} > [role="status"] > :nth-child(even):nth-child(-n+4)`, {
  alignSelf: "flex-end",
  width: "45%",
  height: `calc(${vars.space.s6} + ${vars.space.s3})`,
  borderRadius: `${vars.radius.card} ${vars.radius.card} ${vars.radius.tail} ${vars.radius.card}`,
});

/** A message: yours on the right in the ink bubble, the bot's as plain reading text. */
export const msg = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  alignItems: "flex-start",
  selectors: { '&[data-role="user"]': { alignItems: "flex-end" } },
});

/** The bot's words (B+ `.b-m-bot .b-said`): no box, a comfortable reading line. */
export const bubble = style({
  maxWidth: "92%",
  color: vars.color.text,
  fontSize: vars.type.said.size,
  lineHeight: vars.type.said.line,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  selectors: {
    // Yours (B+ `.b-m-me .b-bub`): the one ink-filled shape in the thread, with a tail corner.
    [`${msg}[data-role="user"] &`]: {
      maxWidth: "78%",
      padding: `${vars.space.s3} ${vars.space.s5}`,
      borderRadius: `${vars.radius.card} ${vars.radius.card} ${vars.radius.tail} ${vars.radius.card}`,
      background: vars.color.fg,
      color: vars.color.inkFg,
      fontSize: vars.type.body.size,
      lineHeight: vars.type.body.line,
    },
    // An aside (Detailed): the bot thinking aloud, quieter and set in.
    [`${msg}[data-aside="true"] &`]: {
      paddingInlineStart: vars.space.s4,
      borderInlineStart: `${vars.size.dotLine} solid ${vars.color.line2}`,
      color: vars.color.mut,
      fontSize: vars.type.body.size,
    },
  },
});

/**
 * Copy (and "Stopped here"): under the text, on the text's edge. With a mouse it shows when you
 * point at or tab into the message, keeping its space; on touch it stays, small.
 */
export const msgFoot = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.pillAction,
  color: vars.color.faint,
  fontSize: vars.type.tiny.size,
  "@media": {
    "(hover: hover) and (pointer: fine)": {
      opacity: 0,
      transition: `opacity ${vars.duration.tap} ${vars.curve.out}`,
      selectors: {
        [`${msg}:hover &, ${msg}:focus-within &`]: { opacity: 1 },
        // A stopped reply keeps its mark in sight, and so does "Sending…" or "Stopping…".
        [`${msg}[data-partial="true"] &, ${msg}[aria-busy="true"] &`]: { opacity: 1 },
      },
    },
  },
});

/** Copy in a message's foot: small, its label on the text's edge. */
export const copy = style({
  position: "relative",
  selectors: {
    "&[data-variant]": {
      minHeight: vars.size.pillAction,
      padding: `0 ${vars.space.s2}`,
      marginInline: `calc(${vars.space.s2} * -1)`,
      fontSize: vars.type.tiny.size,
      fontWeight: vars.weight.medium,
    },
  },
  "@media": hit,
});

export const stoppedHere = style({ color: vars.color.mut, fontStyle: "italic" });

export const cut = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.tiny.size });

const blink = keyframes({ "0%, 100%": { opacity: 1 }, "50%": { opacity: 0 } });
const rise = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

/** The reply as it streams: a thin terra caret at the end (B+ `.b-caret`). */
export const streaming = style({
  selectors: {
    "&::after": {
      content: '""',
      display: "inline-block",
      width: vars.size.caret,
      height: "1.05em",
      marginInlineStart: vars.size.caret,
      verticalAlign: "text-bottom",
      background: vars.color.terra,
      animation: `${blink} ${vars.duration.caret} steps(1) infinite`,
    },
    // Stopping: the turn freezes at once, the caret gone.
    '&[data-stopping="true"]::after': { display: "none" },
    [`${calmRoot}::after`]: { animation: "none" },
  },
  "@media": { [calmMedia]: { selectors: { "&::after": { animation: "none" } } } },
});

/** The words that just arrived fade in (MOTION §3.9), word chunk by word chunk. */
export const fresh = style({
  animation: `${rise} ${vars.duration.fade} ${vars.curve.out}`,
  selectors: { [calmRoot]: { animation: "none" } },
  "@media": { [calmMedia]: { animation: "none" } },
});

const sheen = keyframes({ from: { backgroundPosition: "200% 0" }, to: { backgroundPosition: "-200% 0" } });

/** "Thinking… Ns" (B+ `.b-think`): italic serif, a chevron, a soft shimmer while it counts. */
export const thinking = style([
  press,
  {
    ...quiet,
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s3} 0 0`,
    borderRadius: vars.radius.pill,
    fontFamily: vars.type.ask.family,
    fontSize: vars.type.ask.size,
    lineHeight: vars.type.ask.line,
    fontStyle: "italic",
    selectors: { "&:hover": { color: vars.color.fg }, "&:focus-visible": focus },
    "@media": hit,
  },
]);

export const thinkingLive = style({
  backgroundImage: `linear-gradient(90deg, ${vars.color.mut} 30%, ${vars.color.fg} 50%, ${vars.color.mut} 70%)`,
  backgroundSize: "200% 100%",
  backgroundClip: "text",
  WebkitBackgroundClip: "text",
  color: "transparent",
  animation: `${sheen} ${vars.duration.shimmer} linear infinite`,
  selectors: { [calmRoot]: { animation: "none", color: vars.color.mut, backgroundImage: "none" } },
  "@media": { [calmMedia]: { animation: "none", color: vars.color.mut, backgroundImage: "none" } },
});

export const thinkingText = style({
  margin: `${vars.space.s1} 0 0`,
  padding: `${vars.space.s1} ${vars.space.s4}`,
  borderInlineStart: `${vars.size.dotLine} solid ${vars.color.line2}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
});

/** Reply chips, under the bot's question; one scrolling row on the phone. */
export const chips = style({
  display: "flex",
  flexWrap: "wrap",
  gap: vars.space.s2,
  marginTop: vars.space.s2,
  selectors: {
    [compact]: {
      flexWrap: "nowrap",
      overflowX: "auto",
      scrollbarWidth: "none",
      // Room for the 44 px touch area above and below the chips.
      paddingBlock: `calc((${vars.size.control} - ${vars.size.chip}) / 2)`,
      marginInline: `calc(${vars.space.s6} * -1)`,
      paddingInline: vars.space.s6,
    },
  },
});

/** A reply chip (B+ `.b-chip`): paper, a fine ring; soft on hover, deeper on press. */
export const chip = style([
  press,
  {
    position: "relative",
    flex: "none",
    minHeight: vars.size.chip,
    padding: `0 ${vars.space.s4}`,
    border: "none",
    borderRadius: vars.radius.pill,
    background: vars.color.s1,
    boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
    color: vars.color.fg,
    font: "inherit",
    fontSize: vars.type.chip.size,
    fontWeight: vars.type.chip.weight,
    whiteSpace: "nowrap",
    cursor: "pointer",
    selectors: { "&:hover": { background: vars.color.s4 }, "&:active": { ...pressed, background: vars.color.s4Hover }, "&:focus-visible": focus },
    "@media": hit,
  },
]);

/** Usage, card markers: small and quiet (Detailed). */
export const meta = style({
  display: "flex",
  alignItems: "baseline",
  gap: vars.space.s3,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
});

export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, color: vars.color.fg });

/** A tool row (Detailed): a disclosure with a status dot; it opens to the args and the output. */
export const tool = style([
  press,
  {
    ...quiet,
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    maxWidth: "100%",
    minHeight: vars.size.pillAction,
    padding: `0 ${vars.space.s3} 0 0`,
    borderRadius: vars.radius.pill,
    fontSize: vars.type.small.size,
    selectors: { "&:hover": { color: vars.color.fg }, "&:focus-visible": focus },
    "@media": hit,
  },
]);

export const toolDot = style({
  flex: "none",
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.blue,
  selectors: { '&[data-ok="true"]': { background: vars.color.green }, '&[data-ok="false"]': { background: vars.color.red } },
});

export const toolBody = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, marginTop: vars.space.s1, maxWidth: vars.size.lede });
export const toolLabel = style({ color: vars.color.faint, fontSize: vars.type.tiny.size });
export const toolArgs = style({
  margin: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  color: vars.color.text,
});

export const toolOut = style({
  margin: 0,
  padding: vars.space.s3,
  maxHeight: vars.size.diffMax,
  overflow: "auto",
  borderRadius: vars.radius.r2,
  background: vars.color.term,
  color: vars.color.termFg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
});

export const ok = style({ color: vars.color.greenText });
export const bad = style({ color: vars.color.redText });

/** "Stopped" and "Stopping…": a word between two hairlines. */
export const stopped = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s4,
  margin: 0,
  color: vars.color.faint,
  fontSize: vars.type.small.size,
  selectors: { "&::before, &::after": { content: '""', flex: 1, borderTop: `${vars.size.hairline} solid ${vars.color.line}` } },
});

/** A failed turn: a paper card with a red rule, what happened, and one way on. */
export const error = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s3,
  maxWidth: `min(100%, ${vars.size.lede})`,
  padding: `${vars.space.s4} ${vars.space.s5}`,
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  borderInlineStart: `${vars.size.underline} solid ${vars.color.red}`,
  boxShadow: vars.elevation.e1.shadow,
  color: vars.color.text,
  fontSize: vars.type.small.size,
});

export const errorText = style({ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" });

/** "Caught up · N new": a pill over the thread's bottom edge, an arrow saying "down here". */
export const caught = style([
  press,
  {
    position: "absolute",
    insetInline: 0,
    bottom: vars.space.s4,
    zIndex: 1,
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    margin: "0 auto",
    width: "fit-content",
    minHeight: vars.size.chip,
    padding: `0 ${vars.space.s4}`,
    border: "none",
    borderRadius: vars.radius.pill,
    background: vars.color.fg,
    color: vars.color.inkFg,
    font: "inherit",
    fontSize: vars.type.small.size,
    fontWeight: vars.weight.medium,
    cursor: "pointer",
    boxShadow: vars.elevation.e2.shadow,
    selectors: {
      "&:hover": { background: vars.color.text },
      "&:active": pressed,
      "&:focus-visible": focus,
      // Above the floating ask bar on the phone.
      [compact]: { bottom: `calc(${vars.space.s7} + ${vars.size.chip} + ${vars.space.s3} + ${vars.size.control} + ${vars.space.s5})` },
    },
    "@media": hit,
  },
]);

/** "Needs your OK ↓" (S06): a new card arrived below where you are reading. */
export const newCard = style([
  caught,
  {
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    "::before": { content: '""', width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.needsYouOnInk },
  },
]);

/** A transcript card whose ask is over: one quiet line in its place. */
export const askedLine = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });

export const threadWrap = style({ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" });

/* ── S05: the pending-send note on a bubble ─────────────────────────── */

/** "Sending…", "Waiting to send …", "Will send after this step": under the user's bubble. */
export const note = style({ display: "flex", alignItems: "center", gap: vars.space.s1, color: vars.color.mut, fontSize: vars.type.tiny.size });
export const noteBad = style([note, { color: vars.color.redText }]);
export const noteIcon = style({ flex: "none" });

/** A bubble on its way reads lighter (B+ `.b-m-me.waiting`); one waiting offline is dashed; a refused or stopped one has a red edge. */
globalStyle(`${bubble}[data-pending="sending"], ${bubble}[data-pending="queued"], ${bubble}[data-pending="waiting"]`, { opacity: vars.opacity.waiting });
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

/* On compact the composer stands in for the floating ask bar (shell): inset from the edges. */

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
export const sendFace = style({ gridArea: "1 / 1", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: vars.space.s2 });
/** A chat card's slot: the card leaving and its receipt arriving share one cell while they cross. */
export const cardStack = style({ display: "grid" });
export const cardStage = style({ gridArea: "1 / 1", minWidth: 0 });
/** The one cell Send's faces share while they cross-fade. */
export const sendStack = style({ display: "inline-grid", alignItems: "center" });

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
      "&:disabled": { cursor: "default", opacity: vars.opacity.waiting },
      ...roundInCompact,
    },
    "@media": roundFine,
  },
]);

/** The mode pill: Chat · Plan (· Co-worker). The pressed segment is a raised card in light, ink in dark. */
export const chatModes = style({ display: "inline-flex", flex: "none", gap: vars.space.s1, padding: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3 });
export const chatMode = style([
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
  maxHeight: `min(${vars.viewport.slashMenu}, ${vars.size.slashMenu})`,
  overflowY: "auto",
  padding: `${vars.space.s2} ${vars.space.s4} ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.elevation.e4.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e4.border}`,
  boxShadow: vars.elevation.e4.shadow,
  transformOrigin: "bottom center",
  zIndex: Z.float,
  selectors: {
    [compact]: { insetInline: vars.space.s4, width: "auto", maxHeight: `min(${vars.viewport.slashMenuCompact}, ${vars.size.slashMenu})` },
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

/** S07: the status line above the composer; it keeps its height when idle, so nothing jumps. */
export const statusBar = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minWidth: 0,
  minHeight: `calc(${vars.type.status.size} * ${vars.type.status.line})`,
  marginBottom: `calc(${vars.space.s4} * -1)`,
  paddingInline: vars.space.s6,
});
export const statusLine = style({ display: "flex", alignItems: "center", flex: 1, minWidth: 0 });
/** The line as a tap target: it goes to the task's card. */
export const statusJump = style({
  display: "flex",
  minWidth: 0,
  maxWidth: "100%",
  padding: 0,
  border: "none",
  background: "none",
  color: "inherit",
  font: "inherit",
  textAlign: "start",
  cursor: "pointer",
  borderRadius: vars.radius.r1,
  selectors: { "&:hover": { color: vars.color.text }, "&:focus-visible": focus },
});
/** Stop for the whole chat, once the turn has ended with tasks still going. */
export const statusStop = style([
  press,
  {
    flex: "none",
    minHeight: vars.size.control,
    padding: `0 ${vars.space.s4}`,
    border: `${vars.size.hairline} solid ${vars.color.redDim}`,
    borderRadius: vars.radius.pill,
    background: "none",
    color: vars.color.redText,
    font: "inherit",
    fontSize: vars.type.button.size,
    fontWeight: vars.type.button.weight,
    cursor: "pointer",
    selectors: {
      "&:hover": { background: vars.color.redDim },
      "&:focus-visible": focus,
      "&:disabled": { opacity: vars.opacity.disabled, cursor: "default" },
    },
  },
]);

/** The empty and error states in the thread's place. */
export const state = style({ paddingTop: vars.space.s8 });

/** A card a chat puts up on an intent (S11): left-aligned like every other card in the thread. */
export const cardDock = style({ flex: "none", display: "flex", justifyContent: "flex-start", padding: `${vars.space.s2} ${vars.space.s5}` });
/** The setup chat's face: the shared element Wake's face glides into. */
export const stageFace = style({ display: "inline-grid", flexShrink: 0 });

/** A setup card from a part of setup that's over: one quiet line, nothing to press (S11 M6). */
export const leftOver = style({ margin: 0, color: vars.color.faint, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
