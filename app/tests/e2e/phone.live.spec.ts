import { expect, type Page, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RawCore } from "./rawCore";

/**
 * P09 live: a fresh Core. Connected › Phone calls › Who answers: turn "Bots answer calls" off;
 * Core itself then says it's off (read straight from Core, not from the page), and a page in a
 * new browser context, with nothing kept from the first, shows it off too (the
 * phone.calls.settings round trip). Phone permissions shows Core's rows less Unknown callers,
 * which Screening holds.
 *
 * Core is read back with RawCore: the app's WsLink needs Vite's env, which Playwright's Node side
 * doesn't have.
 */
let d: Jarvisd | undefined;
let raw: RawCore | undefined;

test.afterEach(async () => {
  raw?.close();
  raw = undefined;
  await d?.stop();
  d = undefined;
});

test("@live phone calls: Bots answer calls round trip, and the phone permissions", async ({ page, browser }) => {
  test.setTimeout(150_000);
  d = await startJarvisd({});
  raw = await RawCore.open(d.url, d.adminToken);
  const core = raw;
  const answers = async () => ((await core.callRaw("phone.calls.settings", { action: "get" })) as { answer_calls?: boolean }).answer_calls;
  expect(await answers()).toBe(true);
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  const openFold = async (name: string, on: Page = page) => {
    const phone = on.getByRole("region", { name: "Phone calls" });
    await phone.getByRole("button", { name: "Open Phone calls" }).click({ timeout: 20_000 });
    const fold = phone.getByRole("region", { name });
    await fold.getByRole("button", { name: `Open ${name}` }).click({ timeout: 20_000 });
    return fold;
  };

  await page.goto(`/home?sheet=connected#${frag}`);
  let who = await openFold("Who answers");
  const sw = who.getByRole("switch", { name: "Bots answer calls" });
  await expect(sw).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  // Core saved it: read straight from Core, not from the page.
  await expect.poll(answers, { timeout: 15_000 }).toBe(false);

  // A new browser context keeps nothing from the first page (no restored query cache).
  const base = test.info().project.use.baseURL;
  const fresh = await browser.newContext(base ? { baseURL: base } : {});
  const again = await fresh.newPage();
  await again.setViewportSize({ width: 1280, height: 800 });
  await again.goto(`/home?sheet=connected#${frag}`);
  who = await openFold("Who answers", again);
  await expect(who.getByRole("switch", { name: "Bots answer calls" })).toHaveAttribute("aria-checked", "false", { timeout: 15_000 });

  const perms = again.getByRole("region", { name: "Phone calls" }).getByRole("region", { name: "Phone permissions" });
  await perms.getByRole("button", { name: "Open Phone permissions" }).click();
  await expect(perms.getByRole("list", { name: "Phone permissions" }).getByRole("radiogroup")).toHaveCount(6, { timeout: 15_000 });
  await fresh.close();
});
