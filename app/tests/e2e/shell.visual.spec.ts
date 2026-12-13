import { expect, test } from "@playwright/test";

// F09 DoD: the frame at the three sizes (compact 390, expanded 1280, large 1440), dark and light.
// No link, so the pill reads "Not connected"; reduced motion so nothing is mid-animation.
for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 390, 844], ["expanded", 1280, 800], ["large", 1440, 900]] as const) {
    test(`shell ${theme} ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/home?theme=${theme}`);
      await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`shell-${theme}-${size}.png`);
    });
  }
}
