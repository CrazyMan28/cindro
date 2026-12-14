import { expect, test } from "@playwright/test";

// S01, MOTION §6.4: the wake in both themes at the desktop and phone sizes. The clock is held, so
// each shot is one exact moment of the sequence: the lines beat, once the burst has died down and
// the glow has settled (no Core here, so the last line is the amber "No Cindro Core" one).
const SIZES = [["desktop", 1280, 800], ["phone", 412, 915]] as const;

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of SIZES) {
    test(`wake ${theme} ${size}`, async ({ page }) => {
      // Held, not just installed: an installed clock still runs with real time, so the wake would
      // play on (and end) while the screenshot waits for two matching frames.
      await page.clock.install({ time: new Date("2026-12-14T09:00:00Z") });
      await page.clock.pauseAt(new Date("2026-12-14T09:00:01Z"));
      await page.setViewportSize({ width, height });
      await page.goto(`/home?wake&theme=${theme}`);
      await expect(page.getByTestId("wake")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.clock.runFor(3300);
      await expect(page.getByTestId("wake").getByText("No Cindro Core on this computer yet")).toBeVisible();
      await expect(page).toHaveScreenshot(`wake-${theme}-${size}.png`);
    });
  }
}
