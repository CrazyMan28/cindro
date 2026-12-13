import { expect, test } from "@playwright/test";

// F03 DoD: ten faces idle at 60 fps, animated on the compositor (no per-frame React renders),
// under the production CSP.
test.describe("faces", () => {
  test("ten idle faces keep 60 fps and animate without console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto("/?gallery");
    const team = page.getByRole("region", { name: "Face team", exact: true });
    await expect(team.getByRole("img")).toHaveCount(10);

    // Every face runs its state loop as a Web Animation (compositor), not React state.
    const running = await team.evaluate((el) =>
      [...el.querySelectorAll('[data-layer="state"]')].filter((g) => g.getAnimations().length > 0).length,
    );
    expect(running).toBe(10);

    // Count frames and long frames over two seconds.
    const { frames, long } = await page.evaluate(
      () =>
        new Promise<{ frames: number; long: number }>((resolve) => {
          let frames = 0;
          let long = 0;
          let last = performance.now();
          const start = last;
          const tick = (t: number) => {
            frames++;
            if (t - last > 50) long++;
            last = t;
            if (t - start < 2000) requestAnimationFrame(tick);
            else resolve({ frames, long });
          };
          requestAnimationFrame(tick);
        }),
    );
    expect(frames).toBeGreaterThanOrEqual(110);
    expect(long).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test("hover and press squash only a live face", async ({ page }) => {
    const squashOf = async (reduced: boolean) => {
      await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
      await page.goto("/?gallery");
      const face = page.getByRole("region", { name: "Face states", exact: true }).getByRole("img").first();
      await expect(face).toHaveAttribute("data-motion", reduced ? "still" : "live");
      const squash = face.locator('[data-layer="state"] > g').first();
      await face.hover();
      await page.waitForTimeout(400);
      const hovered = await squash.evaluate((el) => getComputedStyle(el).transform);
      await page.mouse.down();
      await page.waitForTimeout(200);
      const pressed = await squash.evaluate((el) => getComputedStyle(el).transform);
      await page.mouse.up();
      return { hovered, pressed };
    };
    const live = await squashOf(false);
    expect(live.hovered).not.toBe("none");
    expect(live.pressed).not.toBe("none");
    expect(await squashOf(true)).toEqual({ hovered: "none", pressed: "none" });
  });

  test("reduced motion: faces hold a still pose", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/?gallery");
    const team = page.getByRole("region", { name: "Face team", exact: true });
    await expect(team.getByRole("img")).toHaveCount(10);
    const anims = await team.evaluate((el) => el.getAnimations({ subtree: true }).length);
    expect(anims).toBe(0);
  });
});
