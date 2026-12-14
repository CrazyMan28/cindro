import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S09 live (@live): the Inbox against a real jarvisd. An alert Core sends shows in Updates at once
 * and opening it acks it in Core; with no phone server Calls leads to setup; a capture sent to a
 * bot lands in its chat; a bot's message to another bot shows as their thread; a notification's
 * link rings its row clear of the ask bar; whole cards open, rows fade out, and touch gets 48 px.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;
let brain: MockBrain | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  await brain?.close();
  admin = undefined;
  d = undefined;
  brain = undefined;
});

const frag = (x: Jarvisd) => new URLSearchParams({ core: x.url, key: x.adminToken }).toString();

async function start(page: import("@playwright/test").Page, path: string, width = 1280) {
  d = await startJarvisd(brain ? { mockBrain: brain } : {});
  admin = await RawCore.open(d.url, d.adminToken);
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  const sid = ((await admin.callRaw("bots.standing", { id: hired.bot.id })) as { session_id: string }).session_id;
  await page.setViewportSize({ width, height: width < 600 ? 844 : 800 });
  await page.goto(`${path}#${frag(d)}`);
  return { core: admin, forge: hired.bot.id, sid };
}

test("@live an alert from Core shows in Updates; opening it acks it", async ({ page }) => {
  test.setTimeout(120_000);
  const { core } = await start(page, "/inbox/updates");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Nothing new" })).toBeVisible({ timeout: 20_000 });
  const { id } = (await core.callRaw("notify.send", { title: "Build broke", body: "CI is red on main", urgency: "high", kind: "alert" })) as { id: number };
  const row = main.getByRole("button", { name: /Build broke/ });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(main.getByText("CI is red on main")).toBeVisible();
  await expect.poll(async () => {
    const list = (await core.callRaw("notify.list", { limit: 20 })) as { notifications: { id: number; state: string }[] };
    return list.notifications.find((n) => n.id === id)?.state;
  }, { timeout: 15_000 }).toBe("acked");
});

test("@live Messages & calls: with no phone server, Calls leads to setting one up; a capture can be added", async ({ page }) => {
  test.setTimeout(120_000);
  await start(page, "/inbox/messages");
  const main = page.getByRole("main");
  // A bot can't message the user from this harness (S09 Outcome), so the list is empty here.
  await expect(main.getByRole("heading", { name: "No messages yet" })).toBeVisible({ timeout: 20_000 });
  const filters = main.getByRole("group", { name: "Filter" });
  await filters.getByRole("button", { name: "Calls" }).click();
  await main.getByRole("button", { name: "Set up phone calls" }).click();
  await expect(page).toHaveURL(/sheet=connected/);
  await page.goBack();
  await filters.getByRole("button", { name: "Captures" }).click();
  const drop = main.getByRole("region", { name: "Captures" });
  await drop.getByLabel("Add a capture").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(drop.getByRole("button", { name: "Send to Forge" })).toBeVisible({ timeout: 15_000 });
});

test("@live a capture sent to Forge lands in Forge's chat", async ({ page }) => {
  test.setTimeout(120_000);
  const { core, sid } = await start(page, "/inbox/messages");
  const main = page.getByRole("main");
  await main.getByRole("group", { name: "Filter" }).getByRole("button", { name: "Captures" }).click();
  const drop = main.getByRole("region", { name: "Captures" });
  await drop.getByLabel("Add a capture").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await drop.getByRole("button", { name: "Send to Forge" }).click();
  await expect.poll(async () => JSON.stringify(await core.callRaw("session.history", { session_id: sid })), { timeout: 20_000 }).toContain("Here's something I saved: note.txt");
  await expect(drop.getByText("Sent", { exact: true })).toBeVisible({ timeout: 15_000 });
});

test("@live a bot's message to another bot shows in Messages & calls as their thread", async ({ page }) => {
  test.setTimeout(120_000);
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("TELL_EXEC"), call: [{ name: "native__inbox_send", args: { to: "exec", body: "CI is green again." } }] },
  ]);
  const { core, forge, sid } = await start(page, "/inbox/messages");
  await core.callRaw("bots.architecture.set", { id: forge, architecture: "classic" });
  await core.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
  await core.callRaw("session.send", { session_id: sid, text: "TELL_EXEC: say CI is green" });
  await expect.poll(async () => JSON.stringify(await core.callRaw("inbox.list", { agent: "exec" })), { timeout: 30_000 }).toContain("CI is green again.");
  // Core tells the user nothing when a bot messages a bot (only once the delivery ends), so
  // Messages reads the team's threads again when it is opened: go to Updates and back.
  const main = page.getByRole("main");
  const segs = main.getByRole("navigation", { name: "Inbox" });
  await segs.getByRole("link", { name: "Updates" }).click();
  await segs.getByRole("link", { name: "Messages & calls" }).click();
  const row = main.locator('[data-row^="thread:"]').filter({ hasText: "CI is green again." });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText("Forge → Cindro");
  await row.getByRole("button", { name: /CI is green again/ }).click();
  await expect(main.getByRole("region", { name: "Forge → Cindro" })).toContainText("CI is green again.");
});

