import { expect, type Page, test } from "@playwright/test";
import { active, CHAT, state } from "../fakes/setupData";
import { FakeSetupCore } from "./fakeCore";

/**
 * S11 screenshots (PLAN §2 DoD, BRIEF §1.1): the setup page's states against a fake Core, dark and
 * light, at compact (412×915) and expanded (1280×800). Reduced motion so nothing is mid-move; the
 * clock is fixed so the device code reads 15:00.
 */
const NOW = Date.parse("2026-12-14T09:00:00Z");
const CODE = { type: "chatgptDeviceCode", loginId: "L1", userCode: "QX7M-4KPD", verificationUrl: "https://auth.openai.com/codex/device", expiresAt: NOW + 15 * 60_000 };
const NAMED = { name: "Nova", face: { body: "drop", colour: "#e07a4f" }, personality: "Calm and direct" };

/** Scrolls the page to its end, so a card sits above the sticky Wake bar, not under it. */
const toEnd = (page: Page) =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>("main, main *")) if (el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
  });

type Shot = { name: string; core: () => FakeSetupCore; path: string; ready: (page: Page) => Promise<void> };

const SHOTS: Shot[] = [
  {
    name: "wake",
    core: () => new FakeSetupCore(state()),
    path: "/setup",
    ready: async (page) => { await expect(page.getByRole("heading", { name: "Wake your Cindro" })).toBeVisible(); },
  },
  {
    name: "chat-card",
    core: () => new FakeSetupCore(active(), CHAT),
    path: "/setup",
    ready: async (page) => { await expect(page.getByRole("region", { name: "Who we are" })).toBeVisible(); },
  },
  {
    name: "device-code",
    core: () => {
      const c = new FakeSetupCore(state({ selection: { provider: "chatgpt", model: "", effort: "" } }));
      c.handle("auth.chatgpt.login", () => CODE);
      return c;
    },
    path: "/setup",
    ready: async (page) => {
      const card = page.getByRole("region", { name: "Sign in with ChatGPT" });
      await expect(card.getByRole("timer")).toHaveText("15:00");
      await toEnd(page);
    },
  },
  {
    name: "vault-saved",
    core: () => {
      const c = new FakeSetupCore(state({ selection: { provider: "api:openai", model: "", effort: "" } }));
      c.handle("settings.set", () => ({ ok: true }));
      return c;
    },
    path: "/setup",
    ready: async (page) => {
      await page.getByLabel("OpenAI API key", { exact: true }).fill("sk-visual-only");
      await page.getByRole("button", { name: "Save" }).click();
      const saved = page.getByRole("status", { name: "Saved to the vault · OpenAI API" });
      await expect(saved).toBeVisible();
      await toEnd(page);
    },
  },
  {
    name: "paused",
    core: () => new FakeSetupCore(state({ phase: "suspended", executive: NAMED })),
    path: "/setup",
    ready: async (page) => { await expect(page.getByRole("heading", { name: "Setup is paused" })).toBeVisible(); },
  },
  {
    name: "youre-set",
    core: () => new FakeSetupCore(state({ phase: "completed", done: true, executive: NAMED })),
    path: "/setup",
    ready: async (page) => { await expect(page.getByRole("heading", { name: "You're set" })).toBeVisible(); },
  },
];

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    for (const shot of SHOTS) {
      test(`setup ${shot.name} ${theme} ${size}`, async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        const core = shot.core();
        await core.attach(page);
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(core.path(`${shot.path}?theme=${theme}`));
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await shot.ready(page);
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`setup-${shot.name}-${theme}-${size}.png`);
      });
    }
  }
}
