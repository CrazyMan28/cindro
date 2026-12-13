import { expect, test } from "@playwright/test";
import fixtures from "../../../design/face-fixtures.json" with { type: "json" };
import { composeTransform, framesFor, keyframesFor, sample } from "../../src/face/faceMath";
import { faceSpec, type Curve, type Frame, type Pair, type StateName, type TrickName } from "../../src/face/spec";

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
            if (t - last > 20) long++;
            last = t;
            if (t - start < 2000) requestAnimationFrame(tick);
            else resolve({ frames, long });
          };
          requestAnimationFrame(tick);
        }),
    );
    // MOTION §6.3: 60 fps, so a frame over 20 ms is a dropped frame; at most two in the window.
    expect(frames).toBeGreaterThanOrEqual(110);
    expect(long).toBeLessThanOrEqual(2);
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

  test("the eyes follow a pointer near a live face", async ({ page }) => {
    await page.goto("/?gallery");
    const face = page.getByRole("region", { name: "Face states", exact: true }).getByRole("img").first();
    await face.scrollIntoViewIfNeeded();
    const box = await face.boundingBox();
    if (!box) throw new Error("no face box");
    const look = face.locator('[data-layer="look"]');
    // Just right of the face: the eyes look right (x > 0) and stay level.
    await page.mouse.move(box.x + box.width * 1.2, box.y + box.height / 2);
    const offset = async () => {
      const t = await look.evaluate((el) => (el as SVGGElement).style.transform);
      const [x = NaN, y = NaN] = (/^translate\((.*)px, (.*)px\)$/.exec(t) ?? []).slice(1).map(Number);
      return { x: x > 0 && x <= faceSpec.interaction.pointerTrack.x, level: Math.abs(y) < 0.5 };
    };
    await expect.poll(offset).toEqual({ x: true, level: true });
  });
});

// keyframesFor() plus the browser's own interpolation must land on the fixtures: the compositor
// draws exactly what design/face-fixtures.json pins (and what Core, QML and Compose draw).
test.describe("renderer parity", () => {
  const loops: StateName[] = ["idle", "happy", "blocked", "using_tool"];
  const tricks: TrickName[] = ["hop", "bigjump", "spin", "scan", "wiggle"];
  const cases = [
    ...loops.map((name) => {
      const l = faceSpec.stateLoops[name];
      return { name, kind: "loop" as const, curve: l.curve, frames: l.frames, pivot: faceSpec.layers.pivot, want: fixtures.loops[name as keyof typeof fixtures.loops] };
    }),
    ...tricks.map((name) => {
      const t = faceSpec.tricks[name];
      return { name, kind: "trick" as const, curve: t.curve, frames: framesFor(name), pivot: t.pivot ?? faceSpec.layers.pivot, want: fixtures.tricks[name] };
    }),
  ];

  for (const c of cases) {
    test(`${c.kind} ${c.name}`, async ({ page }) => {
      await page.goto("/?gallery");
      const { curve, frames, pivot } = c as { curve: Curve; frames: readonly Frame[]; pivot: Pair };
      // Our sampler agrees with the fixtures (faceMath.test.ts holds it to 1e-3) ...
      const want = fixtures.samples.map((p, i) => {
        const got = sample(curve, frames, p);
        expect(Math.abs(got.ty - (c.want[i]?.ty ?? NaN))).toBeLessThanOrEqual(1e-3);
        return composeTransform(got, pivot);
      });
      // ... and the browser, playing keyframesFor() at each sample point, draws the same matrix.
      const worst = await page.evaluate(
        ({ kf, ps, want }) => {
          const duration = 1000;
          const el = document.createElement("div");
          const ref = document.createElement("div");
          document.body.append(el, ref);
          const a = el.animate(kf, { duration, fill: "both" });
          a.pause();
          const nums = (m: string) => (m === "none" ? [1, 0, 0, 1, 0, 0] : (/\((.*)\)/.exec(m)?.[1] ?? "").split(",").map(Number));
          let max = 0;
          ps.forEach((p, i) => {
            a.currentTime = p * duration;
            ref.style.transform = want[i] ?? "";
            const g = nums(getComputedStyle(el).transform);
            const w = nums(getComputedStyle(ref).transform);
            w.forEach((v, j) => (max = Math.max(max, Math.abs(v - (g[j] ?? NaN)))));
          });
          a.cancel();
          el.remove();
          ref.remove();
          return max;
        },
        { kf: keyframesFor(c.name, c.kind), ps: fixtures.samples, want },
      );
      expect(worst).toBeLessThanOrEqual(1e-3);
    });
  }
});
