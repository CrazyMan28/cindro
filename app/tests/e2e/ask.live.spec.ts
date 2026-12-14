import { expect, test } from "@playwright/test";
import type { CoreLink } from "../../src/protocol/link/CoreLink";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { apiChat } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S10 live (@live): Ask against a real jarvisd. A chat line and a memory seeded over RPC are both
 * found; Enter on the chat opens it. Core's 21 built-in pages never show as pages.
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

test("@live Ask finds a seeded chat and memory; Enter opens the chat", async ({ page }) => {
  test.setTimeout(150_000);
  brain = await startMockBrain([{ say: "Sure, the zebra plan is noted." }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const sid = await apiChat(admin as unknown as CoreLink);
  await admin.callRaw("session.send", { session_id: sid, text: "Remember the zebra plan for Friday" });
  await admin.callRaw("memory.add", { text: "The zebra plan is due Friday" });

  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home#${frag}`);
  await expect(page.getByRole("main")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Control+K");
  const dialog = page.getByRole("dialog", { name: "Ask" });
  const input = dialog.getByRole("combobox", { name: "Ask" });
  await input.fill("zebra");
  const list = dialog.getByRole("listbox", { name: "Results" });
  const chat = list.getByRole("group", { name: "Chats" }).getByRole("option", { name: /Remember the zebra plan/ });
  await expect(chat).toBeVisible({ timeout: 15_000 });
  await expect(list.getByRole("group", { name: "Memories" }).getByRole("option", { name: /The zebra plan is due Friday/ })).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toContainText(/Searched chats, memories, bots, skills, tasks, notes, commands and places/, { timeout: 15_000 });
  await chat.hover();
  await expect(chat).toHaveAttribute("aria-selected", "true");
  await input.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/team/exec/s/${sid}`), { timeout: 10_000 });
  await expect(dialog).toBeHidden();

  // A fresh jarvisd's manifest holds the old desktop page set; only custom pages are listed.
  await page.keyboard.press("Control+K");
  await dialog.getByRole("combobox", { name: "Ask" }).fill("home");
  const pages = dialog.getByRole("listbox", { name: "Results" }).getByRole("group", { name: "Pages" });
  await expect(pages.getByRole("option")).toHaveCount(1);
  await expect(pages.getByRole("option")).toHaveText("Home");
  await dialog.getByRole("combobox", { name: "Ask" }).fill("mcp");
  await expect(dialog.getByRole("group", { name: "Pages" })).toHaveCount(0);
});
