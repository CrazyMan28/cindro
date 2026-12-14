/** Settings › Connected › Phone calls (P09): the Connected tile's paper cards, plus the setup checklist. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

/**
 * One checklist step: the words and Done / Not yet in a row, then (for the step the user fixes)
 * the key box or the build command under them, the full width of the step.
 */
export const step = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});
export const stepHead = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "start", gap: vars.space.s3, minWidth: 0 });
export const stepBody = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
export const stepName = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, fontWeight: vars.weight.medium });

/** The key box: a lock, one masked field, and Save beside it when there's room. */
export const keyBox = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });
export const keyRow = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, minWidth: 0 });
export const keyField = style({ display: "flex", alignItems: "center", gap: vars.space.s2, flex: "1 1 12rem", minWidth: 0 });
export const lock = style({ flex: "none", color: vars.color.mut });

/** A shell line for Core's computer, shown whole on one line (it scrolls), Copy inside its edge. */
export const commandBox = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s2,
  padding: `${vars.space.s1} ${vars.space.s1} ${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.r2,
  background: vars.color.s3,
  minWidth: 0,
});
export const command = style({
  flex: "1 1 auto",
  minWidth: 0,
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  whiteSpace: "pre",
  overflowX: "auto",
});

/** A switch with its words beside it; the words are its label, so they turn it too. */
export const toggleRow = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
export const toggleText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0, cursor: "pointer" });
export const toggleName = style({ color: vars.color.fg, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

/** A line's status: Ready in green, Not connected muted. */
export const status = style({ color: vars.color.mut, fontSize: vars.type.chip.size, selectors: { "&[data-on='true']": { color: vars.color.greenText } } });

/** The verify code, big enough to read off while Twilio calls. */
export const code = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.type.title.size,
  lineHeight: vars.type.title.line,
  color: vars.color.fg,
  fontWeight: vars.weight.semibold,
  letterSpacing: vars.type.label.tracking,
});

/** A control's visible name, over the control. */
export const fieldName = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, fontWeight: vars.weight.medium });
export const field = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

/** One permission: its name over its choice, and how its last change went beside it. */
export const perm = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

/** A plain field with the same surface as the secret fields beside it. */
export const input = style({
  width: "100%",
  minHeight: vars.size.control,
  minWidth: 0,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.bg,
  color: vars.color.fg,
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } },
});

/** A field's name with a "Saved" badge beside it. */
export const nameRow = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s2, flexWrap: "wrap" });

/** A form's title that sits inside its card, not in the border's notch. */
export const legend = style({ float: "left", width: "100%", margin: 0, marginBottom: vars.space.s2, padding: 0, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.semibold });

/** Twilio once it's saved: its number and address in one line, Change beside it. */
export const summary = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
export const summaryText = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, overflowWrap: "anywhere" });
