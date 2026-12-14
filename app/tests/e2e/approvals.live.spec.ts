import { expect, test, type Browser, type Page } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL, RECOVERY_PIN } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S06 live (@live): approval and question cards on a real Core, in two app windows at once.
 * The mock brain's order_propose raises a real approval; one window approves it with the
 * recovery PIN (set in the harness, as no phone has keys) and both collapse into receipts.
 * The talker's ask_user raises a question; answering it in one window closes it in the other.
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

const frag = (x: Jarvisd) => new URLSearchParams({ core: x.url, key: x.adminToken }).toString();

async function window(browser: Browser, x: Jarvisd): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.goto(`/team/exec#${frag(x)}`);
  await expect(page.getByRole("log", { name: "Chat with Cindro" })).toBeVisible({ timeout: 20_000 });
  return page;
}

test("@live an approval answered with the recovery PIN resolves on both windows; a question answered on one closes on the other", async ({ browser }) => {
  test.setTimeout(180_000);
  brain = await startMockBrain([
    {
      when: (r) => r.lastUserText().includes("APPROVE_LIVE"),
      call: [{ name: "order_propose", args: { title: "Evening tidy", kind: "prompt", every_min: 1440, instructions: "Tidy the shared notes.", status: "Proposing a routine" } }],
    },
    {
      when: (r) => r.lastUserText().includes("ASK_LIVE"),
      call: [{ name: "ask_user", args: { question: "Which folder should I tidy?", options: ["Downloads", "Desktop"] } }],
    },
    { when: (r) => r.lastUserText().includes("Downloads"), call: [{ name: "send_message", args: { text: "Tidying Downloads." } }] },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
  const sid = standing.session_id;
  await admin.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
  // No phone has approval keys, so the PIN is how this desktop approves.
  await admin.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });

  const a = await window(browser, d);
  const b = await window(browser, d);

  // ---- the approval
  await admin.callRaw("session.send", { session_id: sid, text: "APPROVE_LIVE: tidy my notes every evening" });
  const cardOf = (p: Page) => p.getByRole("article", { name: "Cindro needs your OK" });
  await expect(cardOf(a)).toBeVisible({ timeout: 30_000 });
  await expect(cardOf(b)).toBeVisible({ timeout: 30_000 });
  await expect(cardOf(a)).toContainText("If you approve");

  // Hold to approve (BRIEF §4): a click is not enough.
  const approve = cardOf(a).getByRole("button", { name: "Approve", exact: true });
  await approve.hover();
  await a.mouse.down();
  await a.waitForTimeout(800);
  await a.mouse.up();
  const sheet = a.getByRole("dialog", { name: "Use recovery PIN" });
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  // Nothing is optimistic: both cards are still live while the PIN is asked for.
  await expect(cardOf(b)).toBeVisible();
  const pin = sheet.getByLabel("Recovery PIN");
  await expect(pin).toBeFocused();
  await pin.fill(RECOVERY_PIN);
  await sheet.getByRole("button", { name: "Approve", exact: true }).click();

  await expect(a.getByText(/^Approved once · Evening tidy · /)).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText(/^Answered on another device · Evening tidy/)).toBeVisible({ timeout: 20_000 });
  await expect(cardOf(a)).toHaveCount(0);
  await expect(cardOf(b)).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  await expect(pin).toHaveCount(0);

  // ---- the question
  await admin.callRaw("session.send", { session_id: sid, text: "ASK_LIVE: tidy a folder" });
  const askOf = (p: Page) => p.getByRole("article", { name: "Cindro asks" });
  await expect(askOf(a)).toContainText("Which folder should I tidy?", { timeout: 30_000 });
  await expect(askOf(b)).toContainText("Which folder should I tidy?", { timeout: 30_000 });
  await askOf(b).getByRole("button", { name: "Downloads" }).click();
  await expect(b.getByText("Answered · Downloads")).toBeVisible({ timeout: 20_000 });
  // A talker's question closes the same way when you type in the chat: window a can't tell
  // which, so it says Answered, never claims "elsewhere".
  await expect(a.getByText("Answered", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(askOf(a)).toHaveCount(0);
  await brain.drained(30_000);
});
