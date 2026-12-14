import { expect, test, type Page } from "@playwright/test";
import { at, msg, startChatCore, thread, type ChatCore, type Row } from "./chatCore";

/**
 * S04 DoD (PLAN §2): the chat thread at the phone and desktop sizes MOTION §6.4 names (412×915,
 * 1280×800), dark and light, normal and reduced motion. A scripted Core with fixed timestamps
 * (tests/e2e/chatCore.ts) gives one Detailed thread holding every kind it draws: your bubble,
 * thinking, tool rows, a diff, a picture, an aside, a stopped turn, a failed one with Try again,
 * and the bot's question with reply chips.
 */
let core: ChatCore | undefined;

test.afterEach(async () => {
  await core?.close();
  core = undefined;
});

const DIFF = "--- a/src/auth/session/refresh.test.ts\n+++ b/src/auth/session/refresh.test.ts\n@@ -12,7 +12,8 @@\n   it(\"refreshes the token\", async () => {\n-    await login(user);\n+    const p = login(user);\n+    await vi.advanceTimersByTimeAsync(500);\n+    await p;\n     expect(token()).toBeDefined();\n";

function rows(): Row[] {
  const out: Row[] = [];
  const add = (ev: Record<string, unknown>, gap = 1) => {
    const seq = out.length;
    out.push({ seq, ts: at(seq * 2 + gap), ev });
  };
  add({ kind: "message", role: "user", text: "Why does the login test fail on CI?" });
  add({ kind: "turn_started" });
  add({ kind: "thinking", text: "The login test times out on CI only. The mock clock isn't advanced before the refresh fires." });
  add({ kind: "tool_call", call_id: "c1", name: "read_file", args: { path: "src/auth/session/refresh.test.ts" } }, 4);
  add({ kind: "tool_result", call_id: "c1", ok: true, output: "describe(\"login\", …)" });
  add({ kind: "tool_call", call_id: "c2", name: "run_tests", args: { filter: "login" } });
  add({ kind: "tool_result", call_id: "c2", ok: false, output: "1 failed" });
  add({ kind: "diff", path: "src/auth/session/refresh.test.ts", diff: DIFF });
  add({ kind: "attachment", file_id: "f1", name: "flaky-runs.png", mime: "image/png", size: 48_128, caption: "50 green runs after the fix" });
  add({ kind: "message", role: "assistant", text: "Side note: the same pattern is in logout.test.ts.", aside: true });
  add({ kind: "message", role: "assistant", text: "Fixed. The test awaited login() before advancing the fake clock, so the refresh timer never fired." });
  add({ kind: "final" });
  add({ kind: "message", role: "user", text: "Now refactor the whole auth module" });
  add({ kind: "turn_started" });
  add({ kind: "final", cancelled: true });
  add({ kind: "message", role: "user", text: "Ok, summarise the PR instead" });
  add({ kind: "turn_started" });
  add({ kind: "error", message: "The brain didn't answer within 60 s." });
  add({ kind: "final" });
  out.push(msg(out.length, "assistant", "Want me to open the PR now, or wait until the logout test is fixed too?", { via: "send_message", suggested_replies: ["Open it now", "Fix logout first", "Not today"] }));
  return out;
}

/**
 * The desktop top bar is masked: its latency differs run to run and moves the status beside it
 * (the shell's own visual spec covers the bar). The phone's strip shows no latency.
 */
const status = (page: Page) => [page.locator('[data-region="top-bar"]')];

/** Connected, with the first ping's latency in (S01's top bar: "Connected · 8 ms" in one pill). */
async function connected(page: Page, wide: boolean) {
  await expect(page.getByRole("status", { name: "Connection" })).toContainText("Connected", { timeout: 15_000 });
  if (wide) await expect(page.locator("[data-latency]")).toHaveText(/^(<1|\d+) ms$/);
}

async function settle(page: Page, wide: boolean) {
  await expect(thread(page, "Forge").getByRole("button", { name: "Open it now" })).toBeVisible({ timeout: 15_000 });
  await connected(page, wide);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    for (const motion of ["normal", "reduced"] as const) {
      test(`chat ${theme} ${size} ${motion}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: motion === "reduced" ? "reduce" : "no-preference" });
        core = await startChatCore({ prefs: { screens: { chat: "detailed" } }, events: { s_forge: rows() } });
        await page.goto(`/team/forge?theme=${theme}#${core.fragment()}`);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await settle(page, size === "expanded");
        await expect(page).toHaveScreenshot(`chat-${theme}-${size}-${motion}.png`, { mask: status(page) });
      });
    }
  }
}

test("chat dark expanded, the executive's Today strip", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  core = await startChatCore({ events: { s_exec: [msg(0, "user", "What's on today?"), msg(1, "assistant", "Two routines and a build.", { via: "send_message" })] } });
  await page.goto(`/team/exec?theme=dark#${core.fragment()}`);
  await expect(page.getByRole("region", { name: "Today" })).toBeVisible({ timeout: 15_000 });
  await expect(thread(page, "Cindro")).toContainText("Two routines and a build.");
  await connected(page, true);
  await page.waitForTimeout(500);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("chat-dark-expanded-exec.png", { mask: status(page) });
});
