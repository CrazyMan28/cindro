import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startJarvisd } from "../contract/harness/jarvisd";
import { RECOVERY_PIN } from "../contract/harness/session";
import { CASSETTE_DIR } from "../fake-daemon/cassette";
import { startRecorder } from "../fake-daemon/recorder";
import { RawCore } from "./rawCore";
import { walkSettings } from "./settingsWalk";

/**
 * Records `app-settings.json` and `app-settings-compact.json` (S12): the app's own reads for the Cindro sheet against a fresh
 * jarvisd with a recovery PIN set, through F07's recorder, while it walks You → Connected → Safety and presses the
 * computer switch, which Core holds for your phone. Run with
 * `JARVISD=… bun run cassettes:record-app`; never in CI.
 */
// Compact lays the frame out differently (and reads differently), so it has its own recording.
for (const [name, width, height] of [["app-settings", 1280, 800], ["app-settings-compact", 412, 915]] as const) {
  test(`@record the Cindro sheet at ${String(width)}: tiles, panels and the held computer switch`, async ({ page }) => {
    test.setTimeout(120_000);
    const d = await startJarvisd({});
    const rec = await startRecorder({ upstream: d.url, token: d.adminToken });
    // A recovery PIN first (over its own admin link, not recorded), so Core holds the change for
    // an independent OK instead of asking for a second way to confirm it.
    const admin = await RawCore.open(d.url, d.adminToken);
    let failed = true;
    try {
      await admin.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });
      const frag = new URLSearchParams({ core: rec.url, key: "cassette-client-placeholder-key" }).toString();
      await page.setViewportSize({ width, height });
      await page.goto(`/home?sheet=you#${frag}`);
      await walkSettings(page, 20_000);
      // Let the page's reads settle, then close it so the recording ends cleanly.
      await page.waitForTimeout(1_500);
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
    }
    expect(failed).toBe(false);
  });
}
