/** Connect (S01): the two tiles, the server list, the address and code fields, the lend step. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

/** One step of the flow: a paper card. */
export const step = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s5,
  maxWidth: vars.size.measure,
});

export const tiles = style({ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))", gap: vars.space.s4 });

export const tile = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: vars.space.s6,
  borderRadius: vars.radius.tile,
  background: vars.elevation.e2.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e2.border}`,
  boxShadow: vars.elevation.e2.shadow,
  color: vars.color.fg,
  font: "inherit",
  textAlign: "start",
  cursor: "pointer",
  transition: `transform ${vars.duration.tap} ${vars.curve.out}, background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4Hover },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focus,
    '&[data-reachable="false"]': { color: vars.color.mut },
  },
});

export const tileTitle = style({
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
});

export const tileHint = style({ fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });

export const title = style({
  margin: 0,
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
  color: vars.color.fg,
});

export const hint = style({ margin: 0, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });

export const form = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s3 });

export const label = style({ fontSize: vars.type.small.size, fontWeight: vars.weight.medium, color: vars.color.fg });

export const input = style({
  width: "100%",
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: "none",
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  selectors: {
    "&:focus-visible": focus,
    '&[aria-invalid="true"]': { boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.semantic.needsYou}` },
  },
});

export const code = style([input, { maxWidth: "12ch", fontFamily: vars.font.mono, letterSpacing: "0.3em" }]);

export const status = style({ margin: 0, fontSize: vars.type.body.size, color: vars.color.mut });

export const lend = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, margin: 0, padding: 0, border: "none" });

export const choice = style({
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  columnGap: vars.space.s3,
  alignItems: "baseline",
  cursor: "pointer",
});

export const box = style({ accentColor: vars.color.terra, selectors: { "&:focus-visible": focus } });

export const choiceHint = style({ gridColumn: "2", fontSize: vars.type.small.size, color: vars.color.mut });

export const legend = style({ padding: 0, marginBottom: vars.space.s2, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });

export const row = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s4 });
