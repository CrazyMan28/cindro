import { expect, type Page, test } from "@playwright/test";
import { openTeam, startTeamCore, type TeamCore, type TeamMode } from "./teamCore";

/**
 * S03 review: Team at the phone and desktop sizes MOTION §6.4 names (412×915, 1280×800), dark
 * and light, on a fake Core: pinned faces, the bot that needs you under the executive with its
 * glow, helpers nested under their bot (Detailed), the Hire tile; the only-the-executive team;
 * and a refused pin said next to it. Reduced motion, so nothing is mid-animation.
 */

let core: TeamCore;
test.afterEach(async () => { await core.close(); });

const SIZES = [["compact", 412, 915], ["expanded", 1280, 800]] as const;

async function open(page: Page, mode: TeamMode, theme: "dark" | "light", width: number, height: number) {
  core = await startTeamCore(mode);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTeam(page, core, { width, height }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(() => document.fonts.ready);
}

/** The ping round trip in the top bar changes from run to run: show a fixed one. */
async function steadyLatency(page: Page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("span")) {
      if (/^(<1|\d+) ms$/.test(el.textContent)) el.textContent = "20 ms";
    }
  });
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of SIZES) {
    test(`team ${theme} ${size}`, async ({ page }) => {
      await open(page, "data", theme, width, height);
      await expect(page.getByRole("link", { name: /Bisect the flaky commit/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Mia, Pay 129 EUR/ })).toBeVisible();
      await steadyLatency(page);
      await expect(page).toHaveScreenshot(`team-${theme}-${size}.png`);
    });

    test(`team ${theme} ${size}, only the executive`, async ({ page }) => {
      await open(page, "exec", theme, width, height);
      await expect(page.getByRole("button", { name: "Hire a bot" })).toBeVisible();
      await steadyLatency(page);
      await expect(page).toHaveScreenshot(`team-${theme}-${size}-exec.png`);
    });
  }

  test(`team ${theme} expanded, a refused pin`, async ({ page }) => {
    await open(page, "data", theme, 1280, 800);
    core.refusePins = true;
    const echo = page.getByRole("list", { name: "Chats" }).getByRole("listitem", { name: "Echo" });
    await echo.hover();
    await echo.getByRole("button", { name: "Pin Echo" }).click();
    await expect(echo.getByRole("alert")).toContainText("Couldn't save your pins");
    await page.mouse.move(0, 0);
    await steadyLatency(page);
    await expect(page).toHaveScreenshot(`team-${theme}-expanded-pin-refused.png`);
  });
}
