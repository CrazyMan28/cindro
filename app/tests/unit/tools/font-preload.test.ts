import { describe, expect, it } from "vitest";
import { fontPreload, fontPreloadTags, PRELOADED_FONTS } from "../../../tools/font-preload.ts";
import viteConfig from "../../../vite.config.ts";

const asset = (fileName: string, name: string) => ({ type: "asset" as const, fileName, names: [name] });

describe("font preload (no late swap, no layout shift)", () => {
  it("preloads Inter and Instrument Serif regular, the fonts every first screen uses", () => {
    expect(PRELOADED_FONTS).toEqual(["Inter-Variable.woff2", "InstrumentSerif-Regular.woff2"]);
  });

  it("links each preloaded font's built asset as a crossorigin woff2 preload", () => {
    const bundle = {
      a: asset("assets/Inter-Variable-AbC1.woff2", "Inter-Variable.woff2"),
      b: asset("assets/InstrumentSerif-Regular-x9.woff2", "InstrumentSerif-Regular.woff2"),
      c: asset("assets/InstrumentSerif-Italic-q.woff2", "InstrumentSerif-Italic.woff2"),
      d: { type: "chunk" as const, fileName: "assets/index.js" },
    };
    expect(fontPreloadTags(bundle, "/")).toEqual([
      {
        tag: "link",
        attrs: { rel: "preload", as: "font", type: "font/woff2", href: "/assets/Inter-Variable-AbC1.woff2", crossorigin: "" },
        injectTo: "head-prepend",
      },
      {
        tag: "link",
        attrs: { rel: "preload", as: "font", type: "font/woff2", href: "/assets/InstrumentSerif-Regular-x9.woff2", crossorigin: "" },
        injectTo: "head-prepend",
      },
    ]);
  });

  it("fails the build when a preloaded font is missing, instead of silently dropping it", () => {
    expect(() => fontPreloadTags({ a: asset("assets/Inter-Variable-1.woff2", "Inter-Variable.woff2") }, "/")).toThrow(
      /InstrumentSerif-Regular\.woff2/,
    );
  });

  it("is a plugin in vite.config.ts", () => {
    const names = (viteConfig.plugins ?? []).flat().map((p) => (p && typeof p === "object" && "name" in p ? p.name : ""));
    expect(names).toContain(fontPreload().name);
  });
});
