/** The approval sheet (S06): e4, 480 px centred on desktop, a bottom sheet on compact. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";
import * as ui from "../../ui/ui.css";

const paper = {
  backgroundColor: vars.color.s1,
  boxShadow: vars.elevation.e4.shadow,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  zIndex: Z.overlay,
} as const;

export const scrim = style({ position: "fixed", inset: 0, background: vars.color.scrim, zIndex: Z.scrim });

export const sheet = style({
  ...paper,
  position: "fixed",
  top: "50%",
  left: "50%",
  translate: "-50% -50%",
  width: `min(${vars.size.approvalSheet}, calc(100vw - ${vars.space.s4} * 2))`,
  maxHeight: vars.viewport.sheetMax,
  overflow: "auto",
  padding: vars.space.s7,
  borderRadius: vars.radius.modal,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const sheetBottom = style({
  ...paper,
  position: "fixed",
  left: 0,
  right: 0,
  bottom: 0,
  maxHeight: vars.viewport.sheetMax,
  overflow: "auto",
  padding: `${vars.space.s6} max(${vars.space.s6}, env(safe-area-inset-right)) calc(${vars.space.s7} + env(safe-area-inset-bottom)) max(${vars.space.s6}, env(safe-area-inset-left))`,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  borderRadius: `${vars.radius.sheet} ${vars.radius.sheet} 0 0`,
});

export const head = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });
export const title = style({ flex: 1, margin: 0, fontFamily: vars.type.h2.family, fontSize: vars.type.h2.size, lineHeight: vars.type.h2.line, color: vars.color.fg });
export const body = style({ margin: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });
export const ask = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
export const expires = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
export const fields = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const actions = style({ display: "flex", justifyContent: "flex-end", gap: vars.space.s3 });
export const primary = style([ui.button.primary]);
export const quiet = style([ui.button.quiet]);
export const close = style([ui.button.quiet, { minWidth: vars.size.control, padding: 0 }]);
