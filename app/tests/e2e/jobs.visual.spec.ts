import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";

/**
 * S07: a live job card in the executive's chat, from the cassette daemon (no Core), dark and
 * light, at the desktop and phone sizes (each its own recording); reduced motion so nothing is
 * mid-animation. The timers (header, card, status line, pill, rail) and the latency are masked:
 * they count on the real clock.
 */
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    test(`job card running ${theme} ${size}`, async ({ page }) => {
      daemon = await startCassetteDaemon(readCassette(size === "compact" ? "app-job-running-compact.json" : "app-job-running.json"));
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
      await page.goto(`/team/exec?theme=${theme}#${frag}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const card = page.getByRole("article", { name: "Tidy the downloads" });
      await expect(card).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`job-running-${theme}-${size}.png`, {
        mask: [page.locator('[data-part="time"]'), page.locator("[data-region='side'] li"), page.getByText(/^Running for /), page.getByText(/^\d+\s?ms$/)],
      });
    });
  }
}
