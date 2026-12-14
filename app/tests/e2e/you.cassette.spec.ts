import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";

/**
 * P01: Settings › You against the cassette daemon, no Core. The cassette holds the app's own
 * connect while You loads (`bun run cassettes:record-app`, you.record.spec.ts): your own voice
 * chosen, your name, and a quiet time on weekdays. The daemon answers only what was recorded, so
 * the app must make exactly the reads it made then, and show Core's answers.
 */
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

test("You shows Core's names, voices and quiet times from the cassette daemon", async ({ page }) => {
  daemon = await startCassetteDaemon(readCassette("app-you.json"));
  const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=you#${frag}`);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "You" });
  await expect(panel.getByRole("textbox", { name: "Your name" })).toHaveValue("Sam", { timeout: 15_000 });
  const voice = panel.getByRole("region", { name: "Voice" });
  await expect(voice.getByRole("radiogroup", { name: "Cindro speaks with" })).toBeVisible();
  await expect(voice.getByRole("radio", { name: /Morning me/ })).toBeChecked();
  // Only your own voices and the chosen one show first; the stock voices are folded.
  await expect(voice.getByRole("button", { name: /^All voices \(\d+\)$/ })).toHaveAttribute("aria-expanded", "false");
  const quiet = panel.getByRole("region", { name: "Quiet hours" });
  await expect(quiet.getByRole("radio", { name: "Normal" })).toBeChecked();
  await expect(quiet.getByRole("list", { name: "Times" })).toContainText(/Sleep · Mon–Fri · /);
  await expect(quiet.getByRole("group", { name: "Add a time" })).toHaveCount(0);
  expect(daemon.mismatches()).toEqual([]);
});
