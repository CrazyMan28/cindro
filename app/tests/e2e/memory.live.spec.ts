import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P08 live: a fresh Core. On Cindro's page, Library › Memory: add a memory, the Library search
 * finds it (asking Core too: a memory.search frame goes out), Fix wording, and Earlier versions
 * shows exactly the first wording (so two versions with the current one; Core's memory.revisions
 * leaves the current one out).
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live a memory added, found, reworded, with its earlier version", async ({ page }) => {
  test.setTimeout(150_000);
  d = await startJarvisd({});
  // What the app asks Core, so the search is shown to reach Core, not just the list's own filter.
  const sent: string[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => { if (typeof f.payload === "string") sent.push(f.payload); });
  });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag}`);
  const panel = page.getByRole("region", { name: "Cindro's panel" });
  await panel.getByRole("tab", { name: "Library" }).click({ timeout: 20_000 });
  const mem = panel.getByRole("region", { name: "Memory" });
  await mem.getByRole("button", { name: "Add a memory" }).click();
  await mem.getByRole("textbox", { name: "What to remember" }).fill("Ships builds on Fridays");
  await mem.getByRole("button", { name: "Remember" }).click();
  await expect(mem.getByRole("button", { name: /Ships builds on Fridays/ })).toBeVisible({ timeout: 15_000 });

  await panel.getByRole("searchbox", { name: "Search Cindro's library" }).fill("Fridays");
  await expect(mem.getByRole("button", { name: /Ships builds on Fridays/ })).toBeVisible();
  await expect.poll(() => sent.some((f) => f.includes('"memory.search"') && f.includes('"q":"fridays"')), { timeout: 10_000 }).toBe(true);

  await mem.getByRole("button", { name: /Ships builds on Fridays/ }).click();
  await mem.getByRole("button", { name: "Fix wording" }).click();
  await mem.getByRole("textbox", { name: "Memory" }).fill("Ships builds on Thursdays");
  await mem.getByRole("button", { name: "Save" }).click();
  await panel.getByRole("searchbox", { name: "Search Cindro's library" }).fill("");
  await expect(mem.getByText("Ships builds on Thursdays")).toBeVisible({ timeout: 15_000 });
  await mem.getByRole("button", { name: "Earlier versions" }).click();
  const earlier = mem.getByRole("list", { name: "Earlier versions" });
  await expect(earlier.getByText("Ships builds on Fridays")).toBeVisible({ timeout: 15_000 });
  await expect(earlier.getByRole("listitem")).toHaveCount(1);
});
