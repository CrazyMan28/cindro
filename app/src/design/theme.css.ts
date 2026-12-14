/**
 * The typed `vars` contract over the CSS custom properties in tokens.css (generated).
 * Components style with `style({ background: vars.color.s2 })`.
 */
import { createGlobalThemeContract } from "@vanilla-extract/css";
import { type DurationToken, tokens } from "./tokens";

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
      /** uppercase for caps styles (label), else none. */
      transform: `type-${kebab(t)}-transform`,
      /** tabular-nums for tabular styles (timer), else normal. */
      numeric: `type-${kebab(t)}-numeric`,
    },
  ]),
) as {
  [K in keyof typeof tokens.type]: {
    family: string;
    size: string;
    weight: string;
    tracking: string;
    line: string;
    transform: string;
    numeric: string;
  };
};

const levels = ["e0", "e1", "e2", "e3", "e4", "glass"] as const;
const elevationVars = Object.fromEntries(
  levels.map((l) => [l, { bg: `${l}-bg`, border: `${l}-border`, shadow: `${l}-shadow` }]),
) as { [K in (typeof levels)[number]]: { bg: string; border: string; shadow: string } };

// Exactly the durations tokens.json names (the generator writes one --dur-* for each).
const durationVars = Object.fromEntries(tokens.durations.map((k) => [k, `dur-${kebab(k)}`])) as {
  [K in DurationToken]: string;
};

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
  size: map(tokens.size, (k) => `size-${kebab(k)}`),
  viewport: map(tokens.viewport, (k) => `viewport-${kebab(k)}`),
  opacity: map(tokens.opacity, (k) => `opacity-${kebab(k)}`),
  weight: map(tokens.weight, (k) => `weight-${kebab(k)}`),
  type: typeVars,
  curve: { ease: "ease", out: "out", soft: "soft" },
  pressScale: "press-scale",
  swellScale: "swell-scale",
  /** Wide rows press less: a full-width row at the button scale would jolt. */
  pressScaleWide: "press-scale-wide",
  duration: durationVars,
  tint: map(tokens.tint, (k) => `tint-${kebab(k)}`),
  elevation: elevationVars,
  glass: { surface: "glass-surface", alpha: "glass-alpha", blur: "glass-blur" },
});
