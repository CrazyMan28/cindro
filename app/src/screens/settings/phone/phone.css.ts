/** Settings › Connected › Phone calls (P09): the Connected tile's paper cards, plus the setup checklist. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

/** One checklist step: a mark, the words, and Done / Not yet. */
export const step = style({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr) auto",
  alignItems: "start",
  gap: vars.space.s3,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});
export const mark = style({
  width: vars.space.s3,
  height: vars.space.s3,
  marginTop: vars.space.s2,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.mut}`,
  transition: `background ${vars.duration.tap} ${vars.curve.out}, border-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&[data-ok='true']": { background: vars.color.greenText, borderColor: vars.color.greenText } },
});
export const stepBody = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });
export const stepName = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, fontWeight: vars.weight.medium });

/** A shell line for Core's computer, shown to copy. */
export const command = style({
  margin: 0,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r2,
  background: vars.color.s3,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  overflowWrap: "anywhere",
});

/** A switch with its words beside it. */
export const toggleRow = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
export const toggleText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
export const toggleName = style({ color: vars.color.fg, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

/** A line's status: Ready in green, Not connected muted. */
export const status = style({ color: vars.color.mut, fontSize: vars.type.chip.size, selectors: { "&[data-on='true']": { color: vars.color.greenText } } });

/** The verify code, big enough to read off while Twilio calls. */
export const code = style({ fontFamily: vars.font.mono, color: vars.color.fg, fontWeight: vars.weight.semibold, letterSpacing: vars.type.chip.tracking });

/** One permission: its name over its choice, stacked so the side sheet never squeezes. */
export const perm = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });
