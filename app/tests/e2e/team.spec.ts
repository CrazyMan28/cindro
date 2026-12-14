import { type CDPSession, expect, type Locator, type Page, test } from "@playwright/test";
import { openTeam, startTeamCore, type TeamCore } from "./teamCore";

/**
 * S03 review: Team in a real browser, on a fake Core. A mouse drag of a pinned face saves the
 * new order and never opens the bot; a refused one puts the faces back. On a phone a swipe
 * scrolls the faces row and only a long-press drags. New helpers fade in (no slide under
 * reduced motion) and rows move without squashing. The Hire tile clears the floating bars.
 */

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 724 };

let core: TeamCore;
test.afterEach(async () => { await core.close(); });

const box = async (el: Locator) => {
  const b = await el.boundingBox();
  if (!b) throw new Error("not laid out");
  return b;
};
const facesRow = (page: Page) => page.getByRole("toolbar", { name: "Pinned bots" });
const faceOrder = (page: Page) => facesRow(page).getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));

/** Waits until `el` has stopped moving (the faces scale in when they first show). */
async function steady(el: Locator) {
  let last = "";
  await expect.poll(async () => {
    const b = JSON.stringify(await box(el));
    const same = b === last;
    last = b;
    return same;
  }, { intervals: [100] }).toBe(true);
}

/** Presses the mouse on `from`'s face and lets go `dx` pixels to its right, moving in steps. */
async function mouseDrag(page: Page, from: Locator, dx: number) {
  await steady(from);
  const b = await box(from);
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 20 });
  await page.waitForTimeout(100);
  await page.mouse.up();
}

test.describe("mouse", () => {
  test("dragging a face past the next saves the new order and doesn't open the bot", async ({ page }) => {
    core = await startTeamCore("data");
    await openTeam(page, core, DESKTOP);
    await expect.poll(() => faceOrder(page)).toEqual(["Open Cindro", "Open Forge", "Open Atlas"]);
    const forge = facesRow(page).getByRole("button", { name: "Open Forge" });
    const atlas = await box(facesRow(page).getByRole("button", { name: "Open Atlas" }));
    await mouseDrag(page, forge, atlas.width + 20);
    await expect.poll(() => core.sent("ui.prefs.set").map((p) => p.pins)).toEqual([["exec", "atlas", "forge"]]);
    await expect.poll(() => faceOrder(page)).toEqual(["Open Cindro", "Open Atlas", "Open Forge"]);
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname).toBe("/team");
  });

  test("a drag Core refuses puts the faces back and says why, next to them", async ({ page }) => {
    core = await startTeamCore("data");
    await openTeam(page, core, DESKTOP);
    await expect.poll(() => faceOrder(page)).toEqual(["Open Cindro", "Open Forge", "Open Atlas"]);
    core.refusePins = true;
    const forge = facesRow(page).getByRole("button", { name: "Open Forge" });
    const atlas = await box(facesRow(page).getByRole("button", { name: "Open Atlas" }));
    await mouseDrag(page, forge, atlas.width + 20);
    const alert = page.getByRole("alert").filter({ hasText: "Couldn't save your pins" });
    await expect(alert).toBeVisible();
    await expect.poll(() => faceOrder(page)).toEqual(["Open Cindro", "Open Forge", "Open Atlas"]);
    expect(core.sent("ui.prefs.set")).toHaveLength(1);
    expect(new URL(page.url()).pathname).toBe("/team");
  });

  test("a drag that ends where it began saves nothing and opens nothing; the next click opens the bot", async ({ page }) => {
    core = await startTeamCore("data");
    await openTeam(page, core, DESKTOP);
    const forge = facesRow(page).getByRole("button", { name: "Open Forge" });
    await steady(forge);
    const b = await box(forge);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 20, b.y + b.height / 2, { steps: 5 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname).toBe("/team");
    expect(core.sent("ui.prefs.set")).toHaveLength(0);
    await forge.click();
    await expect.poll(() => new URL(page.url()).pathname).toBe("/team/forge");
  });
});

