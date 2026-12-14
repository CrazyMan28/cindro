import { expect, test } from "@playwright/test";
import { pairTestDevice } from "../contract/harness/devicePair";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P04 live: Devices against a real Core. The app mints a code (Add a computer), a test computer
 * pairs with it through the harness, the app shows it, a switch changes what bots may use there
 * (Core's answer shows), and Forget removes it.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live Devices: pair a computer with the app's code, change what bots may use there, forget it", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=connected#${frag}`);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Connected" });
  const devices = panel.getByRole("region", { name: "Devices" });
  await expect(devices.getByText("No devices yet")).toBeVisible({ timeout: 20_000 });
  // No devices: the adds are right there (P04 review, no Open to find them).
  await devices.getByRole("button", { name: "Add a computer" }).click();
  const add = devices.getByRole("group", { name: "Add a computer" });
  const shown = (await add.getByTestId("pair-code").textContent()) ?? "";
  const code = shown.replace(/\D/g, "");
  expect(code).toMatch(/^\d{6}$/);
  await pairTestDevice({ devicePort: d.devicePort, code, name: "Test laptop", kind: "laptop", role: "client" });
  const list = devices.getByRole("list", { name: "Devices" });
  await expect(list.getByRole("heading", { name: "Test laptop" })).toBeVisible({ timeout: 15_000 });
  await list.getByRole("button", { name: "Open Test laptop" }).click();
  const lend = devices.getByRole("group", { name: "What bots may use on Test laptop" });
  const files = lend.getByRole("switch", { name: "Files" });
  await expect(files).toHaveAttribute("aria-checked", "false");
  await files.click();
  await expect(files).toHaveAttribute("aria-checked", "true", { timeout: 10_000 });
  await list.getByRole("button", { name: "More for Test laptop" }).click();
  await list.getByRole("button", { name: "Forget Test laptop" }).click();
  await devices.getByRole("button", { name: "Forget", exact: true }).click();
  await expect(list.getByRole("heading", { name: "Test laptop" })).toHaveCount(0, { timeout: 15_000 });
});
