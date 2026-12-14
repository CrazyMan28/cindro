import { expect, test } from "@playwright/test";
import { at, atTop, msg, startChatCore, thread, topIn, type ChatCore, type Row } from "./chatCore";

/**
 * S04 in a real browser (layout, scrolling), against a scripted Core behind a WebSocket: the
 * thread opens at the newest row, keeps the row you read when a page is prepended, across a
 * Simple/Detailed switch and while live rows land, jumps to what's new on "Caught up", follows
 * a block opened at the bottom, and keeps the phone's last chips clear of the floating ask bar.
 */
let core: ChatCore | undefined;

test.afterEach(async () => {
  await core?.close();
  core = undefined;
});

const lines = (n: number, from = 0): Row[] =>
  Array.from({ length: n }, (_, i) => msg(from + i, (from + i) % 2 ? "assistant" : "user", `line ${String(from + i)}`));

/** Settles, then how far the article with `text` moved from `y` (px). */
async function drift(page: import("@playwright/test").Page, text: string, y: number): Promise<number> {
  await page.waitForTimeout(400);
  return Math.abs((await topIn(page, "Forge", text)) - y);
}

test("opens a 2,000-message chat at the newest row and draws only a screenful", async ({ page }) => {
  core = await startChatCore({ unpaged: true, events: { s_forge: lines(2_000) } });
  await page.goto(`/team/forge#${core.fragment()}`);
  const log = thread(page, "Forge");
  await expect(log.getByText("line 1999", { exact: true })).toBeInViewport({ timeout: 15_000 });
  expect(await log.locator("article").count()).toBeLessThan(100);
});

test("Load earlier keeps the row you were reading where it was", async ({ page }) => {
  core = await startChatCore({ events: { s_forge: lines(130) } });
  await page.goto(`/team/forge#${core.fragment()}`);
  const log = thread(page, "Forge");
  await expect(log.getByText("line 129", { exact: true })).toBeInViewport({ timeout: 15_000 });
  await log.evaluate((el) => { el.scrollTop = 0; });
  const more = log.getByRole("button", { name: "Load earlier" });
  await expect(more).toBeInViewport();
  const first = await atTop(page, "Forge");
  const y = await topIn(page, "Forge", first);
  await more.click();
  await expect.poll(() => core?.core.seen("session.history").some((p) => p.before_seq === 70)).toBe(true);
  await expect.poll(() => drift(page, first, y)).toBeLessThanOrEqual(2);
});

test("a Simple/Detailed switch keeps the row you were reading where it was", async ({ page }) => {
  const rows: Row[] = [];
  for (let i = 0; i < 30; i++) {
    const s = rows.length;
    rows.push(msg(s, "user", `ask ${String(i)}`));
    rows.push({ seq: s + 1, ts: at(s + 1), ev: { kind: "tool_call", call_id: `c${String(i)}`, name: "read_file", args: { path: `f${String(i)}.txt` } } });
    rows.push({ seq: s + 2, ts: at(s + 2), ev: { kind: "tool_result", call_id: `c${String(i)}`, ok: true, output: "ok" } });
    rows.push(msg(s + 3, "assistant", `answer ${String(i)}`));
  }
  core = await startChatCore({ events: { s_forge: rows.slice(-60) } });
  await page.goto(`/team/forge#${core.fragment()}`);
  const log = thread(page, "Forge");
  await expect(log.getByText("answer 29", { exact: true })).toBeInViewport({ timeout: 15_000 });
  await log.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
  await page.waitForTimeout(300);
  const first = await atTop(page, "Forge");
  const y = await topIn(page, "Forge", first);
  await page.getByRole("switch", { name: "Detailed" }).click();
  await expect(log).toContainText("read_file");
  await expect.poll(() => drift(page, first, y)).toBeLessThanOrEqual(2);
});

