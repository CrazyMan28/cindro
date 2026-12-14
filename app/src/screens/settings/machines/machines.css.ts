/** Remote machines and Virtual machines (P05): a command row, the screen, the code card. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

export const run = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, margin: 0, minWidth: 0 });

export const runRow = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center", minWidth: 0 });

export const cmd = style({ flex: "1 1 12em", fontFamily: vars.font.mono, fontSize: vars.type.mono.size });

export const screen = style({
  display: "block",
  maxWidth: "100%",
  height: "auto",
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const codeRow = style({ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: vars.space.s3, minWidth: 0 });

export const vmHead = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, minWidth: 0 });

export const answerRow = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center", minWidth: 0 });
