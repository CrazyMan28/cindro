/** Settings › Connected (P03): paper cards like You's, rows that fold open in place. */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";
import * as ui from "../../../ui/ui.css";

const focus = {
  outline: `${vars.size.focus} solid ${vars.color.focus}`,
  outlineOffset: vars.size.focusGap,
} as const;

export const head = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s3, flexWrap: "wrap" });
export const line = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "anywhere" });
export const hint = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line });
export const waiting = style({ margin: 0, color: vars.color.terraText, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "anywhere" });
export const good = style({ margin: 0, color: vars.color.greenText, fontSize: vars.type.small.size });

export const list = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const item = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});

export const itemHead = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3 });
export const itemText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0, overflowWrap: "anywhere" });
export const itemName = style({
  margin: 0,
  color: vars.color.fg,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  fontWeight: vars.weight.semibold,
});
export const itemSub = style({ color: vars.color.mut, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line });

export const buttons = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center" });
export const small = style([ui.button.secondary]);
export const quiet = style([ui.button.quiet]);
export const primary = style([ui.button.primary]);
export const danger = style([ui.button.danger]);

const foldIn = keyframes({ from: { opacity: 0, transform: `translateY(calc(${vars.space.s2} * -1))` }, to: { opacity: 1, transform: "none" } });

/** A fold: what Open, More or Browse shows, entering softly. */
export const fold = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  minWidth: 0,
  "@media": {
    "(prefers-reduced-motion: no-preference)": {
      animation: `${foldIn} ${vars.duration.card} ${vars.curve.out}`,
    },
  },
});

export const form = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: 0,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  minWidth: 0,
});
export const legend = style({ padding: 0, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.semibold });
export const label = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, color: vars.color.mut, fontSize: vars.type.chip.size, minWidth: 0 });
export const input = style({
  minHeight: vars.size.control,
  minWidth: 0,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});

/** Who can use an account: a group per bot, its ticks in a wrapping row. */
export const who = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, margin: 0, padding: 0, border: "none", minWidth: 0 });
export const whoBot = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, margin: 0, padding: 0, border: "none", minWidth: 0 });
export const whoName = style({ padding: 0, marginRight: vars.space.s2, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
export const tick = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s4,
  color: vars.color.text,
  fontSize: vars.type.chip.size,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:has(input:checked)": { background: vars.color.s3, color: vars.color.fg }, "&:has(input:focus-visible)": focus },
});
export const tickBox = style({ margin: 0, accentColor: vars.color.greenText });

export const switchTrack = style({
  position: "relative",
  flex: "none",
  width: `calc(${vars.size.chip} * 1.75)`,
  height: vars.size.chip,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&[aria-checked='true']": { background: vars.color.greenText },
    "&:focus-visible": focus,
    "&:disabled": { cursor: "progress" },
    "&[aria-disabled='true']": { opacity: vars.opacity.disabled, cursor: "not-allowed" },
  },
  // A finger needs a bigger target than a pointer (P09 review).
  "@media": { "(pointer: coarse)": { height: vars.size.control, width: `calc(${vars.size.control} * 1.75)` } },
});
export const switchKnob = style({
  position: "absolute",
  top: vars.size.hairline,
  left: vars.size.hairline,
  width: `calc(${vars.size.chip} - ${vars.size.hairline} * 2)`,
  height: `calc(${vars.size.chip} - ${vars.size.hairline} * 2)`,
  borderRadius: vars.radius.pill,
  // Off is a light knob on a grey track, so it never reads as on (a dark knob looked filled in light).
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${switchTrack}[aria-checked='true'] &`]: { transform: `translateX(calc(${vars.size.chip} * 0.75))`, background: vars.color.inkFg } },
  "@media": {
    "(pointer: coarse)": {
      width: `calc(${vars.size.control} - ${vars.size.hairline} * 2)`,
      height: `calc(${vars.size.control} - ${vars.size.hairline} * 2)`,
      selectors: { [`${switchTrack}[aria-checked='true'] &`]: { transform: `translateX(calc(${vars.size.control} * 0.75))` } },
    },
  },
});

export const badge = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s4,
  color: vars.color.mut,
  fontSize: vars.type.chip.size,
  width: "fit-content",
});
export const badgeGood = style([badge, { color: vars.color.greenText }]);
export const subhead = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size, fontWeight: vars.type.chip.weight, letterSpacing: vars.type.chip.tracking });
