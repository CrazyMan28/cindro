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
 * Records `app-job-running.json` and `app-job-running-compact.json` (S07): the app's own connect
 * for the executive's chat at the desktop and phone sizes (each makes its own calls) while a job
 * it started is running, through F07's recorder, against a fresh jarvisd with the mock brain.
 * The job is started first over a separate admin connection (not recorded); its worker's turn is
 * slow, so the job is still running while the app reads it. Run with
 * `JARVISD=… bun run cassettes:record-app`; never in CI.
 */
for (const [name, width, height] of [["app-job-running", 1280, 800], ["app-job-running-compact", 412, 915]] as const) {
  test(`@record the executive's chat with a running job (${name})`, async ({ page }) => {
    test.setTimeout(120_000);
    const brain = await startMockBrain([
      {
        when: (r) => r.lastUserText().includes("JOB_CASSETTE"),
        call: [{ name: "start_job", args: { title: "Tidy the downloads", instructions: "Sort files in Downloads by type.", status: "Starting a job" } }],
      },
      { when: (r) => r.lastUserText().includes("Sort files in Downloads"), say: "Sorting the files by type now, one folder at a time.", delayMs: 60_000 },
    ]);
    const d = await startJarvisd({ mockBrain: brain });
    const rec = await startRecorder({ upstream: d.url, token: d.adminToken });
    const admin = await RawCore.open(d.url, d.adminToken);
    let failed = true;
    try {
      await admin.callRaw("settings.set", { patch: { default_brain: "api", default_model: MOCK_MODEL } });
      const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
      await admin.callRaw("session.switch_brain", { session_id: standing.session_id, brain: "api", model: MOCK_MODEL });
      await admin.callRaw("session.send", { session_id: standing.session_id, text: "JOB_CASSETTE: tidy my downloads" });
      for (let i = 0; ; i++) {
        const h = (await admin.callRaw("session.history", { session_id: standing.session_id })) as { events?: { ev?: { kind?: string } }[] };
        if ((h.events ?? []).some((e) => e.ev?.kind === "final")) break;
        if (i > 150) throw new Error("the turn never reached final");
        await new Promise((r) => setTimeout(r, 200));
      }

      const frag = new URLSearchParams({ core: rec.url, key: "cassette-client-placeholder-key" }).toString();
      await page.setViewportSize({ width, height });
      await page.goto(`/team/exec#${frag}`);
      const card = page.getByRole("article", { name: "Tidy the downloads" });
      await expect(card).toHaveAttribute("aria-busy", "false", { timeout: 20_000 });
      await expect(card.getByRole("button", { name: "Stop" })).toBeVisible();
      // Let the page's first reads (and the card's job lookup) settle, then close it so the recording ends cleanly.
      await page.waitForTimeout(4_000);
      await page.close();
      await new Promise((r) => setTimeout(r, 300));
      const cassette = rec.cassette(name);
      mkdirSync(CASSETTE_DIR, { recursive: true });
      writeFileSync(resolve(CASSETTE_DIR, `${name}.json`), `${JSON.stringify(cassette, null, 1)}\n`);
      failed = false;
    } finally {
      admin.close();
      await rec.close();
      await d.stop({ failed });
      await brain.close();
    }
  });
}
