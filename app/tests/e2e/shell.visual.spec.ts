import { expect, test } from "@playwright/test";

// F09 DoD: the frame at every size class, dark and light: compact at the phone size and expanded
// at the desktop size MOTION §6.4 names (412×915, 1280×800), medium (800) and large (1440). No
// link, so the pill reads "Not connected" and the page says cindro-core isn't reachable with
// Connect (X9: no sample data); reduced motion so nothing is mid-animation.
for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["medium", 800, 900], ["expanded", 1280, 800], ["large", 1440, 900]] as const) {
    test(`shell ${theme} ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/home?theme=${theme}`);
      await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("main").getByRole("alert")).toContainText("cindro-core isn't reachable");
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`shell-${theme}-${size}.png`);
    });
  }
}
