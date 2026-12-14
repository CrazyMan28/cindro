import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S11 live (@live): a first run against a real jarvisd. Stage mode sends Home to /setup; the
 * OpenAI key goes in through the vault card (Core then says only that a key is set, and the value
 * is nowhere in the page, its storage, its console or any WebSocket frame but the one secure
 * `settings.set`). A key alone isn't a brain yet: the card says Cindro still has to check a model,
 * and Check again picks up the model once Core has one. Wake starts the executive, whose identity
 * card is applied from the chat; I'm done shows You're set, and the nav comes back.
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

const SECRET = "sk-live-e2e-NEVER-SHOWN-4242";

test("@live first run: vault card, wake, a setup card from the chat, finish, nav appears", async ({ page }) => {
  test.setTimeout(180_000);
  brain = await startMockBrain([
    { say: "Hello! I'm awake. Here are our names.", call: [{ name: "team__setup_card", args: { card: { kind: "identity", name: "Nova", user_name: "Sam" } } }] },
    { say: "Your name card is ready." },
    { say: "Okay." },
  ]);
  d = await startJarvisd({ mockBrain: brain, firstRun: true });
  admin = await RawCore.open(d.url, d.adminToken);

  const logs: string[] = [];
  page.on("console", (m) => logs.push(m.text()));
  const sent: string[] = [];
  const received: string[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => { sent.push(String(f.payload)); });
    ws.on("framereceived", (f) => { received.push(String(f.payload)); });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home#${frag}`);
  await expect(page.getByRole("heading", { name: "Wake your Cindro" })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/setup/);
  await expect(page.getByRole("navigation")).toHaveCount(0);

  await page.getByRole("radio", { name: /^API key/ }).click();
  await page.getByRole("radio", { name: "OpenAI" }).click();
  const vault = page.getByRole("region", { name: "Add your OpenAI API key" });
  await vault.getByLabel("OpenAI API key").fill(SECRET);
  await vault.getByRole("button", { name: "Save" }).click();
  // A fresh Core has the key but no verified model yet: the card says so, and what comes next.
  await expect(page.getByText("Key saved. Cindro still has to check a model for it.")).toBeVisible({ timeout: 15_000 });
  const set = (await admin.callRaw("settings.get", {})) as { api_keys_set?: Record<string, boolean> };
  expect(set.api_keys_set?.openai).toBe(true);
  expect(await page.content()).not.toContain(SECRET);
  const stored = await page.evaluate(() => JSON.stringify({ local: Object.entries(localStorage), session: Object.entries(sessionStorage) }));
  expect(stored).not.toContain(SECRET);
  expect(logs.join("\n")).not.toContain(SECRET);
  // The key went out once, in the secure settings.set, and never came back.
  const withKey = sent.filter((f) => f.includes(SECRET));
  expect(withKey).toHaveLength(1);
  expect(JSON.parse(withKey[0] ?? "{}")).toMatchObject({ method: "settings.set" });
  expect(received.some((f) => f.includes(SECRET))).toBe(false);

  await expect(page.getByRole("button", { name: "Wake Cindro" })).toBeDisabled();
  await admin.callRaw("profile.set", { profile: { role_key: "worker.default", provider: "api:openai", model: MOCK_MODEL } });
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("button", { name: "Wake Cindro" })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole("button", { name: "Wake Cindro" }).click();

  const card = page.getByRole("region", { name: "Who we are" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { name: "Use this" }).click();
  await expect(page.getByRole("status", { name: /^Done · Who we are/ })).toBeVisible({ timeout: 15_000 });
  const transcript = await admin.callRaw("session.history", { session_id: ((await admin.callRaw("onboarding.get", {})) as { session_id: string }).session_id, limit: 100 });
  expect(JSON.stringify(transcript)).not.toContain(SECRET);

  await page.getByRole("button", { name: "I'm done" }).click();
  await expect(page.getByRole("heading", { name: "You're set" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Show me around" }).click();
  await expect(page).toHaveURL(/\/home/);
  await expect(page.getByRole("navigation").first()).toBeVisible({ timeout: 10_000 });
  expect(await page.content()).not.toContain(SECRET);
  expect(sent.filter((f) => f.includes(SECRET))).toHaveLength(1);
  expect(received.some((f) => f.includes(SECRET))).toBe(false);
});
