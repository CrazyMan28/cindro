/** S07: the job card. A paper card like the S06 asks; blue is live work, amber waits on you. */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import * as ui from "../ui/ui.css";

const shimmer = keyframes({ "0%": { opacity: vars.opacity.disabled }, "50%": { opacity: 1 }, "100%": { opacity: vars.opacity.disabled } });

export const job = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: 0,
  maxWidth: vars.size.measure,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  selectors: {
    // The ghost: a dashed outline until Core's job is known.
    '&[aria-busy="true"]': { borderStyle: "dashed", borderColor: vars.color.line2, boxShadow: "none" },
    '&[data-state="running"], &[data-state="queued"]': { borderColor: vars.color.blueDim },
    '&[data-state="needs_input"]': { borderColor: vars.color.amber },
    // The status line's jump focuses the card: a ring only for keyboard users.
    "&:focus": { outline: "none" },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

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

export const tail = style({
  margin: 0,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r1,
  background: vars.color.s2,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  lineHeight: vars.type.mono.line,
  color: vars.color.text,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
});
export const tailLine = style({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

export const steps = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s1, borderTop: `${vars.size.hairline} solid ${vars.color.line}`, paddingTop: vars.space.s3 });
export const step = style({ display: "flex", gap: vars.space.s2, alignItems: "baseline", color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const stepMark = style({
  flex: "none",
  color: vars.color.mut,
  selectors: { '&[data-ok="true"]': { color: vars.color.greenText }, '&[data-ok="false"]': { color: vars.color.redText } },
});

export const actions = style({ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: vars.space.s3 });
export const stop = style([ui.button.secondary]);
export const allow = style([ui.button.primary]);
export const deny = style([ui.button.danger]);
