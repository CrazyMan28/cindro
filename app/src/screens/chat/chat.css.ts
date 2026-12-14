/** The chat (S04): header, Today strip, the virtualized thread, bubbles, thinking, chips, cards. */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";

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

/** Stop: the one loud control while a turn runs. */
export const stop = style([
  press,
  {
    border: `${vars.size.hairline} solid ${vars.color.redDim}`,
    borderRadius: vars.radius.pill,
    padding: `${vars.space.s1} ${vars.space.s4}`,
    background: vars.color.redDim,
    color: vars.color.redText,
    font: "inherit",
    fontSize: vars.type.small.size,
    cursor: "pointer",
    selectors: { "&:hover": { background: vars.color.red, color: vars.color.inkFg }, "&:active": { transform: `scale(${vars.pressScale})` }, "&:focus-visible": focus },
  },
]);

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
