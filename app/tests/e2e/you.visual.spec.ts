import { expect, test, type Page } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";

// P01 DoD: Settings › You loaded, dark and light, compact (412×915) and expanded (1280×800), from
// the cassette daemon (app-you.json, app-you-compact.json: your own voice chosen, your name, a quiet time on weekdays).
// The top of the panel (Names, Look, Voice) and Quiet hours scrolled into view; reduced motion
// so nothing is mid-animation.
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

async function openYou(page: Page, theme: "dark" | "light", width: number, height: number) {
  daemon = await startCassetteDaemon(readCassette(width < 600 ? "app-you-compact.json" : "app-you.json"));
  const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/home?theme=${theme}&sheet=you#${frag}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "You" });
  await expect(panel.getByRole("textbox", { name: "Your name" })).toHaveValue("Sam", { timeout: 15_000 });
  await expect(panel.getByRole("region", { name: "Voice" }).getByRole("radio", { name: /Morning me/ })).toBeChecked();
  await expect(panel.getByRole("region", { name: "Quiet hours" }).getByRole("list", { name: "Times" })).toContainText("Mon–Fri");
  await page.evaluate(() => document.fonts.ready);
  return panel;
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    test(`you ${theme} ${size}`, async ({ page }) => {
      const panel = await openYou(page, theme, width, height);
      await panel.getByRole("region", { name: "Names" }).scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`you-${theme}-${size}.png`);
      await panel.getByRole("region", { name: "Quiet hours" }).scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`you-${theme}-${size}-quiet.png`);
    });
  }
}
