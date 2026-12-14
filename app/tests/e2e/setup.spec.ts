import { expect, type Page, test } from "@playwright/test";
import { active, CHAT, IDENTITY, state } from "../fakes/setupData";
import { FakeSetupCore } from "./fakeCore";

/**
 * S11 against a fake Core (no jarvisd): a first run from Home through Wake, a setup card applied
 * in the setup chat, I'm done and You're set. The setup chat fits a phone and a 960px window
 * (nothing wider than the page), and under reduced motion the pill and You're set don't move.
 */

async function noSideScroll(page: Page) {
  const over = await page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? main.scrollWidth - main.clientWidth : -1;
  });
  expect(over).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test("a first run: Wake, a card in the setup chat, I'm done, You're set", async ({ page }) => {
  const core = new FakeSetupCore(state(), CHAT);
  core.handle("onboarding.start", (p) => core.set(active({ selection: { provider: p.provider, model: p.model, effort: "" } })));
  core.handle("onboarding.card", () => core.set(active({ cards: { c1: { ...IDENTITY, user_name: "Samuel", status: "applied", revision: 2 } } })));
  await core.attach(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(core.path("/home"));

  await expect(page.getByRole("heading", { name: "Wake your Cindro" })).toBeVisible();
  await expect(page).toHaveURL(/\/setup/);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.getByRole("radio", { name: "Drop" }).click();
  await page.getByRole("radio", { name: /^API key/ }).click();
  await page.getByRole("button", { name: "Wake Cindro" }).click();
  expect(core.calls("onboarding.start")[0]).toMatchObject({ body: "drop", provider: "api:anthropic", model: "model-a" });

  await expect(page.getByRole("heading", { name: "Setting up Cindro" })).toBeVisible();
  const card = page.getByRole("region", { name: "Who we are" });
  await card.getByRole("textbox", { name: "Your name" }).fill("Samuel");
  await card.getByRole("button", { name: "Use this" }).click();
  await expect(page.getByRole("status", { name: "Done · Who we are · Nova · Samuel" })).toBeVisible();
  expect(core.calls("onboarding.card")[0]).toEqual({ card_id: "c1", action: "apply", changes: { user_name: "Samuel" }, card_revision: 1 });

  await page.getByRole("button", { name: "I'm done" }).click();
  await expect(page.getByRole("heading", { name: "You're set" })).toBeVisible();
  await page.getByRole("button", { name: "Start a task" }).click();
  await expect(page).toHaveURL(/\/team\/exec/);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

for (const [name, width, height] of [["phone", 412, 915], ["960px window", 960, 800]] as const) {
  test(`the setup chat fits a ${name}: nothing off the side, every action in reach`, async ({ page }) => {
    const core = new FakeSetupCore(active(), CHAT);
    await core.attach(page);
    await page.setViewportSize({ width, height });
    await page.goto(core.path("/setup"));
    const card = page.getByRole("region", { name: "Who we are" });
    await expect(card).toBeVisible();
    await noSideScroll(page);
    for (const button of ["Finish later", "I'm done"]) await expect(page.getByRole("button", { name: button })).toBeInViewport();
    const box = await card.boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    await card.getByRole("button", { name: "Use this" }).scrollIntoViewIfNeeded();
    await expect(card.getByRole("button", { name: "Use this" })).toBeInViewport();
  });
}

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the Done pill and You're set's rows arrive without moving", async ({ page }) => {
    const core = new FakeSetupCore(active(), CHAT);
    core.handle("onboarding.card", () => core.set(active({ cards: { c1: { ...IDENTITY, status: "applied", revision: 2 } } })));
    await core.attach(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(core.path("/setup"));
    await page.getByRole("region", { name: "Who we are" }).getByRole("button", { name: "Use this" }).click();
    const pill = page.getByRole("status", { name: /^Done · Who we are/ });
    await expect(pill).toBeVisible();
    // No grow: the pill is at full size from its first frame.
    expect(await pill.evaluate((el) => getComputedStyle(el).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);

    core.set(state({ phase: "completed", done: true, executive: { name: "Nova", face: { body: "drop", colour: "#e07a4f" }, personality: "" } }));
    core.emit("onboarding.changed", { rev: 9 });
    await expect(page.getByRole("heading", { name: "You're set" })).toBeVisible();
    const moved = await page.getByRole("list", { name: "What's set up" }).locator("li").evaluateAll((rows) =>
      rows.map((r) => getComputedStyle(r).transform).filter((t) => t !== "none" && t !== "matrix(1, 0, 0, 1, 0, 0)"),
    );
    expect(moved).toEqual([]);
  });
});
