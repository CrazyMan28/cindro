import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startJarvisd } from "../contract/harness/jarvisd";
import { CASSETTE_DIR } from "../fake-daemon/cassette";
import { startRecorder } from "../fake-daemon/recorder";
import { RawCore } from "./rawCore";

/**
 * Records `app-you.json` and `app-you-compact.json` (P01): the app's own connect while Settings › You loads, through F07's
 * recorder, against a fresh jarvisd. A voice of your own (chosen), your name and one quiet time
 * are set first over a separate admin connection, which is not recorded. Run with
 * `JARVISD=… bun run cassettes:record-app`; never in CI.
 */

/** A tiny valid WAV: 16-bit mono 8 kHz, 800 samples of silence. */
function wavB64(): string {
  const samples = 800;
  const b = Buffer.alloc(44 + samples * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(samples * 2, 40);
  return b.toString("base64");
}

// The phone layout reads a little differently from the desktop one, so each size has its cassette.
for (const [name, width, height] of [["app-you", 1280, 800], ["app-you-compact", 412, 915]] as const) {
  test(`@record Settings › You loading its sections (${name})`, async ({ page }) => {
    test.setTimeout(120_000);
    const d = await startJarvisd({});
    const rec = await startRecorder({ upstream: d.url, token: d.adminToken });
    const admin = await RawCore.open(d.url, d.adminToken);
    let failed = true;
    try {
      await admin.callRaw("settings.set", { patch: { user_name: "Sam" } });
      await admin.callRaw("voice.create_clone", { name: "Morning me", audio_b64: wavB64(), format: "wav", source: "upload", clean: false });
      await admin.callRaw("voice.set_default", { voice: "clone:morning_me" });
      await admin.callRaw("mode.rules.set", { rule: { id: "t_cassette", mode: "sleep", kind: "schedule", days: [1, 2, 3, 4, 5], start: "22:00", end: "07:00" } });

      const frag = new URLSearchParams({ core: rec.url, key: "cassette-client-placeholder-key" }).toString();
      await page.setViewportSize({ width, height });
      await page.goto(`/home?sheet=you#${frag}`);
      const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "You" });
      await expect(panel.getByRole("region", { name: "Voice" }).getByRole("radio", { name: /Morning me/ })).toBeChecked({ timeout: 20_000 });
      await expect(panel.getByRole("region", { name: "Quiet hours" }).getByRole("list", { name: "Times" })).toContainText("Mon–Fri", { timeout: 20_000 });
      await expect(panel.getByRole("textbox", { name: "Your name" })).toHaveValue("Sam", { timeout: 20_000 });
      // Let the page's first reads settle, then close it so the recording ends cleanly.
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
  });
}
