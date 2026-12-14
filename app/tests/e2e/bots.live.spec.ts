import { expect, type Page, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S03 live (@live): Team reads a real Core. A subagent dispatched from Cindro's chat nests under
 * Cindro (Detailed) with its helpers badge; a pin made in one window shows up in a second
 * connected window. A specialist's own chat, mid-turn, is that bot's row, never a helper.
 */
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: RawCore | undefined;
let pages: Page[] = [];

test.afterEach(async () => {
  for (const p of pages) await p.close();
  pages = [];
  admin?.close();
  await d?.stop();
  await brain?.close();
  admin = undefined;
  d = undefined;
  brain = undefined;
});

async function openTeam(browser: import("@playwright/test").Browser, core: Jarvisd): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  pages.push(page);
  await page.goto(`/team#${new URLSearchParams({ core: core.url, key: core.adminToken }).toString()}`);
  return page;
}

test("@live a dispatched subagent nests under its bot; a pin syncs to a second window", async ({ browser }) => {
  test.setTimeout(150_000);
  // The subagent's turn holds long enough for the test to see it running.
  brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("SUB_LIVE"), delayMs: 60_000, say: "Done." }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  // Simple hides the helper lists (P.one-chat-per-bot); Team in Detailed shows them nested.
  await admin.callRaw("ui.prefs.set", { screens: { team: "detailed" } });
  const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };

  const one = await openTeam(browser, d);
  const two = await openTeam(browser, d);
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
  await expect(cindro.getByRole("list", { name: "Subagents" }).getByRole("listitem")).toHaveCount(1, { timeout: 20_000 });
  await expect(cindro.getByText("1 helper working")).toHaveCount(1);

  await cindro.hover();
  await cindro.getByRole("button", { name: "Pin Cindro" }).click();
  await expect(one.getByRole("toolbar", { name: "Pinned bots" }).getByRole("button", { name: "Open Cindro" })).toBeVisible();
  await expect(two.getByRole("toolbar", { name: "Pinned bots" }).getByRole("button", { name: "Open Cindro" })).toBeVisible({ timeout: 15_000 });
  const prefs = (await admin.callRaw("ui.prefs.get", {})) as { pins?: string[] };
  expect(prefs.pins).toEqual(["exec"]);
});

test("@live a specialist's own chat at work is its row, not a helper", async ({ browser }) => {
  test.setTimeout(150_000);
  brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("SPEC_LIVE"), delayMs: 60_000, say: "Done." }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("ui.prefs.set", { screens: { team: "detailed" } });
  const hired = (await admin.callRaw("bots.hire", {
    bot: { name: "Forge" },
    agent_def: { description: "Builds things", system_prompt: "You build things.", brain: "api", model: MOCK_MODEL },
  })) as { bot: { id: string } };
  const standing = (await admin.callRaw("bots.standing", { id: hired.bot.id })) as { session_id: string };
  await admin.callRaw("session.switch_brain", { session_id: standing.session_id, brain: "api", model: MOCK_MODEL });

  const page = await openTeam(browser, d);
  const forge = page.getByRole("list", { name: "Chats" }).getByRole("listitem", { name: "Forge" });
  await expect(forge).toBeVisible({ timeout: 20_000 });
  await admin.callRaw("session.send", { session_id: standing.session_id, text: "SPEC_LIVE build it" });
  // Core now lists Forge's chat in agents.running; give Team a poll or two to read it.
  await expect.poll(async () => {
    const r = (await admin?.callRaw("agents.running", {})) as { agents: { id: string; running?: boolean }[] };
    return r.agents.some((a) => a.id === standing.session_id && a.running === true);
  }, { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(11_000);
  await expect(page.getByRole("heading", { name: "Other helpers" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Subagents" })).toHaveCount(0);
  await expect(forge.getByText(/helpers? working/)).toHaveCount(0);
});
