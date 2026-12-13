import { expect, test } from "@playwright/test";

// F03 visual stories: every face state and body, dark and light, in the still (reduced-motion) pose.
for (const theme of ["dark", "light"] as const) {
  test(`face states ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/?gallery&theme=${theme}`);
    const states = page.getByRole("region", { name: "Face states", exact: true });
    await expect(states.getByRole("img")).toHaveCount(13);
    await page.evaluate(() => document.fonts.ready);
    await expect(states).toHaveScreenshot(`face-states-${theme}.png`);
    await expect(page.getByRole("region", { name: "Face team", exact: true })).toHaveScreenshot(`face-team-${theme}.png`);
  });
}
