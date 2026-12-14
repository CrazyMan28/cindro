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

// A live face, frozen at one moment: timers are frozen (no tricks, blinks or glances start) and
// every running animation (state loops and decor) is paused at the same time.
for (const theme of ["dark", "light"] as const) {
  test(`live face states at a fixed moment ${theme}`, async ({ page }) => {
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/?gallery&theme=${theme}`);
    const states = page.getByRole("region", { name: "Face states", exact: true });
    // Let the app start in small steps of fake time; the faces' own timers (glanceMs, blinkMs and
    // trickMs all start above a second) never come due.
    for (let i = 0; i < 5 && (await states.getByRole("img").count()) < 13; i++) await page.clock.runFor(100);
    await expect(states.getByRole("img")).toHaveCount(13);
    await expect(states.locator('[data-motion="live"]')).toHaveCount(12);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        a.pause();
        a.currentTime = 300;
      }
    });
    await expect(states).toHaveScreenshot(`face-states-live-${theme}.png`, { animations: "allow" });
  });
}
