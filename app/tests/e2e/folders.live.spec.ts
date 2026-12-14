import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P05 live: Folders and Remote machines against a real Core. The executive's own folder is listed
 * and opens to its sync line; Remote machines on a Core without outpost-mcp says so plainly, with
 * Set it up and Try again (never a spinner, never a dead end).
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live Folders and Remote machines on a fresh Core", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=connected#${frag}`);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Connected" });
  const folders = panel.getByRole("region", { name: "Folders" });
  await expect(folders.getByText("1 folder")).toBeVisible({ timeout: 20_000 });
  await folders.getByRole("button", { name: "Open Folders" }).click();
  const list = folders.getByRole("list", { name: "Folders" });
  await expect(list.getByRole("heading", { name: "Cindro" })).toBeVisible();
  await list.getByRole("button", { name: "Open Cindro" }).click();
  await expect(list.getByText("Synced by the Cindro app on each computer")).toBeVisible({ timeout: 15_000 });
  const machines = panel.getByRole("region", { name: "Remote machines" });
  await expect(machines.getByText(/^Remote machines aren't set up on .+ yet\.$/)).toBeVisible({ timeout: 40_000 });
  await expect(machines.getByRole("button", { name: "Set it up" })).toBeVisible();
  await expect(machines.getByRole("button", { name: "Try again" })).toBeVisible();
});
