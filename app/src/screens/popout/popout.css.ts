/** A card's pop-out window (L03): a drag bar with Close over the card, filling the window. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

export const page = style({
  display: "grid",
  gridTemplateRows: "auto 1fr",
  height: "100dvh",
  background: vars.color.bg,
  color: vars.color.fg,
  overflow: "hidden",
});
export const bar = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s3}`,
  userSelect: "none",
  cursor: "grab",
});
export const title = style({ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.mut, fontSize: vars.type.small.size });
export const close = style([ui.button.quiet, { minHeight: vars.size.pillAction, padding: `0 ${vars.space.s4}`, cursor: "pointer" }]);
export const body = style({ minHeight: 0, overflowY: "auto", padding: `0 ${vars.space.s4} ${vars.space.s4}`, display: "flex", flexDirection: "column", alignItems: "stretch" });
export const notice = style({ margin: "auto", color: vars.color.mut, fontSize: vars.type.small.size });
