import { expect, type Page, test } from "@playwright/test";
import { pairFake } from "./connect.fake";
import { installTauriShim } from "./tauriShim";

// S01, MOTION §6.4: the top bar's status in both themes, on the desktop bar, the medium bar and
// the phone strip: the mode chip with its icon and countdown, the device group (one offline), the
// pill with the paired Core's name and round trip, and the mode popover open on the desktop.
// The app runs on a paired Core's device link, played by the Tauri shim; the round trip is masked
// (a real ping), and the time is fixed so the countdown reads the same every run.
const NOW = new Date("2026-12-14T09:00:00Z");
const MIN = 60_000;
const SIZES = [["desktop", 1280, 800], ["medium", 900, 800], ["phone", 412, 915]] as const;

async function open(page: Page, theme: string, width: number, height: number) {
  await page.clock.setFixedTime(NOW);
  const fake = pairFake({
    saved: { host: "cindro-core:8796", deviceId: "dev-e2e" },
    answers: {
      "mode.get_active": { mode: "focus", label: "Focus", source: "manual", reason: "Deep work block", until: NOW.getTime() + 42 * MIN },
      "devices.overview": {
        server: { name: "cindro-core", online: true },
        devices: [
          { id: "d1", name: "Work laptop", kind: "laptop", online: true },
          { id: "d2", name: "Pixel", kind: "phone", online: false },
          { id: "d3", name: "Studio", kind: "desktop", online: true },
        ],
      },
    },
  });
  // Every ping takes about 40 ms, so the round trip always has two digits and the masked
  // number keeps the same width (tabular figures): nothing beside it moves between runs.
  const handler = async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "device_call" && args.method === "ping") await new Promise((r) => setTimeout(r, 40));
    return fake.handler(cmd, args);
  };
  fake.attach(await installTauriShim(page, handler));
  await page.setViewportSize({ width, height });
  // Reduced motion, so the face and the steps are never mid-animation in a shot.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/home?theme=${theme}`);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole("button", { name: /Mode: Focus/ })).toBeVisible();
}

const latency = (page: Page) => page.locator("[data-latency]");

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of SIZES) {
    test(`top bar ${theme} ${size}`, async ({ page }) => {
      await open(page, theme, width, height);
      const bar = page.locator(size === "phone" ? '[data-region="strip"]' : '[data-region="top-bar"]');
      if (size === "desktop") await expect(latency(page)).toBeVisible();
      await expect(bar).toHaveScreenshot(`topbar-${theme}-${size}.png`, { mask: [latency(page)] });
      if (size !== "desktop") return;
      await page.getByRole("button", { name: /Mode: Focus/ }).click();
      const pop = page.getByRole("dialog", { name: "Focus" });
      await expect(pop).toBeVisible();
      await pop.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      await expect(page).toHaveScreenshot(`topbar-mode-open-${theme}.png`, { mask: [latency(page)] });
    });
  }
}
