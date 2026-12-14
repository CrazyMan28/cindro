import { expect, test, type Page } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S04 live (@live): the chat thread on a real Core with the mock brain. A turn streams in and
 * finishes; a long chat reopens from cache at once; Stop ends a running turn with "Stopped".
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

/** The executive's chat on the api brain, so its turns go to the mock brain. */
async function execChat(core: RawCore): Promise<string> {
  const standing = (await core.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
  await core.callRaw("session.switch_brain", { session_id: standing.session_id, brain: "api", model: MOCK_MODEL });
  return standing.session_id;
}

/** Waits until the session has `n` finished turns. */
async function finals(core: RawCore, sid: string, n: number, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const h = (await core.callRaw("session.history", { session_id: sid, limit: 2_000 })) as { events?: { ev?: { kind?: string } }[] };
    if ((h.events ?? []).filter((e) => e.ev?.kind === "final").length >= n) return;
    if (Date.now() > end) throw new Error(`fewer than ${String(n)} finished turns within ${String(ms)} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const frag = (x: Jarvisd) => new URLSearchParams({ core: x.url, key: x.adminToken }).toString();
const log = (page: Page) => page.getByRole("log", { name: "Chat with Cindro" });

test("@live a turn streams into the thread and finishes", async ({ page }) => {
  test.setTimeout(120_000);
  // The executive speaks through send_message; its plain text is an aside (Detailed only).
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("LIVE_HI"), say: "Thinking it over", delayMs: 150, call: [{ name: "send_message", args: { text: "Hello from the live thread.", status: "Replying" } }] },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const sid = await execChat(admin);
  await page.goto(`/team/exec#${frag(d)}`);
  await expect(log(page)).toBeVisible({ timeout: 20_000 });
  await admin.callRaw("session.send", { session_id: sid, text: "LIVE_HI, say hello" });
  await expect(log(page)).toContainText("LIVE_HI, say hello", { timeout: 20_000 });
  await expect(log(page)).toContainText("Hello from the live thread.", { timeout: 20_000 });
  await finals(admin, sid, 1);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
});

test("@live a long chat reopens from cache in under 100 ms", async ({ page }) => {
  test.setTimeout(240_000);
  const turns = 100;
  brain = await startMockBrain(
    Array.from({ length: turns }, (_, i) => ({
      when: (r: { lastUserText(): string }) => r.lastUserText().includes(`TURN_${String(i)}:`),
      call: [{ name: "send_message", args: { text: `Answer ${String(i)}.` } }],
    })),
  );
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const sid = await execChat(admin);
  for (let i = 0; i < turns; i++) {
    await admin.callRaw("session.send", { session_id: sid, text: `TURN_${String(i)}: go` });
    await finals(admin, sid, i + 1);
  }
  const h = (await admin.callRaw("session.history", { session_id: sid, limit: 5_000 })) as { events?: unknown[] };
  expect(h.events?.length ?? 0).toBeGreaterThanOrEqual(500);

  await page.goto(`/team/exec#${frag(d)}`);
  // Opens at the newest message, drawing a screenful, not every row.
  await expect(log(page).getByText(`Answer ${String(turns - 1)}.`)).toBeInViewport({ timeout: 20_000 });
  expect(await log(page).getByRole("article").count()).toBeLessThan(100);
  await page.getByRole("link", { name: "Home" }).click();
  await expect(log(page)).toHaveCount(0);
  const took = await page.evaluate(async () => {
    const t0 = performance.now();
    history.back();
    for (;;) {
      const el = document.querySelector('[role="log"][aria-label="Chat with Cindro"]');
      if (el?.textContent.includes("Answer 99.")) return performance.now() - t0;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  expect(took).toBeLessThan(100);
});

test("@live Stop ends a running turn and the thread says Stopped", async ({ page }) => {
  test.setTimeout(120_000);
  brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("SLOW_TURN"), say: "This takes a long time to say", delayMs: 30_000 }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const sid = await execChat(admin);
  await admin.callRaw("session.send", { session_id: sid, text: "SLOW_TURN please" });
  await page.goto(`/team/exec#${frag(d)}`);
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible({ timeout: 20_000 });
  await stop.click();
  await expect(log(page)).toContainText("Stopped", { timeout: 20_000 });
  await expect(stop).toHaveCount(0);
});
