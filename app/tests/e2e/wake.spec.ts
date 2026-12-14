import { expect, test } from "@playwright/test";

/**
 * S01 in a real browser with the real motion: the wake plays (light → face → particles → name)
 * and hands over to the frame; any key skips it; reduced motion is one fade. Connect offers the
 * two tiles and, where this build can't search the tailnet, asks for the address.
 */
test("the wake plays through to the frame, with the particles on one canvas", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home?wake");
  const wake = page.getByTestId("wake");
  await expect(wake).toBeVisible();
  await expect(page.getByTestId("wake-particles")).toHaveCount(1, { timeout: 4_000 });
  await expect(wake.locator("[data-wake-name]")).toHaveText("Cindro");
  await expect(wake).toHaveCount(0, { timeout: 6_000 });
  await expect(page.getByRole("main")).toBeVisible();
});

test("any key skips the wake", async ({ page }) => {
  await page.goto("/home?wake");
  await expect(page.getByTestId("wake")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("wake")).toHaveCount(0);
  await expect(page.getByRole("main")).toBeVisible();
});

test("under reduced motion the wake is one short fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/home?wake");
  await expect(page.getByTestId("wake")).toHaveAttribute("data-beat", "fade");
  await expect(page.getByTestId("wake-particles")).toHaveCount(0);
  await expect(page.getByRole("main")).toBeVisible({ timeout: 2_000 });
});

test("Connect offers the two tiles, then asks for the address and the code", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/connect");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /On this PC/ })).toBeVisible();
  await main.getByRole("button", { name: /Another computer/ }).click();
  await main.getByLabel("Address").fill("cindro-core:8796");
  await main.getByRole("button", { name: "Next" }).click();
  await expect(main.getByLabel("Pairing code")).toBeVisible();
  await expect(main.getByRole("heading", { name: "Pair with cindro-core" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Back to Today" })).toBeVisible();
});

// ── S01 review fixes: the signature moment's gates (MOTION §6) ──────────────────

/** Centre of an element's box (a scale about the centre doesn't move it). */
const centre = (b: { x: number; y: number; width: number; height: number } | null) =>
  b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : { x: NaN, y: NaN };

test("with no Cindro Core the wake says so in amber and ends on Connect", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home?wake");
  await expect(page.getByTestId("wake").getByText("No Cindro Core on this computer yet")).toBeVisible({ timeout: 4_000 });
  await expect(page.getByTestId("wake")).toHaveCount(0, { timeout: 6_000 });
  await expect(page).toHaveURL(/\/connect$/);
});

test("the face stays dead centre while the name and the lines arrive (no layout shift)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home?wake");
  const face = page.getByTestId("wake-face");
  await expect(page.getByTestId("wake").locator("[data-wake-name]")).toHaveAttribute("data-shown", "true", { timeout: 4_000 });
  const first = centre(await face.boundingBox());
  await expect(page.getByTestId("wake").getByText("No Cindro Core on this computer yet")).toBeVisible({ timeout: 4_000 });
  const later = centre(await face.boundingBox());
  expect(Math.abs(later.y - first.y)).toBeLessThan(1);
  expect(Math.abs(later.x - first.x)).toBeLessThan(1);
  expect(Math.abs(first.y - 400)).toBeLessThan(2);
});

test("the particles fly out past the face where you can see them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home?wake");
  const canvas = page.getByTestId("wake-particles");
  await expect(canvas).toHaveCount(1, { timeout: 4_000 });
  await page.waitForTimeout(450);
  const outside = await canvas.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const ctx = c.getContext("2d");
    if (!ctx) return -1;
    const { width, height } = c;
    const data = ctx.getImageData(0, 0, width, height).data;
    const ratio = width / c.clientWidth;
    const cx = width / 2;
    const cy = height / 2;
    let lit = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const r = Math.hypot(x - cx, y - cy) / ratio;
        // Past the glow's edge, so only particles can light it.
        if (r > 170 && (data[(y * width + x) * 4 + 3] ?? 0) > 40) lit++;
      }
    }
    return lit;
  });
  expect(outside).toBeGreaterThan(10);
});

test("the glide hands the face to the top bar's face while the frame fades in underneath", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = "core=ws%3A%2F%2F127.0.0.1%3A9%2Fcontrol%2Fws&key=x";
  await page.goto(`/home?wake#${frag}`);
  const wake = page.getByTestId("wake");
  const target = page.locator("[data-wake-target]");
  await expect(target).toHaveAttribute("data-landing", "true", { timeout: 5_000 });
  // The frame is there, under the wake, while the face flies.
  await expect(wake).toHaveCount(1);
  await expect(page.getByRole("main")).toBeVisible();
  const goal = centre(await target.boundingBox());
  await expect
    .poll(async () => {
      const at = centre(await page.getByTestId("wake-face").boundingBox());
      return Math.hypot(at.x - goal.x, at.y - goal.y);
    }, { timeout: 2_000, intervals: [16] })
    .toBeLessThan(3);
  await expect(wake).toHaveCount(0, { timeout: 2_000 });
  await expect(target).toHaveAttribute("data-landing", "false");
});

test("the wake keeps 60 fps and shifts nothing (MOTION §6.3 frame probe)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/home?wake");
  await expect(page.getByTestId("wake")).toBeVisible();
  const r = await page.evaluate(
    () =>
      new Promise<{ frames: number; long: number; tasks: number; shift: number }>((resolve) => {
        let frames = 0;
        let long = 0;
        let tasks = 0;
        let shift = 0;
        const lt = new PerformanceObserver((l) => { tasks += l.getEntries().filter((e) => e.duration > 50).length; });
        lt.observe({ type: "longtask" });
        const ls = new PerformanceObserver((l) => {
          for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) shift += e.value;
        });
        ls.observe({ type: "layout-shift" });
        let last = performance.now();
        const tick = (t: number) => {
          frames++;
          if (t - last > 20) long++;
          last = t;
          if (document.querySelector('[data-testid="wake"]')) requestAnimationFrame(tick);
          else {
            lt.disconnect();
            ls.disconnect();
            resolve({ frames, long, tasks, shift });
          }
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(r.frames).toBeGreaterThan(150);
  expect(r.long).toBeLessThanOrEqual(2);
  expect(r.tasks).toBe(0);
  expect(r.shift).toBe(0);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } });

  test("a tap skips the wake and never lands on what is underneath", async ({ page }) => {
    await page.goto("/home?wake");
    const wake = page.getByTestId("wake");
    await expect(wake.getByTestId("wake-hint")).toHaveText("Tap to skip", { timeout: 4_000 });
    // Tap where the compact strip's Cindro face will be.
    const box = await page.locator("[data-wake-target]").boundingBox();
    await page.touchscreen.tap((box?.x ?? 20) + 4, (box?.y ?? 20) + 4);
    await expect(wake).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