for (const width of [1280, 390]) {
  test(`@live a notification's link lands on its row and rings it, clear of the ask bar (${String(width)})`, async ({ page }) => {
    test.setTimeout(120_000);
    const { core } = await start(page, "/home", width);
    // Enough rows that the one linked to is off screen until the page scrolls to it.
    for (let i = 0; i < 8; i++) await core.callRaw("notify.send", { title: `Note ${String(i)}`, body: "", kind: "reminder", urgency: "normal" });
    const { id } = (await core.callRaw("notify.send", { title: "Build broke", body: "CI is red on main", urgency: "high", kind: "alert" })) as { id: number };
    for (let i = 8; i < 20; i++) await core.callRaw("notify.send", { title: `Note ${String(i)}`, body: "", kind: "reminder", urgency: "normal" });
    if (!d) throw new Error("no jarvisd");
    await page.goto(`/inbox/updates?row=notify:${String(id)}#${frag(d)}`);
    const row = page.locator(`[data-row="notify:${String(id)}"]`);
    await expect(row).toHaveAttribute("data-pulse", "true", { timeout: 20_000 });
    await expect(row).toBeInViewport();
    const ask = page.locator('[data-region="ask"]');
    if (await ask.isVisible()) {
      const [r, a] = await Promise.all([row.boundingBox(), ask.boundingBox()]);
      expect((r?.y ?? 0) + (r?.height ?? 0)).toBeLessThanOrEqual(a?.y ?? 0);
    }
    // Once rung, the row leaves the URL.
    await expect(page).not.toHaveURL(/row=/, { timeout: 5_000 });
  });
}

test("@live a whole notification card opens, a filtered-out row fades, and touch gets 48 px targets", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { core } = await start(page, "/inbox/updates");
  await core.callRaw("notify.send", { title: "Morning brief", body: "3 meetings today", kind: "brief", urgency: "normal" });
  await core.callRaw("notify.send", { title: "Build broke", body: "CI is red on main", urgency: "high", kind: "alert" });
  const main = page.getByRole("main");
  const card = main.locator("[data-row]").filter({ hasText: "Build broke" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  // Click the card's far edge, away from its words: the whole card is the target.
  const box = await card.boundingBox();
  if (!box) throw new Error("no card");
  await page.mouse.click(box.x + box.width - 8, box.y + box.height - 8);
  await expect(main.getByText("CI is red on main")).toBeVisible();
  // A filter hides the alert: it fades (opacity between 0 and 1 for a moment), then is gone.
  await main.getByRole("group", { name: "Filter" }).getByRole("button", { name: "Briefs" }).click();
  const seen = await card.evaluate(async (el) => {
    const out: number[] = [];
    const end = performance.now() + 400;
    while (performance.now() < end && el.isConnected) {
      out.push(Number(getComputedStyle(el).opacity));
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  }).catch(() => [] as number[]);
  expect(seen.some((o) => o > 0 && o < 1)).toBe(true);
  await expect(card).toHaveCount(0);

  // On a touch screen every Inbox control is at least 48 px tall (DESIGN §4.3).
  if (!d) throw new Error("no jarvisd");
  const base = test.info().project.use.baseURL;
  const touch = await browser.newContext({ ...(base ? { baseURL: base } : {}), hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  try {
    const phone = await touch.newPage();
    await phone.goto(`/inbox/updates#${frag(d)}`);
    const filters = phone.getByRole("main").getByRole("group", { name: "Filter" }).getByRole("button");
    await expect(filters.first()).toBeVisible({ timeout: 20_000 });
    for (const b of await filters.all()) expect((await b.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
    for (const l of await phone.getByRole("navigation", { name: "Inbox" }).getByRole("link").all()) expect((await l.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
  } finally {
    await touch.close();
  }
});
