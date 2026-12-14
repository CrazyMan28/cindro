import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { adminCall, deviceDriver, type DeviceDriver } from "./deviceDriver";
import { installTauriShim, noLocalCore } from "./tauriShim";

/**
 * S01 live (@live, PLAN S01 Live test): pair as a client against jarvisd's device port with a
 * code the harness mints, through the built app's real Connect and Tauri paths (Rust's device
 * link played over a real socket, deviceDriver.ts). The lend step reads Core's values and saves
 * them with devices.lend.set; then the app runs on the paired Core.
 */
let d: Jarvisd | undefined;
let driver: DeviceDriver | undefined;
test.afterEach(async () => {
  driver?.close();
  await d?.stop();
  d = undefined;
});

test("@live pairs with a minted code, saves what bots may use, and runs on the paired Core", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd();
  const core = d;
  const call = (method: string, params: Record<string, unknown> = {}) => adminCall(core.url, core.adminToken, method, params);
  await expect.poll(() => call("ping").then(() => true, () => false), { timeout: 20_000 }).toBe(true);
  const { code } = (await call("devices.pair_start", { role: "client" })) as { code: string };

  const dev = deviceDriver();
  driver = dev;
  const shim = await installTauriShim(page, (cmd, args) => dev.handle(cmd, args) ?? noLocalCore(cmd));
  dev.attach(shim);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/connect");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /Another computer/ }).click();
  await main.getByLabel("Address").fill(`127.0.0.1:${String(d.devicePort)}`);
  await main.getByRole("button", { name: "Next" }).click();
  await main.getByLabel("Pairing code").fill(code);

  // Core's own lend for this new device (all off by default), then Files on.
  const files = main.getByRole("switch", { name: "Files" });
  await expect(files).toBeVisible({ timeout: 20_000 });
  await expect(files).not.toBeChecked();
  await files.click();
  await main.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 });
  // On the paired Core the pill names it, with the round trip of a real ping (PLAN S01).
  const overview = (await call("devices.overview")) as { server: { name: string } };
  const name = overview.server.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(page.getByRole("status", { name: "Connection" })).toHaveText(new RegExp(`Connected to ${name} · (<1|\\d+) ms$`), { timeout: 20_000 });

  const id = dev.deviceId();
  expect(id).toBeTruthy();
  const lend = (await call("devices.lend.get", { device_id: id })) as { lend: { files: boolean; real: string } };
  expect(lend.lend.files).toBe(true);
});
