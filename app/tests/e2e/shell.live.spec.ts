import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * F09 live (@live): the app connects to a real jarvisd and the pill says Connected; with jarvisd
 * killed it says "Reconnecting in N s · Retry now"; after a restart it is Connected again, by
 * Retry now or by itself.
 */
let d: Jarvisd | undefined;
test.afterEach(async () => { await d?.stop(); d = undefined; });

test("@live the pill follows a real Core through a crash and a restart", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd();
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home#${frag}`);
  const pill = page.getByRole("status", { name: "Connection" });
  await expect(pill).toContainText("Connected", { timeout: 20_000 });
  // The key never stays in the address bar.
  expect(new URL(page.url()).hash).toBe("");

  await d.kill();
  await expect(pill).toContainText(/Reconnecting in \d+ s/, { timeout: 20_000 });
  await expect(pill.getByRole("button", { name: "Retry now" })).toBeVisible();

  await d.restart();
  await pill.getByRole("button", { name: "Retry now" }).click();
  await expect(pill).toContainText("Connected", { timeout: 30_000 });
});

test("@live after a restart the app reconnects by itself, and the page speaks only while connected", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd();
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home#${frag}`);
  const pill = page.getByRole("status", { name: "Connection" });
  const main = page.getByRole("main");
  await expect(pill).toContainText("Connected", { timeout: 20_000 });
  await expect(main.getByRole("region", { name: "Needs you" })).toBeVisible({ timeout: 20_000 });

  await d.kill();
  await expect(pill).toContainText(/Reconnecting in \d+ s/, { timeout: 20_000 });
  // X9: no sample data while Core is away; the page says so, with the one fix.
  await expect(main.getByRole("alert")).toContainText("cindro-core isn't reachable");
  await expect(main.getByRole("region", { name: "Needs you" })).toHaveCount(0);

  await d.restart();
  // No click: the backoff timer brings it back (at most the 30 s cap, plus jitter).
  await expect(pill).toContainText("Connected", { timeout: 45_000 });
  await expect(main.getByRole("region", { name: "Needs you" })).toBeVisible({ timeout: 20_000 });
  await expect(main.getByRole("alert")).toHaveCount(0);
});

test("@live the wake reads Core's boot status, then the top bar shows the round trip", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd();
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home?wake#${frag}`);
  const wake = page.getByTestId("wake");
  await expect(wake).toBeVisible({ timeout: 20_000 });
  // Core's own words: how many bots are awake.
  await expect(wake.getByText(/bots? awake/)).toBeVisible({ timeout: 10_000 });
  await expect(wake).toHaveCount(0, { timeout: 10_000 });
  // Connected silently: no Connect screen; the latency label is a real ping.
  const banner = page.getByRole("banner");
  await expect(banner.getByText(/^(<1 ms|\d+ ms)$/)).toBeVisible({ timeout: 20_000 });
  expect(new URL(page.url()).pathname).toBe("/home");
});
