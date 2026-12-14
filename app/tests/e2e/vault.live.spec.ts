import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RawCore } from "./rawCore";

/**
 * P07 live: a fresh Core. Safety › Vault › Recovery PIN sets a PIN and the line says Set (and Core
 * agrees); About › Updates shows Core's own version, and Check now shows the words for what Core
 * answers: up to date, the version that's ready, or why it can't.
 */
let d: Jarvisd | undefined;
let raw: RawCore | undefined;

test.afterEach(async () => {
  raw?.close();
  raw = undefined;
  await d?.stop();
  d = undefined;
});

/** The words the app shows for an `update.check` answer (src/copy/strings.ts about.updates). */
function updateWords(u: { ok?: boolean; behind?: boolean | number; latest?: string; reason?: string }): RegExp {
  if (!u.ok) return /^Cindro Core (can't update itself here\. Use the installer instead\.|couldn't check for updates just now\.)$/;
  const behind = u.behind === true || (typeof u.behind === "number" && u.behind > 0);
  if (!behind) return /^Up to date\.$/;
  const v = /^v?(\d+\.\d+[\w.-]*)$/.exec(u.latest ?? "")?.[1];
  return v ? new RegExp(`^Version ${v.replace(/\./g, "\\.")} is ready\\.$`) : /^A newer version is ready\.$/;
}

test("@live Vault recovery PIN and About updates on a fresh Core", async ({ page }) => {
  test.setTimeout(180_000);
  d = await startJarvisd({});
  raw = await RawCore.open(d.url, d.adminToken);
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
  expect(await raw.callRaw("recovery_pin.status", {})).toMatchObject({ set: true });
  // The PIN never stays in its fields.
  await expect(pin.getByLabel("New PIN", { exact: true })).toHaveValue("");

  const settings = (await raw.callRaw("settings.get", {})) as { version?: string };
  await page.goto(`/home?sheet=about#${frag}`);
  const about = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "About" });
  const updates = about.getByRole("region", { name: "Updates" });
  if (settings.version) await expect(updates.getByText(`Version ${settings.version}`, { exact: true })).toBeVisible({ timeout: 20_000 });
  await updates.getByRole("button", { name: "Open Updates" }).click({ timeout: 20_000 });
  await updates.getByRole("button", { name: "Check now" }).click();
  // What Core says now (a second check answers the same; it only reads).
  const u = (await raw.callRaw("update.check", {})) as { ok?: boolean; behind?: boolean | number; latest?: string; reason?: string };
  await expect(updates.getByRole("status").filter({ hasText: updateWords(u) })).toBeVisible({ timeout: 60_000 });
});
