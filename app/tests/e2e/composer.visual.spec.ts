import { expect, test, type Page } from "@playwright/test";
import { ScriptedCore, history } from "./scriptedCore";

/**
 * S05 composer states (PLAN §2 "the screenshot spec", review fixes), dark and light at the
 * phone (412 × 915) and desktop (1280 × 800) sizes, against a scripted Core, reduced motion so
 * nothing is mid-move:
 * - idle: the empty well under a finished exchange;
 * - working: Queue and Stop side by side, and your bubbles: refused (Retry, Delete), Sent, and one
 *   that waits for this step;
 * - menu: the `/` menu open with a highlighted row;
 * - hint: plan mode on for every chat, an image chip with the "can't see images" hint, and an
 *   intent chip with its Tab key.
 */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC", "base64");

const SIZES = [["compact", 412, 915], ["expanded", 1280, 800]] as const;

async function shot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  // The ping round trip in the top bar changes from run to run.
  await expect(page).toHaveScreenshot(name, { animations: "disabled", caret: "hide", mask: [page.getByText(/^(<1|\d+) ms$/)] });
}

async function start(page: Page, theme: string, width: number, height: number, core: ScriptedCore) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await core.open(page, `/team/forge?theme=${theme}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const field = page.getByRole("combobox", { name: "Message Forge" });
  await expect(field).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("log", { name: "Chat with Forge" })).toContainText("nightly build", { timeout: 15_000 });
  return field;
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of SIZES) {
    test(`composer ${theme} ${size} idle`, async ({ page }) => {
      await start(page, theme, width, height, new ScriptedCore());
      await shot(page, `composer-${theme}-${size}-idle.png`);
    });

    test(`composer ${theme} ${size} working`, async ({ page }) => {
      const rows = history([{ kind: "message", role: "user", text: "Now refactor the release script" }, { kind: "turn_started" }]);
      const core = new ScriptedCore({ rows, state: "running" });
      let refuse = true;
      core.handle("session.send", () => (refuse ? { error: { code: "bad_request", message: "the message is too long" } } : { accepted: true }));
      const field = await start(page, theme, width, height, core);
      await expect(page.getByRole("button", { name: "Queue" })).toBeVisible();
      await field.fill("a very long message");
      await field.press("Enter");
      await expect(page.getByText("Didn't send · the message is too long")).toBeVisible();
      refuse = false;
      await field.fill("also update the changelog");
      await field.press("Enter");
      await expect(page.getByText("Will send after this step")).toBeVisible();
      await field.fill("and tag the release");
      await field.press("Enter");
      await expect(page.getByText("and tag the release")).toBeVisible();
      // Two messages waiting for the step say so once, under the last.
      await expect(page.getByText("Will send after this step")).toHaveCount(1);
      await field.blur();
      await shot(page, `composer-${theme}-${size}-working.png`);
    });

    test(`composer ${theme} ${size} menu`, async ({ page }) => {
      const field = await start(page, theme, width, height, new ScriptedCore());
      await field.focus();
      await page.keyboard.type("/");
      await expect(page.getByRole("listbox", { name: "Commands" })).toBeVisible();
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
      await shot(page, `composer-${theme}-${size}-menu.png`);
    });

    test(`composer ${theme} ${size} hint`, async ({ page }) => {
      const field = await start(page, theme, width, height, new ScriptedCore({ vision: false, plan: { restricted: true, source: "settings" } }));
      await page.getByLabel("Attach images").setInputFiles({ name: "screenshot.png", mimeType: "image/png", buffer: PNG });
      await expect(page.getByText("Forge's brain can't see images")).toBeVisible();
      await field.fill("open my inbox after you read this");
      await expect(page.getByRole("button", { name: "Open Inbox" })).toBeVisible();
      await field.blur();
      await shot(page, `composer-${theme}-${size}-hint.png`);
    });
  }
}
