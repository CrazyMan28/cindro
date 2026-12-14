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

const composerField = (page: Page) => page.getByRole("combobox", { name: "Message Cindro" });

test("@live a message sent while a turn runs is queued, then delivered after it", async ({ page }) => {
  test.setTimeout(120_000);
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("FIRST_TURN"), say: "one two three four five six", delayMs: 500, call: [{ name: "send_message", args: { text: "First done." } }] },
    { when: (r) => r.lastUserText().includes("SECOND_MSG"), call: [{ name: "send_message", args: { text: "Second answered." } }] },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const sid = await execChat(admin);
  await page.goto(`/team/exec#${frag(d)}`);
  const field = composerField(page);
  await field.fill("FIRST_TURN go");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Queue" })).toBeVisible({ timeout: 20_000 });
  await field.fill("SECOND_MSG and this");
  await field.press("Enter");
  await expect(log(page)).toContainText("Will send after this step", { timeout: 5_000 });
  await expect(log(page)).toContainText("First done.", { timeout: 30_000 });
  await expect(log(page)).toContainText("Second answered.", { timeout: 30_000 });
  await expect(log(page)).not.toContainText("Will send after this step");
  await finals(admin, sid, 2);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  // In order: Core records the second message at once but holds it; the turn that reads it starts
  // only after the first turn's final, and its answer comes after that.
  const evs = await rows(admin, sid);
  const firstFinal = evs.find((e) => e.ev.kind === "final")?.seq ?? Infinity;
  const starts = evs.filter((e) => e.ev.kind === "turn_started").map((e) => e.seq);
  expect(starts).toHaveLength(2);
  expect(starts[1] ?? -1).toBeGreaterThan(firstFinal);
  const answered = evs.find((e) => e.ev.kind === "message" && e.ev.text === "Second answered.")?.seq ?? -1;
  expect(answered).toBeGreaterThan(starts[1] ?? Infinity);
  const text = (await log(page).textContent()) ?? "";
  expect(text.indexOf("First done.")).toBeGreaterThanOrEqual(0);
  expect(text.indexOf("First done.")).toBeLessThan(text.indexOf("Second answered."));
});

/** The session's rows, oldest first. */
async function rows(core: RawCore, sid: string): Promise<{ seq: number; ev: Record<string, unknown> }[]> {
  const h = (await core.callRaw("session.history", { session_id: sid, limit: 2_000 })) as { events?: { seq: number; ev: Record<string, unknown> }[] };
  return h.events ?? [];
}

test("@live a chat that isn't a talker's gets every message sent mid-turn, in order", async ({ page }) => {
  // Core keeps one held turn per busy chat and, outside a standing chat, only the newest; the app
  // sends the next message only once the one before has been echoed, so none is lost.
  test.setTimeout(120_000);
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("ONE_TURN"), say: "Reply to one, slowly.", delayMs: 3_000 },
    { when: (r) => r.lastUserText().includes("TWO_MSG"), say: "Reply to two." },
    { when: (r) => r.lastUserText().includes("THREE_MSG"), say: "Reply to three." },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const created = (await admin.callRaw("session.create", { brain: "api", model: MOCK_MODEL, title: "Plain chat" })) as { session_id: string };
  const sid = created.session_id;
  await page.goto(`/team/exec/s/${sid}#${frag(d)}`);
  const field = composerField(page);
  await expect(field).toBeVisible({ timeout: 20_000 });
  await field.fill("ONE_TURN start");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Queue" })).toBeVisible({ timeout: 20_000 });
  await field.fill("TWO_MSG next");
  await field.press("Enter");
  await field.fill("THREE_MSG last");
  await field.press("Enter");
  await finals(admin, sid, 3, 60_000);
  await expect(log(page)).toContainText("Reply to three.", { timeout: 20_000 });
  const evs = await rows(admin, sid);
  const users = evs.filter((e) => e.ev.kind === "message" && e.ev.role === "user").map((e) => String(e.ev.text));
  expect(users).toEqual(["ONE_TURN start", "TWO_MSG next", "THREE_MSG last"]);
  const finalSeqs = evs.filter((e) => e.ev.kind === "final").map((e) => e.seq);
  const userSeqs = evs.filter((e) => e.ev.kind === "message" && e.ev.role === "user").map((e) => e.seq);
  expect(userSeqs[1] ?? -1).toBeGreaterThan(finalSeqs[0] ?? Infinity);
  expect(userSeqs[2] ?? -1).toBeGreaterThan(finalSeqs[1] ?? Infinity);
  await expect(log(page)).not.toContainText("Will send after this step");
});

test("@live Plan puts the chat in plan mode on Core", async ({ page }) => {
  test.setTimeout(60_000);
  brain = await startMockBrain([]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const sid = await execChat(admin);
  await page.goto(`/team/exec#${frag(d)}`);
  const pill = page.getByRole("group", { name: "Chat mode" });
  await pill.getByRole("button", { name: "Plan" }).click();
  await expect(pill.getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
  expect(await admin.callRaw("plan.status", { session_id: sid })).toMatchObject({ restricted: true, source: "self" });
  await pill.getByRole("button", { name: "Chat" }).click();
  await expect(pill.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
  expect(await admin.callRaw("plan.status", { session_id: sid })).toMatchObject({ restricted: false });
});

/** A 2×2 PNG, so the browser decodes and re-encodes a real image. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");

test("@live an image goes to the brain with the message", async ({ page }) => {
  test.setTimeout(60_000);
  brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("IMG_CHECK"), call: [{ name: "send_message", args: { text: "I see it." } }] }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  await execChat(admin);
  await page.goto(`/team/exec#${frag(d)}`);
  await page.getByLabel("Attach images").setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("dot.png")).toBeVisible({ timeout: 10_000 });
  const field = composerField(page);
  await field.fill("IMG_CHECK what is this");
  await field.press("Enter");
  await expect(log(page)).toContainText("I see it.", { timeout: 30_000 });
  const asked = brain.requests.find((r) => r.lastUserText().includes("IMG_CHECK"));
  const parts = JSON.stringify(asked?.body.messages ?? []);
  expect(parts).toMatch(/image/);
  expect(parts).toMatch(/base64/);
});
