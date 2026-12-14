import { expect, type Page, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P09 live: a fresh Core. Connected › Phone calls › Who answers: turn "Bots answer calls" off;
 * a fresh page shows it still off (the phone.calls.settings round trip). Phone permissions shows
 * Core's seven rows.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live phone calls: Bots answer calls round trip, and the seven phone permissions", async ({ page }) => {
  test.setTimeout(150_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  const openFold = async (name: string, on: Page = page) => {
    const phone = on.getByRole("region", { name: "Phone calls" });
    await phone.getByRole("button", { name: "Open Phone calls" }).click({ timeout: 20_000 });
    const fold = phone.getByRole("region", { name });
    await fold.getByRole("button", { name: `Open ${name}` }).click({ timeout: 20_000 });
    return fold;
  };

  await page.goto(`/home?sheet=connected#${frag}`);
  let who = await openFold("Who answers");
  const sw = who.getByRole("switch", { name: "Bots answer calls" });
  await expect(sw).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");

  // A fresh page reads Core again: nothing kept from the first one.
  const again = await page.context().newPage();
  await again.setViewportSize({ width: 1280, height: 800 });
  await again.goto(`/home?sheet=connected#${frag}`);
  who = await openFold("Who answers", again);
  await expect(who.getByRole("switch", { name: "Bots answer calls" })).toHaveAttribute("aria-checked", "false", { timeout: 15_000 });

  const perms = again.getByRole("region", { name: "Phone calls" }).getByRole("region", { name: "Phone permissions" });
  await perms.getByRole("button", { name: "Open Phone permissions" }).click();
  await expect(perms.getByRole("list", { name: "Phone permissions" }).getByRole("radiogroup")).toHaveCount(7, { timeout: 15_000 });
});
