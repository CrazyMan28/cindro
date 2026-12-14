import { expect, test, type Locator, type Page } from "@playwright/test";
import { tokens } from "../../src/design/tokens";

/**
 * F09 follow-up (live recording): a layer is above the whole frame. At the phone size the
 * Cindro sheet and the Ask dialog are not covered by the floating ask bar or the bottom bar:
 * every tile and the Ask field are on screen and are what a tap at their centre hits. And the
 * Ask card's ring is a quiet paper line from the tokens (S10 review: terra means "needs you", so
 * an always-on terra ring made Ask look like an alert), not a cool blue browser default.
 */
/** Waits out the layer's own entrance (not the face inside it, whose idle loops never end). */
async function settled(el: Locator) {
  await el.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  await el.page().waitForTimeout(300);
}

/**
 * A tap anywhere on `el` lands on it: the element at its centre and at points just inside each
 * corner is `el` or inside it, so no bar is painted over any part of it.
 */
async function onTop(page: Page, el: Locator, what: string) {
  await expect(el, what).toBeVisible();
  const box = await el.boundingBox();
  const vp = page.viewportSize();
  if (!box || !vp) throw new Error(`${what}: no box`);
  expect(box.y, `${what} top`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${what} bottom`).toBeLessThanOrEqual(vp.height + 0.5);
  const missed = await el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const inset = Math.min(12, r.width / 4, r.height / 4);
    const points: [string, number, number][] = [
      ["centre", r.left + r.width / 2, r.top + r.height / 2],
      ["top left", r.left + inset, r.top + inset],
      ["top right", r.right - inset, r.top + inset],
      ["bottom left", r.left + inset, r.bottom - inset],
      ["bottom right", r.right - inset, r.bottom - inset],
    ];
    return points
      .filter(([, x, y]) => {
        const at = document.elementFromPoint(x, y);
        return at === null || !(at === node || node.contains(at));
      })
      .map(([name]) => name);
  });
  expect(missed, `${what} is covered at`).toEqual([]);
}

async function phone(page: Page) {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/home");
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveAttribute("data-bar", "bottom");
}

test("412×915: the Cindro sheet sits above the floating ask and the bottom bar; all four tiles show", async ({ page }) => {
  await phone(page);
  await page.getByRole("button", { name: "Cindro", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Cindro" });
  await settled(sheet);
  for (const tile of ["You", "Connected", "Safety", "About"]) {
    await onTop(page, sheet.getByRole("button", { name: new RegExp(`^${tile}`) }), `the ${tile} tile`);
  }
  await onTop(page, sheet.getByRole("button", { name: "Close" }), "Close");
});

test("412×915: the Ask dialog sits above the bottom bar; its field is what a tap hits", async ({ page }) => {
  await phone(page);
  await page.getByRole("button", { name: /Ask/ }).click();
  const dialog = page.getByRole("dialog", { name: "Ask" });
  await settled(dialog);
  await onTop(page, dialog.getByRole("combobox", { name: "Ask" }), "the Ask field");
});

const hexToRgb = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgb(${String((n >> 16) & 255)}, ${String((n >> 8) & 255)}, ${String(n & 255)})`;
};

for (const [theme, colors] of [["dark", tokens.color], ["light", tokens.light]] as const) {
  test(`${theme}: the Ask card's ring is the line token, not terra or the blue focus ring`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/home?theme=${theme}`);
    // The shortcut listens once the app has mounted: a key pressed before that goes nowhere.
    await expect(page.getByRole("button", { name: "Ask or tell Cindro anything" })).toBeVisible();
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Ask" });
    await settled(dialog);
    await expect(dialog.getByRole("combobox", { name: "Ask" })).toBeFocused();
    const shadow = await dialog.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).toContain(hexToRgb(colors.line2));
    expect(shadow).not.toContain(hexToRgb(colors.terra));
    expect(shadow).not.toContain(hexToRgb(colors.focus));
  });
}
