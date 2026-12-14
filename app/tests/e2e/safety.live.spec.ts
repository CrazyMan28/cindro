import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P06 live: Settings › Safety against a real Core. A fresh Core says the Safety reviewer isn't set
 * up; Ask first applies at once (it was never exposed); the activity record checks out.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live Safety on a fresh Core", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=safety#${frag}`);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Safety" });
  const reviewer = panel.getByRole("region", { name: "Safety reviewer" });
  await expect(reviewer.getByText("Not set up")).toBeVisible({ timeout: 20_000 });
  const modes = panel.getByRole("region", { name: "How much bots do alone" });
  await expect(modes.getByText("Safety reviewer decides")).toBeVisible();
  await modes.getByRole("button", { name: "Open How much bots do alone" }).click();
  await modes.getByRole("radio", { name: "Ask first" }).click();
  await modes.getByRole("button", { name: "Use this" }).click();
  await expect(modes.getByText("Saved")).toBeVisible({ timeout: 15_000 });
  const record = panel.getByRole("region", { name: "Activity record" });
  await record.getByRole("button", { name: "Open Activity record" }).click();
  await record.getByRole("button", { name: "Check the record" }).click();
  await expect(record.getByText(/^All \d+ entries check out\.$/)).toBeVisible({ timeout: 15_000 });
});
