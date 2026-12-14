import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RawCore } from "./rawCore";

/**
 * S09 live (@live): the Inbox against a real jarvisd. An alert Core sends shows in Updates at once
 * and opening it acks it in Core; a bot's message shows in Messages, and a reply reaches its thread.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;
let engine: RawCore | undefined;

test.afterEach(async () => {
  engine?.close();
  admin?.close();
  await d?.stop();
  admin = undefined;
  engine = undefined;
  d = undefined;
});

const frag = (x: Jarvisd) => new URLSearchParams({ core: x.url, key: x.adminToken }).toString();

async function start(page: import("@playwright/test").Page, path: string) {
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  engine = await RawCore.open(d.url, d.engineToken);
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  const sid = ((await admin.callRaw("bots.standing", { id: hired.bot.id })) as { session_id: string }).session_id;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${path}#${frag(d)}`);
  return { core: admin, engine, forge: hired.bot.id, sid };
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

test("@live a bot's message shows in Messages; a reply reaches its thread", async ({ page }) => {
  test.setTimeout(120_000);
  const { core, engine: eng, sid } = await start(page, "/inbox/messages");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "No messages yet" })).toBeVisible({ timeout: 20_000 });
  const sent = (await eng.callRaw("inbox.send", { to: "user", body: "CI is green again.", session_id: sid })) as { thread: string };
  await main.getByRole("button", { name: /CI is green again\./ }).click({ timeout: 15_000 });
  const thread = main.getByRole("region", { name: "Thread with Forge" });
  await thread.getByRole("textbox", { name: "Reply to Forge" }).fill("Thanks!");
  await thread.getByRole("button", { name: "Send" }).click();
  await expect.poll(async () => {
    const t = (await core.callRaw("inbox.thread", { thread: sent.thread })) as { messages: { body: string }[] };
    return t.messages.map((m) => m.body);
  }, { timeout: 15_000 }).toContain("Thanks!");
});
