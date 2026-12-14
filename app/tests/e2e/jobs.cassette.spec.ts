import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";

/**
 * S07 (ARCHITECTURE 10.3 step 1): the app against the cassette daemon, no Core. The cassette holds
 * the app's own connect for the executive's chat while a job it started is running
 * (`bun run cassettes:record-app`): the thread shows that one job card, real and live, with its
 * Stop, and the bot's line and the Now pill say the same.
 */
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

test("a running job from the cassette daemon is one live card with Stop", async ({ page }) => {
  daemon = await startCassetteDaemon(readCassette("app-job-running.json"));
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
  await page.goto(`/team/exec#${frag}`);
  const card = page.getByRole("article", { name: "Tidy the downloads" });
  await expect(card).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  await expect(card).toHaveAttribute("data-state", "running");
  await expect(card.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Tidy the downloads" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Now/ })).toBeVisible();
  expect(daemon.mismatches()).toEqual([]);
});
