import { expect, test } from "@playwright/test";

// F02 visual stories: every primitive in dark and light, at compact and expanded widths.
for (const theme of ["dark", "light"] as const) {
  for (const [size, width] of [["compact", 390], ["expanded", 1280]] as const) {
    test(`primitives ${theme} ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1400 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/?gallery&theme=${theme}`);
      await expect(page.getByRole("region", { name: "Button", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`primitives-${theme}-${size}.png`, { fullPage: true });
    });
  }
}
