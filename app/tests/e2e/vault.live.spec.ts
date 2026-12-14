import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P07 live: a fresh Core. Safety › Vault › Recovery PIN sets a PIN and the line says Set;
 * About › Updates › Check now shows what Core says.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live Vault recovery PIN and About updates on a fresh Core", async ({ page }) => {
  test.setTimeout(150_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=safety#${frag}`);
  const safety = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Safety" });
  const vault = safety.getByRole("region", { name: "Vault" });
  await vault.getByRole("button", { name: "Open Vault" }).click({ timeout: 20_000 });
  const pin = vault.getByRole("region", { name: "Recovery PIN" });
  await expect(pin.getByText("Not set yet")).toBeVisible({ timeout: 15_000 });
  await pin.getByRole("button", { name: "Open Recovery PIN" }).click();
  await pin.getByLabel("New PIN", { exact: true }).fill("482916");
  await pin.getByLabel("New PIN again").fill("482916");
  await pin.getByRole("button", { name: "Save PIN" }).click();
  await expect(pin.getByText("Set", { exact: true })).toBeVisible({ timeout: 15_000 });

  await page.goto(`/home?sheet=about#${frag}`);
  const about = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "About" });
  const updates = about.getByRole("region", { name: "Updates" });
  await updates.getByRole("button", { name: "Open Updates" }).click({ timeout: 20_000 });
  await updates.getByRole("button", { name: "Check now" }).click();
  await expect(updates.getByText(/^(Up to date\.|A newer version is ready\.|Cindro Core can't .+|Cindro Core couldn't .+)$/)).toBeVisible({ timeout: 60_000 });
});
