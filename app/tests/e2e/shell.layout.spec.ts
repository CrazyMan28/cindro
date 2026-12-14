import { expect, test, type Locator, type Page } from "@playwright/test";

/** The point a dialog grows from, in page coordinates, once its entrance has settled. */
async function originOf(dialog: Locator): Promise<{ x: number; y: number }> {
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await dialog.page().waitForTimeout(400);
  return dialog.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const [x, y] = getComputedStyle(el).transformOrigin.split(" ").map((v) => parseFloat(v));
    return { x: r.left + (x ?? 0), y: r.top + (y ?? 0) };
  });
}

/**
 * F09 review (A1, C1–C5, B3): the frame never pushes STOP or the Cindro face off-screen, at any
 * width, even with the longest status line ("Reconnecting in N s · Retry now"). The link points
 * at a loopback port nobody listens on, so the app is offline the whole time.
 */
const OFFLINE = `#${new URLSearchParams({ core: "ws://127.0.0.1:9/control/ws", key: "e2e" }).toString()}`;

async function offline(page: Page, width: number, height = 800) {
  await page.setViewportSize({ width, height });
  await page.goto(`/home${OFFLINE}`);
  await expect(page.getByRole("status", { name: "Connection" })).toContainText(/Reconnecting/, { timeout: 15_000 });
}

async function inside(page: Page, el: Locator, what: string) {
  const vp = page.viewportSize();
  if (!vp) throw new Error("no viewport");
  const box = await el.boundingBox();
  expect(box, what).not.toBeNull();
  if (!box) return;
  expect(box.x, `${what} left edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${what} right edge`).toBeLessThanOrEqual(vp.width + 0.5);
  expect(box.y + box.height, `${what} bottom edge`).toBeLessThanOrEqual(vp.height + 0.5);
}

for (const width of [320, 360, 390, 540, 600, 768, 800, 1024, 1280]) {
  test(`offline at ${String(width)} px: STOP and the Cindro face stay on screen`, async ({ page }) => {
    await offline(page, width);
    await inside(page, page.getByRole("button", { name: /STOP/ }), "STOP");
    await inside(page, page.getByRole("button", { name: "Cindro", exact: true }), "the Cindro face");
    await inside(page, page.getByRole("button", { name: "Retry now" }), "Retry now");
    // Nothing in a bar overflows sideways.
    const over = await page.locator("[data-region='top-bar'], [data-region='strip']").evaluateAll((els) =>
      els.map((e) => e.scrollWidth - e.clientWidth),
    );
    for (const o of over) expect(o).toBeLessThanOrEqual(0);
  });
}

for (const width of [600, 768, 800, 1024]) {
  test(`the ask bar is one line at ${String(width)} px`, async ({ page }) => {
    await offline(page, width);
    const ask = page.getByRole("button", { name: /Ask/ });
    const box = await ask.boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(48);
    // The words take one line: the words' box is no taller than one line, and stays inside the button.
    const fit = await ask.evaluate((el) => {
      const words = [...el.querySelectorAll("span")].find((x) => x.textContent.includes("Ask"));
      if (!words) return { lines: 0, inside: false };
      const r = words.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(words).fontSize);
      return { lines: r.height / (size * 1.6), inside: r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 };
    });
    expect(fit.lines).toBeLessThanOrEqual(1);
    expect(fit.inside).toBe(true);
  });
}

test("the bottom bar splits the width in three, each a full tap target", async ({ page }) => {
  await offline(page, 390);
  const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
  await expect(links).toHaveCount(3);
  for (const l of await links.all()) {
    const box = await l.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(390 / 3 - 12);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test("holding STOP under reduced motion keeps its size (the count replaces the word)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await offline(page, 390);
  const stop = page.getByRole("button", { name: /STOP/ });
  // Layout size (offset*), not the painted box: the press scale while held is feedback, not a shift.
  const size = () => stop.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));
  const before = await size();
  await stop.focus();
  await page.keyboard.down(" ");
  await page.waitForTimeout(250);
  const during = await size();
  await expect(stop).toContainText(/\d\.\d/);
  await page.keyboard.up(" ");
  expect(during).toEqual(before);
});

for (const width of [390, 1280]) {
  test(`the Cindro sheet grows from the face at ${String(width)} px (MOTION §3.6)`, async ({ page }) => {
    await offline(page, width);
    const face = page.getByRole("button", { name: "Cindro", exact: true });
    const f = await face.boundingBox();
    await face.click();
    const sheet = page.getByRole("dialog", { name: "Cindro", exact: true });
    await expect(sheet).toBeVisible();
    const origin = await originOf(sheet);
    if (!f) throw new Error("no face");
    expect(Math.abs(origin.x - (f.x + f.width / 2))).toBeLessThanOrEqual(2);
    expect(Math.abs(origin.y - (f.y + f.height / 2))).toBeLessThanOrEqual(2);
  });
}

test("Ask grows from the ask bar", async ({ page }) => {
  await offline(page, 1280);
  const bar = page.getByRole("button", { name: /Ask/ });
  const b = await bar.boundingBox();
  await bar.click();
  const dialog = page.getByRole("dialog", { name: "Ask" });
  await expect(dialog).toBeVisible();
  const origin = await originOf(dialog);
  if (!b) throw new Error("no bar");
  expect(Math.abs(origin.x - (b.x + b.width / 2))).toBeLessThanOrEqual(2);
  expect(Math.abs(origin.y - (b.y + b.height / 2))).toBeLessThanOrEqual(2);
});
