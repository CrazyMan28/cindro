import { expect, test, type Page } from "@playwright/test";

/**
 * F09 DoD: the Dock (540 px) is exactly the compact layout (390 px): the same regions in the same
 * order, the bottom bar, no top bar. No link here (no #core fragment), so nothing is live.
 */
async function regions(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/home");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  return page.locator("[data-region]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.region));
}

test("the Dock at 540 px has the compact structure of 390 px", async ({ page }) => {
  const compact = await regions(page, 390);
  const dock = await regions(page, 540);
  expect(dock).toEqual(compact);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveAttribute("data-bar", "bottom");
  const desktop = await regions(page, 1280);
  expect(desktop).not.toEqual(compact);
});

test("with no link the pill says Not connected and offers Connect", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home");
  const pill = page.getByRole("status", { name: "Connection" });
  await expect(pill).toContainText("Not connected");
  await pill.getByRole("button", { name: "Connect" }).click();
  await expect(page).toHaveURL(/\/connect$/);
});
