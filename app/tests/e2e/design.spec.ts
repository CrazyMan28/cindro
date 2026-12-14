import { type Page, expect, test } from "@playwright/test";

/** Computed style of the first element matching `sel` (optionally a pseudo-element). */
const css = (page: Page, sel: string, prop: string, pseudo?: string) =>
  page.evaluate(
    ([s, p, ps]) => {
      const el = document.querySelector(s);
      if (!el) throw new Error(`no ${s}`);
      return getComputedStyle(el, ps).getPropertyValue(p);
    },
    [sel, prop, pseudo] as const,
  );

const holdButton = 'button[aria-describedby]:has(svg)';
const ring = `${holdButton} svg`;
const primary = 'button[data-variant="primary"]';

async function gallery(page: Page) {
  await page.goto("/?gallery");
  await expect(page.getByRole("region", { name: "Button", exact: true })).toBeVisible();
}

/** Start the hold's ring animation without timing a real press. */
const holding = (page: Page) =>
  page.evaluate((sel) => {
    document.querySelector(sel)?.setAttribute("data-holding", "true");
  }, holdButton);

test.describe("theme", () => {
  test("dark is the default with no ?theme (BRIEF §1.1)", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});

test.describe("motion (MOTION.md §2)", () => {
  test("full motion: buttons and toggles move at tap", async ({ page }) => {
    await gallery(page);
    expect(await css(page, primary, "transition-property")).toContain("transform");
    expect(await css(page, '[role="switch"]', "transition-duration")).toMatch(/^0\.12s/);
    expect(await css(page, '[role="switch"]', "transition-duration", "::after")).toBe("0.12s");
  });

  test("reduced motion from the Cindro setting: every move is a short fade, the hold ring keeps its 600 ms", async ({ page }) => {
    await gallery(page);
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-motion", "reduced");
    });
    expect(await css(page, primary, "transition-property")).toBe("opacity");
    expect(await css(page, primary, "transition-duration")).toBe("0.12s");
    await holding(page);
    // A progress indicator, not decoration: it must fill exactly when the hold commits.
    expect(await css(page, ring, "animation-duration")).toBe("0.6s");
  });

  test("reduced motion from the OS (prefers-reduced-motion): the same, ring included", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gallery(page);
    expect(await css(page, primary, "transition-property")).toBe("opacity");
    expect(await css(page, primary, "transition-duration")).toBe("0.12s");
    await holding(page);
    expect(await css(page, ring, "animation-duration")).toBe("0.6s");
  });
});

test.describe("focus", () => {
  test("keyboard focus shows a ring; a pointer click does not", async ({ page }) => {
    await gallery(page);
    const b = page.locator(primary).first();
    const ring = () => b.evaluate((el) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).boxShadow}`);
    await b.click();
    const clicked = await ring();
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await page.keyboard.press("Tab");
    await expect(b).toBeFocused();
    const keyed = await ring();
    expect(keyed).not.toBe(clicked);
  });
});

test.describe("states (P08 review M1, M2)", () => {
  const later = 'button[data-variant="secondary"]';
  const mark = (page: Page, attr: string) =>
    page.evaluate(([sel, a]) => {
      document.querySelector(sel)?.setAttribute(a, "true");
    }, [later, attr] as const);

  test("a button marked aria-disabled looks and feels off, like a disabled one", async ({ page }) => {
    await gallery(page);
    expect(await css(page, later, "opacity")).toBe("1");
    await mark(page, "aria-disabled");
    expect(await css(page, later, "opacity")).toBe("0.5");
    expect(await css(page, later, "cursor")).toBe("not-allowed");
  });

  test("a pressed toggle or open disclosure is raised, not the same as the rest", async ({ page }) => {
    await gallery(page);
    const rest = await css(page, later, "background-color");
    await mark(page, "aria-expanded");
    // The change is animated; wait for it to land.
    await expect.poll(() => css(page, later, "background-color")).not.toBe(rest);
    await expect.poll(() => css(page, later, "box-shadow")).not.toBe("none");
  });
});

test.describe("fonts", () => {
  test("Inter and Instrument Serif are preloaded from the built HTML", async ({ request }) => {
    const html = await (await request.get("/")).text();
    for (const f of ["Inter-Variable", "InstrumentSerif-Regular"]) {
      expect(html).toMatch(
        new RegExp(`<link rel="preload" as="font" type="font/woff2" href="/assets/${f}-[\\w-]+\\.woff2" crossorigin`),
      );
    }
  });

  test("Inter, Instrument Serif and JetBrains Mono load: block display, Latin unicode-range, no dead features", async ({ page }) => {
    await gallery(page);
    const faces = await page.evaluate(async () => {
      await document.fonts.load('15px "JetBrains Mono"');
      await document.fonts.load('italic 25px "Instrument Serif"');
      await document.fonts.ready;
      return [...document.fonts].map((f) => ({ family: f.family.replace(/"/g, ""), style: f.style, status: f.status, display: f.display, range: f.unicodeRange }));
    });
    for (const family of ["Inter", "Instrument Serif", "JetBrains Mono"]) {
      const mine = faces.filter((f) => f.family === family);
      expect(mine.length, family).toBeGreaterThan(0);
      for (const f of mine) {
        expect(f.status, `${family} ${f.style}`).toBe("loaded");
        expect(f.display, family).toBe("block");
        expect(f.range, family).toContain("U+0-FF");
      }
    }
    expect(await css(page, "body", "font-feature-settings")).toBe("normal");
  });

  test("the preloaded fonts arrive before the first contentful paint", async ({ page }) => {
    await gallery(page);
    const t = await page.evaluate(async () => {
      // Paint entries are queued asynchronously: wait for the FCP entry rather than reading early.
      const fcp = await new Promise<number>((done) => {
        new PerformanceObserver((list, obs) => {
          const e = list.getEntriesByName("first-contentful-paint")[0];
          if (!e) return;
          obs.disconnect();
          done(e.startTime);
        }).observe({ type: "paint", buffered: true });
      });
      const fonts = performance
        .getEntriesByType("resource")
        .filter((e): e is PerformanceResourceTiming => /\/(Inter-Variable|InstrumentSerif-Regular)-[\w-]+\.woff2$/.test(e.name))
        .map((e) => ({ name: e.name, initiator: e.initiatorType, end: e.responseEnd }));
      return { fcp, fonts };
    });
    expect(t.fonts).toHaveLength(2);
    for (const f of t.fonts) {
      expect(f.initiator, f.name).toBe("link");
      expect(f.end, f.name).toBeLessThanOrEqual(t.fcp);
    }
  });
});
