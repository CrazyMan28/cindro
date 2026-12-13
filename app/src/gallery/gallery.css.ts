import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

export const page = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s8,
  padding: vars.space.s7,
  maxWidth: vars.size.page,
  margin: "0 auto",
});
export const title = style({
  margin: 0,
  fontFamily: vars.type.h1.family,
  lineHeight: vars.type.h1.line,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  letterSpacing: vars.type.h1.tracking,
});
export const story = style({ display: "flex", flexDirection: "column", gap: vars.space.s4 });
export const storyTitle = style({
  margin: 0,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
  color: vars.color.mut,
});
export const row = style({ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: vars.space.s3 });