test("a live row while you read further up moves nothing", async ({ page }) => {
  core = await startChatCore({ events: { s_forge: lines(100) } });
  await page.goto(`/team/forge#${core.fragment()}`);
  const log = thread(page, "Forge");
  await expect(log.getByText("line 99", { exact: true })).toBeInViewport({ timeout: 15_000 });
  // Part way into a row, as you are when reading.
  await log.evaluate((el) => { el.scrollTop = el.scrollHeight / 2 + 17; });
  await page.waitForTimeout(300);
  const first = await atTop(page, "Forge");
  const y = await topIn(page, "Forge", first);
  for (const ev of [{ kind: "turn_started" }, { kind: "thinking", text: "hm" }, { kind: "tool_call", call_id: "x", name: "ls", args: {} }, { kind: "message", role: "assistant", text: "news" }]) {
    core.push("s_forge", ev);
  }
  await expect.poll(() => drift(page, first, y)).toBeLessThanOrEqual(1);
});

test("tapping Caught up brings the first new message into view", async ({ page }) => {
  core = await startChatCore({ events: { s_forge: lines(60) } });
  await page.goto(`/team/forge#${core.fragment()}`);
  const log = thread(page, "Forge");
  await expect(log.getByText("line 59", { exact: true })).toBeInViewport({ timeout: 15_000 });
  await log.evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(300);
  core.core.drop();
  core.push("s_forge", { kind: "message", role: "assistant", text: "While you were away: CI is green." }, { silent: true });
  core.push("s_forge", { kind: "message", role: "assistant", text: "And the PR got one approval." }, { silent: true });
  const pill = page.getByRole("button", { name: "Caught up · 2 new" });
  await expect(pill).toBeVisible({ timeout: 20_000 });
  await expect(log.getByText("While you were away: CI is green.")).not.toBeInViewport();
  await pill.click();
  await expect(log.getByText("While you were away: CI is green.")).toBeInViewport();
  await expect(pill).toHaveCount(0);
});

test("opening the thinking at the bottom follows it, so its text is in view", async ({ page }) => {
  const think = "Reading the logs. ".repeat(40);
  core = await startChatCore({
    events: {
      s_forge: [
        ...lines(20),
        { seq: 20, ts: at(20), ev: { kind: "turn_started" } },
        { seq: 21, ts: at(21), ev: { kind: "thinking", text: think } },
        { seq: 22, ts: at(24), ev: { kind: "final" } },
      ],
    },
  });
  await page.goto(`/team/forge#${core.fragment()}`);
  const log = thread(page, "Forge");
  const block = log.getByRole("button", { name: /Thought for 3s/ });
  await expect(block).toBeInViewport({ timeout: 15_000 });
  await block.click();
  await expect.poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(2);
});

// S05: in a bot's chat the composer takes the floating ask bar's place, so the chips clear its well.
test("on the phone, the last reply chips stay clear of the composer (in the floating ask bar's place)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  core = await startChatCore({
    events: { s_forge: [...lines(30), msg(30, "assistant", "Open the PR now?", { via: "send_message", suggested_replies: ["Open it now", "Fix logout first", "Not today"] })] },
  });
  await page.goto(`/team/forge#${core.fragment()}`);
  const chip = page.getByRole("button", { name: "Open it now" });
  await expect(chip).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(400);
  const well = page.locator('[data-part="well"]');
  const chipBox = await chip.boundingBox();
  const wellBox = await well.boundingBox();
  expect(chipBox && wellBox && chipBox.y + chipBox.height <= wellBox.y).toBe(true);
});

test("on a 390 px phone with a turn running, the header keeps the bot's name whole and nothing spills", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  core = await startChatCore({ session: { state: "running" }, events: { s_forge: [...lines(4), { seq: 4, ts: at(4), ev: { kind: "turn_started" } }] } });
  await page.goto(`/team/forge#${core.fragment()}`);
  const stop = page.getByRole("button", { name: "Stop this reply" });
  await expect(stop).toBeVisible({ timeout: 15_000 });
  const name = page.getByRole("heading", { name: "Forge" });
  await expect(name).toBeVisible();
  const fits = await name.evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth);
  expect(fits).toBe(true);
  const header = page.locator("header").filter({ has: name });
  expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const box = await stop.boundingBox();
  expect(box && box.x + box.width <= 390).toBe(true);
});
