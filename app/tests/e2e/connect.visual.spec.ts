import { expect, type Page, test } from "@playwright/test";
import { pairFake } from "./connect.fake";
import { installTauriShim } from "./tauriShim";

// S01, MOTION §6.4: Connect's steps in both themes at the desktop and phone sizes: the tiles, the
// address with its inline error, the code half typed, and the lend cards.
const SIZES = [["desktop", 1280, 800], ["phone", 412, 915]] as const;

async function open(page: Page, theme: string, width: number, height: number) {
  const fake = pairFake();
  fake.attach(await installTauriShim(page, fake.handler));
  await page.setViewportSize({ width, height });
  // Reduced motion, so the face and the steps are never mid-animation in a shot.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/connect?theme=${theme}`);
  await page.evaluate(() => document.fonts.ready);
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /Another computer/ })).toBeVisible();
  return main;
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of SIZES) {
    test(`connect ${theme} ${size}`, async ({ page }) => {
      const main = await open(page, theme, width, height);
      await expect(page).toHaveScreenshot(`connect-tiles-${theme}-${size}.png`);

      await main.getByRole("button", { name: /Another computer/ }).click();
      await main.getByLabel("Address").fill("http://nope");
      await main.getByRole("button", { name: "Next" }).click();
      await expect(main.getByRole("alert")).toBeVisible();
      await expect(page).toHaveScreenshot(`connect-address-error-${theme}-${size}.png`);

      await main.getByLabel("Address").fill("cindro-core");
      await main.getByRole("button", { name: "Next" }).click();
      await main.getByLabel("Pairing code").fill("123");
      await expect(page).toHaveScreenshot(`connect-code-${theme}-${size}.png`);

      await main.getByLabel("Pairing code").fill("123456");
      await expect(main.getByRole("switch", { name: "Files" })).toBeVisible();
      await expect(page).toHaveScreenshot(`connect-lend-${theme}-${size}.png`);
    });
  }
}
