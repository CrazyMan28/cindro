import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S07 live (@live): the mock brain's start_job makes a ghost job card in the chat that becomes
 * the real job in place; Stop on the card cancels that job and the card says so. The worker runs
 * on the mock brain too (`default_brain api`), so it stays running until it is stopped.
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

test("@live start_job → a ghost card → the real job → Stop → The task was stopped.", async ({ page }) => {
  test.setTimeout(180_000);
  brain = await startMockBrain([
    {
      when: (r) => r.lastUserText().includes("JOB_LIVE"),
      call: [{ name: "start_job", args: { title: "Tidy the downloads", instructions: "Sort files in Downloads by type.", status: "Starting a job" } }],
    },
    // The worker's turn streams slowly, so the job is still running when it is stopped.
    { when: (r) => r.lastUserText().includes("Sort files in Downloads"), say: "Sorting the files by type now, one folder at a time.", delayMs: 5_000 },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("settings.set", { patch: { default_brain: "api", default_model: MOCK_MODEL } });
  const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
  const sid = standing.session_id;
  await admin.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag(d)}`);
  await expect(page.getByRole("log", { name: "Chat with Cindro" })).toBeVisible({ timeout: 20_000 });

  // Every state the card shows, from its first frame: the ghost comes before the real job.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { jobStates: string[] }).jobStates = seen;
    const note = () => {
      for (const a of document.querySelectorAll("article[data-state]")) {
        const st = a.getAttribute("data-state") ?? "";
        if (seen.at(-1) !== st) seen.push(st);
      }
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] });
  });
  await admin.callRaw("session.send", { session_id: sid, text: "JOB_LIVE: tidy my downloads" });
  const card = page.getByRole("article", { name: "Tidy the downloads" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  // Real once Core's job.changed arrived: a Stop for that job.
  await expect(card).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  expect((await page.evaluate(() => (window as unknown as { jobStates: string[] }).jobStates))[0]).toBe("starting");
  const stop = card.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(card).toContainText("The task was stopped.", { timeout: 15_000 });
  await expect(stop).toHaveCount(0);
  // Still the one card for that job.
  await expect(page.getByRole("article", { name: "Tidy the downloads" })).toHaveCount(1);
  await brain.drained(30_000);
});
