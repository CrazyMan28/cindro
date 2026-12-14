import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";

/**
 * S04 (F07 Outcome): the app against the cassette daemon, no Core. The cassette holds the app's
 * own connect for the executive's chat and one recorded mock-brain turn
 * (`bun run cassettes:record-app`); the daemon answers only what was recorded and closes the
 * connection on anything else, so the app must make exactly the calls it made then.
 */
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

test("the executive's chat plays a recorded turn from the cassette daemon", async ({ page }) => {
  daemon = await startCassetteDaemon(readCassette("app-chat-turn.json"));
  const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
  await page.goto(`/team/exec#${frag}`);
  const log = page.getByRole("log", { name: "Chat with Cindro" });
  await expect(log).toContainText("CASSETTE_HELLO", { timeout: 15_000 });
  await expect(log).toContainText("Hello from the recorded turn.", { timeout: 15_000 });
  expect(daemon.mismatches()).toEqual([]);
});
