import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startJarvisd } from "../contract/harness/jarvisd";
import { startMockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { CASSETTE_DIR } from "../fake-daemon/cassette";
import { startRecorder } from "../fake-daemon/recorder";
import { RawCore } from "./rawCore";

/**
 * Records `app-chat-turn.json` (S04, F07 Outcome): the app's own connect for the executive's
 * chat, through F07's recorder, against a fresh jarvisd with the mock brain. One turn is run
 * first (over a separate admin connection, which is not recorded), so the chat's first history
 * page holds it. Run with `JARVISD=… bun run cassettes:record-app`; never in CI.
 */
test("@record the executive's chat with one turn", async ({ page }) => {
  test.setTimeout(120_000);
  // The executive speaks through send_message (its plain text is an aside, hidden in Simple).
  const brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("CASSETTE_HELLO"), call: [{ name: "send_message", args: { text: "Hello from the recorded turn.", status: "Replying" } }] },
  ]);
  const d = await startJarvisd({ mockBrain: brain });
  const rec = await startRecorder({ upstream: d.url, token: d.adminToken });
  const admin = await RawCore.open(d.url, d.adminToken);
  let failed = true;
  try {
    const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
    await admin.callRaw("session.switch_brain", { session_id: standing.session_id, brain: "api", model: MOCK_MODEL });
    await admin.callRaw("session.send", { session_id: standing.session_id, text: "CASSETTE_HELLO, say hi" });
    await brain.drained(30_000);
    for (let i = 0; ; i++) {
      const h = (await admin.callRaw("session.history", { session_id: standing.session_id })) as { events?: { ev?: { kind?: string } }[] };
      if ((h.events ?? []).some((e) => e.ev?.kind === "final")) break;
      if (i > 150) throw new Error("the turn never reached final");
      await new Promise((r) => setTimeout(r, 200));
    }

    const frag = new URLSearchParams({ core: rec.url, key: "cassette-client-placeholder-key" }).toString();
    await page.goto(`/team/exec#${frag}`);
    const log = page.getByRole("log", { name: "Chat with Cindro" });
    await expect(log).toContainText("Hello from the recorded turn.", { timeout: 20_000 });
    // Let the page's first reads settle, then close it so the recording ends cleanly.
    await page.waitForTimeout(1_500);
    await page.close();
    await new Promise((r) => setTimeout(r, 300));
    const cassette = rec.cassette("app-chat-turn");
    mkdirSync(CASSETTE_DIR, { recursive: true });
    writeFileSync(resolve(CASSETTE_DIR, "app-chat-turn.json"), `${JSON.stringify(cassette, null, 1)}\n`);
    failed = false;
  } finally {
    admin.close();
    await rec.close();
    await d.stop({ failed });
    await brain.close();
  }
});
