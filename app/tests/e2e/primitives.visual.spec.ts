import { expect, test } from "@playwright/test";

// F02 visual stories: every primitive in dark and light, at the MOTION §6.4 sizes: a phone
// (412 × 915) and the desktop window (1280 × 800). Full page, so every story is in the shot.
for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    test(`primitives ${theme} ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/?gallery&theme=${theme}`);
      await expect(page.getByRole("region", { name: "Button", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      // The Skeleton story appears only after its 150 ms delay: wait for its bars, never a blank.
      await expect(page.getByRole("status", { name: "Loading" })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`primitives-${theme}-${size}.png`, { fullPage: true });
    });
  }
}
