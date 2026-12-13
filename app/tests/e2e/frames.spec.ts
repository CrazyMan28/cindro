import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// F12 DoD: a 1920 px frame decodes within 8 ms (median) in the browser, the way decodeFrame
// does it: ImageDecoder where the webview has it (Chromium, so WebView2 and Android), else
// createImageBitmap(new Blob([jpeg], {type: "image/jpeg"})); then close.
test.describe("binary frames", () => {
  test("decodeFrame's path decodes a 1920×1080 JPEG within 8 ms", async ({ page }) => {
    const src = readFileSync(join(import.meta.dirname, "../../src/protocol/frames/binaryFrame.ts"), "utf8");
    expect(src).toContain("new Decoder({ data:");
    expect(src).toContain('createImageBitmap');
    expect(src).toContain('type: "image/jpeg"');
    await page.goto("/");
    const { median, width, bytes } = await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 1920;
      c.height = 1080;
      const g = c.getContext("2d");
      if (!g) throw new Error("no 2d context");
      // A desktop-like picture: bands, text-sized blocks and some noise, so the JPEG is realistic.
      for (let y = 0; y < 1080; y += 24) {
        g.fillStyle = `hsl(${String((y * 7) % 360)} 30% ${String(20 + ((y / 24) % 5) * 12)}%)`;
        g.fillRect(0, y, 1920, 24);
        for (let x = 0; x < 1920; x += 48) {
          if ((x * y) % 5 === 0) { g.fillStyle = "#eee"; g.fillRect(x + 4, y + 6, 30, 10); }
        }
      }
      const blob = await new Promise<Blob>((r, j) => { c.toBlob((b) => { if (b) r(b); else j(new Error("no blob")); }, "image/jpeg", 0.85); });
      const jpeg = new Uint8Array(await blob.arrayBuffer());
      const times: number[] = [];
      let w = 0;
      for (let i = 0; i < 25; i++) {
        const t0 = performance.now();
        if ("ImageDecoder" in window) {
          const d = new ImageDecoder({ data: jpeg.slice(), type: "image/jpeg" });
          const { image } = await d.decode();
          d.close();
          times.push(performance.now() - t0);
          w = image.displayWidth;
          image.close();
        } else {
          const bmp = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
          times.push(performance.now() - t0);
          w = bmp.width;
          bmp.close();
        }
      }
      const warm = times.slice(5).sort((a, b) => a - b);
      return { median: warm[Math.floor(warm.length / 2)] ?? Infinity, width: w, bytes: jpeg.length };
    });
    expect(width).toBe(1920);
    expect(bytes).toBeLessThan(2 * 1024 * 1024);
    expect(median).toBeLessThan(8);
  });
});
