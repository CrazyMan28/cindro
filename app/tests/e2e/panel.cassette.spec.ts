import { expect, test } from "@playwright/test";
import { readCassette } from "../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../fake-daemon/server";

/**
 * S08 on the cassette daemon (no Core): at 1280 the executive's page has its panel beside the
 * chat, with its three tabs and an empty history that leads somewhere. The recorded connect
 * includes the panel's reads (`bots.panel`, `action.list`), so a changed read fails here.
 */
let daemon: CassetteDaemon | undefined;

test.afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

test("the executive's panel shows beside the chat from the recorded connect", async ({ page }) => {
  daemon = await startCassetteDaemon(readCassette("app-chat-turn.json"));
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: daemon.url, key: "cassette-client-placeholder-key" }).toString();
  await page.goto(`/team/exec#${frag}`);
  const panel = page.getByRole("region", { name: "Cindro's panel" });
  await expect(panel).toBeVisible({ timeout: 15_000 });
  // P02 adds How it works as the fourth tab.
  await expect(panel.getByRole("tab")).toHaveText(["Activity", "Tasks", "Library", "How it works"]);
  await expect(panel.getByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByText("Cindro hasn't done anything yet")).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByRole("button", { name: "Give it a task" })).toBeEnabled();
  expect(daemon.mismatches()).toEqual([]);
});
