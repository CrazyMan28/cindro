import { expect, type Locator, type Page, test } from "@playwright/test";
import { type HomeCore, openHome, startHomeCore } from "./homeCore";

/**
 * S02 UI review (5, 6, 7, 9, 11, 12, 20, 22): Home's layout in a real browser, on a busy day
 * from a fake Core. The last rows scroll clear of the floating bars, rows line up with their
 * kicker, the phone keeps titles short, hover and press read without jolting, the setup tray
 * is quiet, the wide page holds together with the rail, and scrolled cards fade under the bar.
 */

const PHONE = { width: 390, height: 724 };
const DESKTOP = { width: 1280, height: 800 };
const LARGE = { width: 1600, height: 900 };

let core: HomeCore;
test.beforeEach(async () => { core = await startHomeCore(); });
test.afterEach(async () => { await core.close(); });

const box = async (el: Locator) => {
  const b = await el.boundingBox();
  if (!b) throw new Error("not laid out");
  return b;
};

async function scrollMainToEnd(page: Page) {
  await page.getByRole("main").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
}

/** A CSS colour as the browser computes it, for comparing with what an element paints. */
const colourOf = (page: Page, value: string) =>
  page.evaluate((v) => {
    const probe = document.createElement("div");
    probe.style.background = v;
    document.body.append(probe);
    const out = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return out;
  }, value);

/** Waits out a hover or press cross-fade (the tap token plus a frame or two). */
const settle = (page: Page) => page.waitForTimeout(250);

test("on the phone the last Coming up row scrolls clear of the Now pill and the ask bar", async ({ page }) => {
  await openHome(page, core, PHONE);
  await scrollMainToEnd(page);
  const rows = page.getByRole("region", { name: "Coming up" }).getByRole("listitem");
  const last = await box(rows.last());
  const floatTop = await page.locator("[data-region='ask'] > *").evaluateAll((els) =>
    Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top)),
  );
  expect(last.y + last.height).toBeLessThanOrEqual(floatTop);
});

test("on the desktop the page keeps its bottom padding under the last card", async ({ page }) => {
  await openHome(page, core, DESKTOP);
  await scrollMainToEnd(page);
  const main = await box(page.getByRole("main"));
  const cards = page.getByRole("main").getByRole("region");
  const last = await box(cards.last());
  expect(main.y + main.height - (last.y + last.height)).toBeGreaterThanOrEqual(24);
});

test("on the phone a long ask keeps to two lines", async ({ page }) => {
  await openHome(page, core, PHONE);
  const title = page.getByRole("region", { name: "Needs you" }).getByText("Push 3 commits to origin/dev on cindro-web?");
  const lines = await title.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
  expect(lines).toBeLessThanOrEqual(2.1);
});

for (const size of [PHONE, LARGE]) {
  test(`rows line up with their kicker at ${String(size.width)} px`, async ({ page }) => {
    await openHome(page, core, size);
    for (const name of ["Needs you", "Happening now", "Coming up"]) {
      const part = page.getByRole("main").getByRole("region", { name });
      const kicker = await box(part.getByRole("heading").first());
      const face = await box(part.getByRole("listitem").first().locator("button > span").first());
      expect(Math.abs(face.x - kicker.x), `${name}: first row against its kicker`).toBeLessThanOrEqual(1);
    }
  });
}

test("the rail's rows and devices line up with their kicker", async ({ page }) => {
  await openHome(page, core, LARGE);
  const rail = page.locator("[data-region='side']");
  for (const [name, lead] of [["Team", "button > span"], ["Devices", "span"]] as const) {
    const part = rail.getByRole("region", { name });
    const kicker = await box(part.getByRole("heading"));
    const first = await box(part.getByRole("listitem").first().locator(lead).first());
    expect(Math.abs(first.x - kicker.x), `${name}: first row against its kicker`).toBeLessThanOrEqual(1);
  }
  const devices = rail.getByRole("region", { name: "Devices" }).getByRole("listitem");
  expect((await box(devices.first())).height, "a device row has a row's rhythm").toBeGreaterThanOrEqual(28);
});

test("a hovered row shows a fill you can see, and a pressed row barely shrinks", async ({ page }) => {
  await openHome(page, core, DESKTOP);
  const row = page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: /Push 3 commits/ });
  await row.hover();
  await settle(page);
  expect(await row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await colourOf(page, "var(--s4)"));
  await page.mouse.down();
  await settle(page);
  const scale = await row.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
  await page.mouse.up();
  expect(scale).toBeCloseTo(0.99, 3);
});

test("the setup tray is a quiet neutral pill with a hover", async ({ page }) => {
  await openHome(page, core, DESKTOP);
  const tray = page.getByRole("button", { name: /Finish setting up/ });
  expect(await tray.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await colourOf(page, "var(--s4)"));
  await tray.hover();
  await settle(page);
  expect(await tray.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await colourOf(page, "var(--s4-hover)"));
});

test("at 1600 px the page is wider and the rail reads as its own column", async ({ page }) => {
  await openHome(page, core, LARGE);
  const page_ = await box(page.getByRole("main").locator(":scope > *").first());
  expect(page_.width).toBeGreaterThan(760);
  const border = await page.locator("[data-region='side']").evaluate((el) => parseFloat(getComputedStyle(el).borderInlineStartWidth));
  expect(border).toBeGreaterThan(0);
});

test("scrolled cards fade under the top bar, and only once scrolled", async ({ page }) => {
  await openHome(page, core, DESKTOP);
  const main = page.getByRole("main");
  expect(await main.evaluate((el) => getComputedStyle(el).maskImage)).toBe("none");
  await main.evaluate((el) => {
    el.scrollTop = 200;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect(main).toHaveAttribute("data-scrolled", "true");
  expect(await main.evaluate((el) => getComputedStyle(el).maskImage)).not.toBe("none");
});
