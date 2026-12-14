import { expect, test } from "@playwright/test";
import { pairFake } from "./connect.fake";
import { installTauriShim } from "./tauriShim";

/**
 * S01 Connect in the built app, its Tauri paths driven by a scripted Rust side (tauriShim): one
 * card that changes content, errors inline, the six code cells, the lend cards, and the app on the
 * paired Core afterwards. MOTION §6: a keyboard-only run, and touch at phone size.
 */
async function open(page: import("@playwright/test").Page, path = "/connect") {
  const fake = pairFake();
  fake.attach(await installTauriShim(page, fake.handler));
  await page.goto(path);
  return fake;
}

test("pairs as a client with the keyboard alone, saves the lend, and lands on Today connected", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const fake = await open(page);
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /Another computer/ })).toBeVisible();
  // Tab to the second tile and press Enter.
  await main.getByRole("button", { name: /On this PC/ }).focus();
  await page.keyboard.press("Tab");
  await expect(main.getByRole("button", { name: /Another computer/ })).toBeFocused();
  await page.keyboard.press("Enter");
  // Discovery is N03: the address step, its heading focused.
  await expect(main.getByRole("heading", { name: "Type its address" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(main.getByLabel("Address")).toBeFocused();
  await page.keyboard.type("cindro-core");
  await page.keyboard.press("Enter");
  // The default port is added.
  await expect(main.getByRole("heading", { name: "Pair with cindro-core" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(main.getByLabel("Pairing code")).toBeFocused();
  await page.keyboard.type("123456");
  // The lend step: Space toggles the focused card's switch.
  const files = main.getByRole("switch", { name: "Files" });
  await expect(files).toBeChecked();
  await expect(main.getByRole("heading", { name: "What can bots use on this computer?" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(files).toBeFocused();
  await page.keyboard.press("Space");
  await expect(files).not.toBeChecked();
  await main.getByRole("button", { name: "Save" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("status", { name: "Connection" })).toContainText("Connected");
  expect(fake.lendSets).toEqual([{ files: false, desktop: false, claude: true, real: "ask" }]);
});

test("a refused code keeps the cells, says so inline, and the next code pairs", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /Another computer/ }).click();
  await main.getByLabel("Address").fill("cindro-core:8796");
  await main.getByRole("button", { name: "Next" }).click();
  await main.getByLabel("Pairing code").fill("000000");
  await expect(main.getByRole("alert")).toContainText("That code didn't work");
  await expect(main.getByLabel("Pairing code")).toBeVisible();
  await main.getByLabel("Pairing code").fill("123456");
  await expect(main.getByRole("switch", { name: "Files" })).toBeVisible();
});

test("On this PC with no Core says so, with a way on (no dead end)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /On this PC/ }).click();
  await expect(main.getByRole("heading", { name: "No Cindro Core on this PC" })).toBeVisible({ timeout: 6_000 });
  await expect(main.getByRole("button", { name: "Another computer" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("the card is wide enough for the tiles side by side on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const main = page.getByRole("main");
  // Measured once the step has settled: the two boxes are read one after the other.
  await expect(async () => {
    const a = await main.getByRole("button", { name: /On this PC/ }).boundingBox();
    const b = await main.getByRole("button", { name: /Another computer/ }).boundingBox();
    expect(a && b && Math.abs(a.y - b.y)).toBeLessThan(1);
    expect(a && b && b.x > a.x + a.width).toBe(true);
  }).toPass();
});

test("the code reads as two groups of three, and an address example never breaks", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await open(page);
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /Another computer/ }).click();
  await main.getByLabel("Address").fill("http://nope");
  await main.getByRole("button", { name: "Next" }).click();
  const example = main.getByRole("alert").locator("code");
  await expect(example).toHaveText("cindro-core:8796");
  expect(await example.evaluate((e) => getComputedStyle(e).whiteSpace)).toBe("nowrap");

  await main.getByLabel("Address").fill("cindro-core");
  await main.getByRole("button", { name: "Next" }).click();
  const cells = main.locator("[data-code-cell]");
  await expect(cells).toHaveCount(6);
  const box = (i: number) => cells.nth(i).boundingBox();
  await expect(async () => {
    const [a, b, c, d] = await Promise.all([box(0), box(1), box(2), box(3)]);
    if (!a || !b || !c || !d) throw new Error("no cells");
    const inGroup = b.x - (a.x + a.width);
    const between = d.x - (c.x + c.width);
    expect(between).toBeGreaterThan(inGroup);
  }).toPass();
});

test.describe("on a phone, by touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } });

  test("the tiles stack full width with even gutters, and a tap goes on", async ({ page }) => {
    await open(page);
    const main = page.getByRole("main");
    const tile = main.getByRole("button", { name: /Another computer/ });
    const box = await tile.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const left = box.x;
    const right = 412 - (box.x + box.width);
    expect(Math.abs(left - right)).toBeLessThan(2);
    await tile.tap();
    await expect(main.getByLabel("Address")).toBeVisible();
  });
});
