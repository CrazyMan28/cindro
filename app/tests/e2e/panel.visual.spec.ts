import { expect, test, type Page } from "@playwright/test";
import { fragFor, startPanelCore, type PanelCore } from "./panelCore";

// S08 DoD: the bot panel at the two sizes MOTION §6.4 names, dark and light: the side panel
// beside the chat at 1280×800, and the bottom sheet at half height on the phone (412×915).
// A scripted Core (tests/e2e/panelCore.ts); reduced motion and a fixed clock so nothing moves.
let core: PanelCore | undefined;

test.afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function openForge(page: Page, theme: "dark" | "light", width: number, height: number) {
  core = await startPanelCore();
  await page.clock.setFixedTime(new Date("2026-06-01T10:00:00"));
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/team/forge?theme=${theme}#${fragFor(core)}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

/**
 * The top bar's round-trip time is measured live, so it differs every run, and its width moves
 * the pill beside it: it is taken out of the picture before the shot.
 */
async function shoot(page: Page, name: string) {
  const rtt = page.getByText(/^\d+ ms$/);
  if (await rtt.count()) await rtt.evaluate((el) => { el.style.display = "none"; });
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(name, { animations: "disabled" });
}

for (const theme of ["dark", "light"] as const) {
  test(`panel ${theme} expanded`, async ({ page }) => {
    await openForge(page, theme, 1280, 800);
    const panel = page.getByRole("region", { name: "Forge's panel" });
    await expect(panel.getByRole("list", { name: "What Forge did" })).toContainText("Read the CI log", { timeout: 15_000 });
    await expect(panel.getByRole("figure", { name: "Forge's computer" })).toContainText("Awake");
    await shoot(page, `panel-${theme}-expanded.png`);
  });

  test(`panel ${theme} compact sheet`, async ({ page }) => {
    await openForge(page, theme, 412, 915);
    await page.getByRole("button", { name: "Open Forge's panel" }).click({ timeout: 15_000 });
    const sheet = page.getByRole("dialog", { name: "Forge" });
    await expect(sheet).toHaveAttribute("data-detent", "half");
    await expect(sheet.getByRole("list", { name: "Suggestions" })).toBeVisible({ timeout: 15_000 });
    // The handle is a full 44 target (DESIGN §4.3), not the 4 px bar it draws.
    const grab = await sheet.getByRole("button", { name: "Make taller" }).boundingBox();
    expect(grab?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(grab?.width ?? 0).toBeGreaterThanOrEqual(44);
    await shoot(page, `panel-${theme}-compact-sheet.png`);
  });
}
