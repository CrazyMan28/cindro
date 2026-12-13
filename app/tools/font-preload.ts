/**
 * Preloads the fonts every first screen uses, so text never swaps late and the serif headings
 * never change width after first paint (no FOUT, no layout shift). The <link rel=preload> tags go
 * into index.html with the built (hashed) asset URLs. Nothing inline: the CSP is style-src 'self'.
 */
import type { HtmlTagDescriptor, Plugin } from "vite";

/** The files (by source name) to preload: Inter for UI text, Instrument Serif for headings. */
export const PRELOADED_FONTS = ["Inter-Variable.woff2", "InstrumentSerif-Regular.woff2"] as const;

/** The part of a Rollup/Rolldown output bundle this plugin reads. */
type Bundle = Record<string, { type: "asset" | "chunk"; fileName: string; names?: readonly string[] }>;

const tag = (href: string): HtmlTagDescriptor => ({
  tag: "link",
  attrs: { rel: "preload", as: "font", type: "font/woff2", href, crossorigin: "" },
  injectTo: "head-prepend",
});

/** One preload tag per PRELOADED_FONTS entry, pointing at its built asset. Throws if one is missing. */
export function fontPreloadTags(bundle: Bundle, base: string): HtmlTagDescriptor[] {
  const assets = Object.values(bundle).filter((o) => o.type === "asset");
  return PRELOADED_FONTS.map((name) => {
    const hit = assets.find((a) => a.names?.includes(name));
    if (!hit) throw new Error(`font-preload: ${name} is not in the build (renamed? update PRELOADED_FONTS)`);
    return tag(`${base}${hit.fileName}`);
  });
}

export function fontPreload(): Plugin {
  let base = "/";
  return {
    name: "cindro-font-preload",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        // The dev server serves the sources as they are.
        if (!ctx.bundle) return PRELOADED_FONTS.map((n) => tag(`${base}src/assets/fonts/${n}`));
        return fontPreloadTags(ctx.bundle, base);
      },
    },
  };
}
