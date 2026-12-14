import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RawCore } from "./rawCore";

/**
 * S09 live (@live): the Inbox against a real jarvisd. An alert Core sends shows in Updates at once
 * and opening it acks it in Core; with no phone server Calls leads to setup; a capture is offered
 * to the bots Core has.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  admin = undefined;
  d = undefined;
});

const frag = (x: Jarvisd) => new URLSearchParams({ core: x.url, key: x.adminToken }).toString();

async function start(page: import("@playwright/test").Page, path: string) {
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  const sid = ((await admin.callRaw("bots.standing", { id: hired.bot.id })) as { session_id: string }).session_id;
  await page.setViewportSize({ width: 1280, height: 800 });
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
