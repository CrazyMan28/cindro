/** S07: the job card. A paper card like the S06 asks; blue is live work, amber waits on you. */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import * as ui from "../ui/ui.css";

const shimmer = keyframes({ "0%": { opacity: vars.opacity.disabled }, "50%": { opacity: 1 }, "100%": { opacity: vars.opacity.disabled } });

export const job = style({
  margin: 0,
  maxWidth: vars.size.measure,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  selectors: {
    // The ghost: a dashed outline until Core's job is known.
    // `mut` keeps the dashed edge at 3:1 or more: it is the only "starting" cue.
    '&[aria-busy="true"]': { borderStyle: "dashed", borderColor: vars.color.mut, boxShadow: "none" },
    // Live work: a blue inline-start edge, like S06's approval card's amber one.
    '&[data-state="running"], &[data-state="queued"]': { borderInlineStart: `${vars.size.underline} solid ${vars.color.blue}` },
    '&[data-state="needs_input"]': { borderColor: vars.color.amber },
    // The status line's jump focuses the card: a ring only for keyboard users.
    "&:focus": { outline: "none" },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

export const inner = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, minWidth: 0 });

export const head = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
export const icon = style({ flex: "none", color: vars.color.mut });
export const kind = style({
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: vars.color.mut,
  fontSize: vars.type.small.size,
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
  selectors: {
    '&[data-tone="live"]': { background: vars.color.blueDim, color: vars.color.blueText },
    '&[data-tone="needs"]': { background: vars.color.amberDim, color: vars.color.amberText },
    '&[data-tone="good"]': { background: vars.color.greenDim, color: vars.color.greenText },
    '&[data-tone="bad"]': { background: vars.color.redDim, color: vars.color.redText },
  },
});

export const title = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.type.ask.family,
  fontSize: vars.type.ask.size,
  lineHeight: vars.type.ask.line,
  overflowWrap: "anywhere",
  // Simple: two lines at most (the whole title is its tooltip, and shows in Detailed).
  selectors: { '[data-detail="simple"] &': { maxHeight: `calc(${vars.type.ask.size} * ${vars.type.ask.line} * 2)`, overflow: "hidden" } },
});

export const status = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  fontVariantNumeric: vars.type.timer.numeric,
  selectors: { '[aria-busy="true"] &': { color: vars.color.mut, animation: `${shimmer} ${vars.duration.breathe} ${vars.curve.soft} infinite` } },
});

export const body = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  overflowWrap: "anywhere",
  whiteSpace: "pre-wrap",
});
export const bad = style([body, { color: vars.color.redText }]);
export const quietLine = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, overflowWrap: "anywhere" });
/** An in-place fix Core's reason points at (Open Connected). */
export const fixLink = style({
  alignSelf: "flex-start",
  color: vars.color.blueText,
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  textDecoration: "underline",
  textUnderlineOffset: vars.size.focusGap,
  borderRadius: vars.radius.r1,
  selectors: { "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } },
});

/** Which step a running job is on: a page that flips when Core counts another (MOTION §3.7). */
export const statusRow = style({ display: "flex", alignItems: "baseline", gap: vars.space.s3, minWidth: 0 });
export const page = style({ flex: "none", perspective: vars.size.page, color: vars.color.mut, fontSize: vars.type.small.size });
export const pageFace = style({ display: "inline-block", transformOrigin: "top center", fontVariantNumeric: vars.type.timer.numeric });

/** Live work's hairline in the bot's blue: Core reports no total, so it moves without a percentage. */
const sweep = keyframes({ "0%": { transform: "translateX(-100%)" }, "100%": { transform: "translateX(100%)" } });
export const hairline = style({
  position: "relative",
  display: "block",
  height: vars.size.focus,
  overflow: "hidden",
  borderRadius: vars.radius.pill,
  background: vars.color.blueDim,
  selectors: {
    "&::after": { content: '""', position: "absolute", inset: 0, background: vars.color.blue, animation: `${sweep} ${vars.duration.breathe} ${vars.curve.soft} infinite` },
  },
});

/** The B+ terminal: its own dark well, new lines sliding up under a soft top mask. */
export const tail = style({
  margin: 0,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r1,
  background: vars.color.term,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  lineHeight: vars.type.mono.line,
  color: vars.color.termFg,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  maskImage: `linear-gradient(to bottom, transparent, ${vars.color.term} ${vars.space.s3})`,
});
/** A line wraps (never cut sideways) and shows at most two rows. */
export const tailLine = style({
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  overflow: "hidden",
  maxHeight: `calc(${vars.type.mono.size} * ${vars.type.mono.line} * 2)`,
  selectors: { '&[data-ok="true"]': { color: vars.color.termOk } },
});

export const steps = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2, borderTop: `${vars.size.hairline} solid ${vars.color.line}`, paddingTop: vars.space.s3 });
export const step = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, minWidth: 0 });
export const stepHead = style({ display: "flex", gap: vars.space.s2, alignItems: "baseline", minWidth: 0, overflowWrap: "anywhere" });
export const stepMark = style({
  flex: "none",
  width: "1em",
  textAlign: "center",
  color: vars.color.mut,
  selectors: {
    '&[data-ok="true"]': { color: vars.color.greenText },
    '&[data-ok="false"]': { color: vars.color.redText },
    '&[data-current="true"]': { color: vars.color.blueText },
  },
});
export const stepTime = style({ flex: "none", order: 1, marginInlineStart: "auto", color: vars.color.mut, fontVariantNumeric: vars.type.timer.numeric });
export const stepDetail = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, paddingInlineStart: `calc(1em + ${vars.space.s2})`, minWidth: 0 });
export const stepCode = style({
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  color: vars.color.mut,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
});

/** The receipt a finished card collapses into: a tap shows the whole card again. */
export const receipt = style({
  alignSelf: "flex-start",
  maxWidth: "100%",
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  cursor: "pointer",
  borderRadius: vars.radius.pill,
  selectors: { "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } },
});

export const actions = style({ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: vars.space.s3 });
export const stop = style([ui.button.secondary]);
export const allow = style([ui.button.primary]);
export const deny = style([ui.button.danger]);
