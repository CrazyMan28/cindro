import { expect, test } from "@playwright/test";

/**
 * S01 in a real browser with the real motion: the wake plays (light → face → particles → name)
 * and hands over to the frame; any key skips it; reduced motion is one fade. Connect offers the
 * two tiles and, where this build can't search the tailnet, asks for the address.
 */
test("the wake plays through to the frame, with the particles on one canvas", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home?wake");
  const wake = page.getByTestId("wake");
  await expect(wake).toBeVisible();
  await expect(page.getByTestId("wake-particles")).toHaveCount(1, { timeout: 4_000 });
  await expect(wake.locator("[data-wake-name]")).toHaveText("Cindro");
  await expect(wake).toHaveCount(0, { timeout: 6_000 });
  await expect(page.getByRole("main")).toBeVisible();
});

test("any key skips the wake", async ({ page }) => {
  await page.goto("/home?wake");
  await expect(page.getByTestId("wake")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("wake")).toHaveCount(0);
  await expect(page.getByRole("main")).toBeVisible();
});

test("under reduced motion the wake is one short fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/home?wake");
  await expect(page.getByTestId("wake")).toHaveAttribute("data-beat", "fade");
  await expect(page.getByTestId("wake-particles")).toHaveCount(0);
  await expect(page.getByRole("main")).toBeVisible({ timeout: 2_000 });
});

test("Connect offers the two tiles, then asks for the address and the code", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/connect");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /On this PC/ })).toBeVisible();
  await main.getByRole("button", { name: /Another computer/ }).click();
  await main.getByLabel("Address").fill("cindro-core:8796");
  await main.getByRole("button", { name: "Next" }).click();
  await expect(main.getByLabel("Pairing code")).toBeVisible();
  await expect(main.getByRole("heading", { name: "Pair with cindro-core" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Back to Today" })).toBeVisible();
});
