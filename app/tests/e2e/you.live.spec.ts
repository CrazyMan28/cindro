import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P01 live: Settings › You against a real Core. Detail changed on one client shows on another
 * (ui.prefs.set → ui.prefs.changed). A voice made from a file joins the library and can be
 * renamed; with no voice service set up, Listen shows the honest Set up voice card.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

/** A tiny valid WAV: 16-bit mono 8 kHz, 800 samples of silence. */
function wav(): Buffer {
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
  return b;
}

test("@live You: Detail changed on one client shows on another", async ({ browser }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  const a = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const b = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await a.goto(`/home?sheet=you#${frag}`);
  await b.goto(`/home?sheet=you#${frag}`);
  const lookA = a.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Look" });
  const lookB = b.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Look" });
  await expect(lookB.getByRole("radio", { name: "Simple" })).toBeChecked({ timeout: 20_000 });
  await lookA.getByRole("radio", { name: "Detailed" }).click();
  await expect(lookB.getByRole("radio", { name: "Detailed" })).toBeChecked({ timeout: 15_000 });
  await lookA.getByRole("radio", { name: "Light" }).click();
  await expect(b.locator("html")).toHaveAttribute("data-theme", "light", { timeout: 15_000 });
  await a.close();
  await b.close();
});

test("@live You: a voice from a file joins the library and can be renamed", async ({ page }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=you#${frag}`);
  const voice = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Voice" });
  await expect(voice.getByRole("radiogroup", { name: "Cindro speaks with" })).toBeVisible({ timeout: 20_000 });

  await voice.getByLabel("Add a voice from a file").setInputFiles({ name: "me.wav", mimeType: "audio/wav", buffer: wav() });
  await voice.getByRole("textbox", { name: "Name the voice" }).fill("Test voice");
  await voice.getByRole("button", { name: "Add voice" }).click();
  await expect(voice.getByRole("radio", { name: /Test voice/ })).toBeVisible({ timeout: 15_000 });

  await voice.getByRole("button", { name: "Rename Test voice" }).click();
  const name = voice.getByRole("textbox", { name: "New name for Test voice" });
  await name.fill("Renamed voice");
  await name.press("Enter");
  await expect(voice.getByRole("radio", { name: /Renamed voice/ })).toBeVisible({ timeout: 15_000 });

  await voice.getByRole("button", { name: "Listen to Renamed voice" }).click();
  await expect(voice.getByRole("button", { name: "Set up voice" })).toBeVisible({ timeout: 20_000 });
});