/** A one-finger touch through Chrome's input pipeline (so the page scrolls as on a phone). */
async function touch(cdp: CDPSession, points: { x: number; y: number }[], holdMs: number, page: Page) {
  const [first, ...rest] = points;
  if (!first) return;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
  if (holdMs > 0) await page.waitForTimeout(holdMs);
  for (const p of rest) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const line = (from: { x: number; y: number }, dx: number, steps: number) =>
  Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + (dx * i) / steps, y: from.y }));

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("a swipe across the faces scrolls the row; it doesn't move a face or open the bot", async ({ page }) => {
    core = await startTeamCore("manypins");
    await openTeam(page, core, PHONE);
    const row = facesRow(page);
    const before = await faceOrder(page);
    expect(before.length).toBeGreaterThan(8);
    await steady(row.getByRole("button").nth(2));
    const third = await box(row.getByRole("button").nth(2));
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, line({ x: third.x + third.width / 2, y: third.y + third.height / 2 }, -200, 12), 0, page);
    await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(40);
    await page.waitForTimeout(300);
    expect(await faceOrder(page)).toEqual(before);
    expect(core.sent("ui.prefs.set")).toHaveLength(0);
    expect(new URL(page.url()).pathname).toBe("/team");
  });

  test("a long-press then a drag moves the face and saves the order", async ({ page }) => {
    core = await startTeamCore("data");
    await openTeam(page, core, PHONE);
    await expect.poll(() => faceOrder(page)).toEqual(["Open Cindro", "Open Forge", "Open Atlas"]);
    await steady(facesRow(page).getByRole("button", { name: "Open Forge" }));
    const forge = await box(facesRow(page).getByRole("button", { name: "Open Forge" }));
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, line({ x: forge.x + forge.width / 2, y: forge.y + forge.height / 2 }, forge.width + 24, 14), 600, page);
    await expect.poll(() => core.sent("ui.prefs.set").map((p) => p.pins)).toEqual([["exec", "atlas", "forge"]]);
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname).toBe("/team");
  });

  test("the Hire tile scrolls clear of the floating ask bar", async ({ page }) => {
    core = await startTeamCore("data");
    await openTeam(page, core, PHONE);
    await page.getByRole("main").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(300);
    const hire = await box(page.getByRole("button", { name: "Hire a bot" }));
    const floatTop = await page.locator("[data-region='ask'] > *").evaluateAll((els) =>
      Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top)),
    );
    expect(hire.y + hire.height).toBeLessThanOrEqual(floatTop);
  });
});

/**
 * Samples, every frame for `ms`, the transform and opacity of each element matching `selector`
 * and of its two nearest ancestors.
 */
function sample(page: Page, selector: string, ms: number) {
  return page.evaluate(
    ({ selector, ms }) =>
      new Promise<{ transform: string; opacity: number }[]>((done) => {
        const out: { transform: string; opacity: number }[] = [];
        const until = performance.now() + ms;
        const tick = () => {
          for (const el of document.querySelectorAll(selector)) {
            for (let e: Element | null = el, n = 0; e && n < 3; e = e.parentElement, n++) {
              const cs = getComputedStyle(e);
              out.push({ transform: cs.transform, opacity: Number(cs.opacity) });
            }
          }
          if (performance.now() < until) requestAnimationFrame(tick);
          else done(out);
        };
        requestAnimationFrame(tick);
      }),
    { selector, ms },
  );
}

const NEW = { id: "sa9", title: "Summarise the meeting notes", parent_session_id: "s-mia", state: "running", running: true, live: true };

test("under reduced motion a new helper fades in without sliding", async ({ page }) => {
  core = await startTeamCore("data");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTeam(page, core, DESKTOP);
  await expect(page.getByRole("link", { name: /Run the login test suite/ })).toBeVisible();
  const frames = sample(page, "a[href='/team/mia/s/sa9']", 7000);
  core.agents = [...core.agents, NEW];
  const seen = await frames;
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((f) => f.transform !== "none")).toEqual([]);
  expect(Math.min(...seen.map((f) => f.opacity))).toBeLessThan(1);
});

test("when a helper joins, the rows below move without squashing", async ({ page }) => {
  core = await startTeamCore("data");
  await openTeam(page, core, DESKTOP);
  await expect(page.getByRole("link", { name: /Run the login test suite/ })).toBeVisible();
  const frames = sample(page, "a[data-row]", 7000);
  core.agents = [...core.agents, NEW];
  const seen = await frames;
  const scales = seen
    .map((f) => /^matrix\(([^)]+)\)$/.exec(f.transform)?.[1]?.split(",").map(Number))
    .filter((m): m is number[] => m !== undefined)
    .map((m) => [m[0] ?? 1, m[3] ?? 1, m[5] ?? 0]);
  // The rows under Mia's did move (so the check below saw a move), by translating only.
  expect(scales.some(([, , ty]) => ty !== 0)).toBe(true);
  for (const [sx, sy] of scales) {
    expect(sx).toBeCloseTo(1, 3);
    expect(sy).toBeCloseTo(1, 3);
  }
  await expect(page.getByRole("link", { name: /Summarise the meeting notes/ })).toBeVisible();
});
