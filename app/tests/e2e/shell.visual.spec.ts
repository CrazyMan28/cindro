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

// The layers over the frame: the Ask card with its terra ring (desktop) and the Cindro sheet
// above the floating ask and the bottom bar (phone), dark and light.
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
