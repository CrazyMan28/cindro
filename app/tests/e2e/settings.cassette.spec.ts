import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";
import { walkSettings } from "./settingsWalk";

/**
 * S12 against the cassette daemon (no Core): the Cindro sheet's tiles carry Core's recorded
 * summaries, panels open in place with rows that say what they are, and the computer switch waits
 * for your phone. The daemon answers only what was recorded, so the app makes exactly those calls.
 */
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

test("the Cindro sheet plays Core's recorded settings, and the switch waits for your phone", async ({ page }) => {
  daemon = await startCassetteDaemon(readCassette("app-settings.json"));
  const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=you#${frag}`);
  const { sheet, sw } = await walkSettings(page, 15_000);
  await expect(sw).toHaveAttribute("aria-busy", "true");
  await expect(sheet.getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Waiting for your OK/);
  expect(daemon.mismatches()).toEqual([]);
});

// m3: compact is the whole screen, and the panel scrolls inside it.
test("compact: the sheet is the whole screen and its panel scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/home?sheet=you");
  const sheet = page.getByRole("dialog", { name: "Cindro" });
  await expect(sheet.getByRole("region", { name: "You" })).toBeVisible();
  await expect.poll(async () => sheet.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 640 });
  const scrolls = await sheet.evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === "auto");
  expect(scrolls).toBe(true);
});
