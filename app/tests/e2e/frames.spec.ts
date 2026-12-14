import { expect, test } from "@playwright/test";
import type { FramesProbe } from "../../src/gallery/framesProbe";

// F12 DoD: a 1920 px frame decodes within 8 ms (median). This runs the real decodeFrame from the
// built bundle: the test bundle (VITE_GALLERY=1) puts it on `window.cindroFrames` at
// `/?frames-probe`. Chromium has ImageDecoder (as WebView2 and Android WebView do), so the bar
// holds for that path, and the check proves that path is the one taken. The createImageBitmap
// fallback (WebKitGTK, the Linux webview) is measured and reported, not held to 8 ms: it is a
// known gap (PLAN F12 Outcome, ARCHITECTURE 6.5).
test.describe("binary frames", () => {
  test("decodeFrame decodes a 1920×1080 JPEG within 8 ms through ImageDecoder", async ({ page }) => {
    await page.goto("/?frames-probe");
    await page.waitForFunction(() => "cindroFrames" in window);
    const r = await page.evaluate(async () => {
      const probe = (window as unknown as { cindroFrames: FramesProbe }).cindroFrames;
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
      const blob = await new Promise<Blob>((res, rej) => { c.toBlob((b) => { if (b) res(b); else rej(new Error("no blob")); }, "image/jpeg", 0.85); });
      const jpeg = new Uint8Array(await blob.arrayBuffer());
      // The frame as Core sends it, split as the link splits it.
      const split = probe.splitFrame(probe.encodeFrame({ t: "desktop.frame", watch_id: "w1", desk_id: "exec:1" }, jpeg));
      if (!split.ok) throw new Error(`the frame did not split: ${split.error}`);
      const frame = split.frame;
      const median = async (decoder: "native" | "fallback") => {
        const times: number[] = [];
        let width = 0;
        let kind = "";
        for (let i = 0; i < 25; i++) {
          const t0 = performance.now();
          const img = decoder === "native" ? await probe.decodeFrame(frame) : await probe.decodeFrame(frame, undefined, null);
          times.push(performance.now() - t0);
          width = "displayWidth" in img ? img.displayWidth : img.width;
          kind = img.constructor.name;
          img.close();
        }
        const warm = times.slice(5).sort((a, b) => a - b);
        return { median: warm[Math.floor(warm.length / 2)] ?? Infinity, width, kind };
      };
      return { native: await median("native"), fallback: await median("fallback"), bytes: jpeg.length, hasImageDecoder: "ImageDecoder" in window };
    });
    test.info().annotations.push({ type: "createImageBitmap median (ms, not held to 8)", description: r.fallback.median.toFixed(2) });
    test.info().annotations.push({ type: "ImageDecoder median (ms)", description: r.native.median.toFixed(2) });
    expect(r.bytes).toBeLessThan(2 * 1024 * 1024);
    expect(r.hasImageDecoder).toBe(true);
    expect(r.native.kind).toBe("VideoFrame");
    expect(r.native.width).toBe(1920);
    expect(r.fallback.kind).toBe("ImageBitmap");
    expect(r.fallback.width).toBe(1920);
    expect(r.native.median).toBeLessThan(8);
  });
});
