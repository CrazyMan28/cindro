import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";
import { walkSettings } from "./settingsWalk";

// F09 DoD: the frame at every size class, dark and light: compact at the phone size and expanded
// at the desktop size MOTION §6.4 names (412×915, 1280×800), medium (800) and large (1440). No
// link, so the pill reads "Not connected" and the page says cindro-core isn't reachable with
// Connect (X9: no sample data); reduced motion so nothing is mid-animation.

// Home's greeting line shows the date and time (S02): one fixed morning, so every run matches.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-14T09:41:00"));
});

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

// The layers over the frame: the Ask card (desktop) and the Cindro sheet above the floating ask
// and the bottom bar (phone), dark and light.
for (const theme of ["dark", "light"] as const) {
  test(`shell ${theme} expanded, Ask open`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/home?theme=${theme}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Ask" }).getByRole("combobox", { name: "Ask" })).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}-expanded-ask.png`);
  });

  test(`shell ${theme} compact, Cindro sheet open`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/home?theme=${theme}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByRole("button", { name: "Cindro", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Cindro" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}-compact-sheet.png`);
  });

  // S12: Settings in the sheet: the tiles (quiet bars until Core says), search, and a panel.
  test(`shell ${theme} expanded, Cindro sheet on Connected`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/home?theme=${theme}&sheet=connected`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const sheet = page.getByRole("dialog", { name: "Cindro" });
    await expect(sheet.getByRole("region", { name: "Connected" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}-expanded-sheet-connected.png`);
  });

  // P06: Safety leads with Use of this PC, then the strip, the ladder, Standing OKs, Restore
  // points and More (no Core here, so quiet bars).
  test(`shell ${theme} expanded, Cindro sheet on Safety`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/home?theme=${theme}&sheet=safety`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const sheet = page.getByRole("dialog", { name: "Cindro" });
    await expect(sheet.getByRole("region", { name: "Restore points" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}-expanded-sheet-safety.png`);
  });

  test(`shell ${theme} expanded, Settings search`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/home?theme=${theme}&sheet=you`);
    const sheet = page.getByRole("dialog", { name: "Cindro" });
    await sheet.getByRole("searchbox", { name: "Search settings" }).fill("phone");
    await expect(sheet.getByRole("button", { name: /^Pair a phone/ })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}-expanded-sheet-search.png`);
  });
}

// S12 review (m9): the sheet over a recorded Core (the cassette daemon), so the shots hold Core's
// summaries, rows with their state, and the computer switch waiting for your phone.
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    test(`shell ${theme} ${size}, Settings over Core`, async ({ page }) => {
      daemon = await startCassetteDaemon(readCassette(size === "compact" ? "app-settings-compact.json" : "app-settings.json"));
      const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/home?theme=${theme}&sheet=you#${frag}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await walkSettings(page, 15_000, async () => {
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`shell-${theme}-${size}-settings-connected.png`);
      });
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`shell-${theme}-${size}-settings-waiting.png`);
      expect(daemon.mismatches()).toEqual([]);
    });
  }
}

// S10: Ask's results, its keys and the phone card (input at the bottom, results above it). No
// link, so only the app's own places and the Cindro sheet's tiles are found, and the footer says
// the rest wasn't searched; the first row is the active one.
for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["expanded", 1280, 800], ["compact", 412, 915]] as const) {
    test(`shell ${theme} ${size}, Ask results`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/home?theme=${theme}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.getByRole("button", { name: /Ask/ }).click();
      const dialog = page.getByRole("dialog", { name: "Ask" });
      await dialog.getByRole("combobox", { name: "Ask" }).fill("in");
      await expect(dialog.getByRole("option", { name: "Inbox", exact: true })).toHaveAttribute("aria-selected", "true");
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`shell-${theme}-${size}-ask-results.png`);
    });
  }

  test(`shell ${theme} expanded, Ask keys`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/home?theme=${theme}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByRole("button", { name: /Ask/ }).click();
    const dialog = page.getByRole("dialog", { name: "Ask" });
    await dialog.getByRole("combobox", { name: "Ask" }).fill("?");
    await expect(dialog.getByRole("region", { name: "Keys" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}-expanded-ask-keys.png`);
  });
}
