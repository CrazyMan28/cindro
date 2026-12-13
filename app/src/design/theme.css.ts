/**
 * The typed `vars` contract over the CSS custom properties in tokens.css (generated).
 * Components style with `style({ background: vars.color.s2 })`.
 */
import { createGlobalThemeContract } from "@vanilla-extract/css";
import { tokens } from "./tokens";

const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const map = <T extends object>(o: T, name: (k: string) => string) =>
  Object.fromEntries(Object.keys(o).map((k) => [k, name(k)])) as { [K in keyof T]: string };

const typeVars = Object.fromEntries(
  Object.keys(tokens.type).map((t) => [
    t,
    {
      family: `type-${kebab(t)}-family`,
      size: `type-${kebab(t)}-size`,
      weight: `type-${kebab(t)}-weight`,
      tracking: `type-${kebab(t)}-tracking`,
      line: `type-${kebab(t)}-line`,
    },
  ]),
) as { [K in keyof typeof tokens.type]: { family: string; size: string; weight: string; tracking: string; line: string } };

const levels = ["e0", "e1", "e2", "e3", "e4", "glass"] as const;
const elevationVars = Object.fromEntries(
  levels.map((l) => [l, { bg: `${l}-bg`, border: `${l}-border`, shadow: `${l}-shadow` }]),
) as { [K in (typeof levels)[number]]: { bg: string; border: string; shadow: string } };

type Motion = typeof tokens.motion;
type DurationKey = { [K in keyof Motion]: Motion[K] extends number ? K : never }[keyof Motion];
// Only scalars of 100 or more are durations in tokens.css (the rest are scales and offsets).
const durationVars = Object.fromEntries(
  Object.entries(tokens.motion)
    .filter(([, v]) => typeof v === "number" && v >= 100)
    .map(([k]) => [k, `dur-${kebab(k)}`]),
) as { [K in DurationKey]: string };

export const vars = createGlobalThemeContract({
  color: map(tokens.color, kebab),
  semantic: {
    ...map(tokens.semantic, kebab),
    ...Object.fromEntries(Object.keys(tokens.semantic).map((k) => [`${k}Dim`, `${kebab(k)}-dim`])),
  } as { [K in keyof typeof tokens.semantic | `${keyof typeof tokens.semantic}Dim`]: string },
  bot: Object.fromEntries(tokens.botPalette.map((_, i) => [i, `bot-${String(i)}`])),
  font: { sans: "font-sans", serif: "font-serif", mono: "font-mono", sizeBase: "font-size-base", lineHeight: "line-height", weightBold: "font-weight-bold" },
  radius: map(tokens.radius, (k) => `radius-${kebab(k)}`),
  space: map(tokens.space, (k) => `space-${kebab(k)}`),
  type: typeVars,
  curve: { ease: "ease", out: "out", soft: "soft" },
  pressScale: "press-scale",
  duration: durationVars,
  tint: map(tokens.tint, (k) => `tint-${kebab(k)}`),
  elevation: elevationVars,
  glass: { surface: "glass-surface", alpha: "glass-alpha", blur: "glass-blur" },
});
