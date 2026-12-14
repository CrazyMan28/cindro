import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S03 live (@live): Team reads a real Core. A subagent dispatched from Cindro's chat nests under
 * Cindro with a ✦ badge; a pin made in one window shows up in a second connected window.
 */
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: RawCore | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  await brain?.close();
  admin = undefined;
  d = undefined;
  brain = undefined;
});

test("@live a dispatched subagent nests under its bot; a pin syncs to a second window", async ({ browser }) => {
  test.setTimeout(150_000);
  // The subagent's turn holds long enough for the test to see it running.
  brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("SUB_LIVE"), delayMs: 60_000, say: "Done." }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };

  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  const one = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const two = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await one.goto(`/team#${frag}`);
  await two.goto(`/team#${frag}`);
  const chats = one.getByRole("list", { name: "Chats" });
  const cindro = chats.getByRole("listitem", { name: "Cindro" });
  await expect(cindro).toBeVisible({ timeout: 20_000 });

  await admin.callRaw("agents.dispatch", {
    parent_session_id: standing.session_id,
    task: "SUB_LIVE: read the logs",
    system_prompt: "You read logs.",
    brain: "api",
    model: MOCK_MODEL,
  });
  await expect(cindro.getByText("✦ 1")).toBeVisible({ timeout: 20_000 });
  await expect(cindro.getByRole("list", { name: "Subagents" }).getByRole("listitem")).toHaveCount(1);

  await cindro.getByRole("button", { name: "Pin Cindro" }).click();
  await expect(one.getByRole("toolbar", { name: "Pinned bots" }).getByRole("button", { name: "Open Cindro" })).toBeVisible();
  await expect(two.getByRole("toolbar", { name: "Pinned bots" }).getByRole("button", { name: "Open Cindro" })).toBeVisible({ timeout: 15_000 });
  const prefs = (await admin.callRaw("ui.prefs.get", {})) as { pins?: string[] };
  expect(prefs.pins).toEqual(["exec"]);
});
