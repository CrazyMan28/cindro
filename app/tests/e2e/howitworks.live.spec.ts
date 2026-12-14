import { expect, test, type Locator, type Page } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RawCore } from "./rawCore";

/**
 * P02 live: a bot's How it works tab against a real Core. Saving the shared Work brain on one
 * client reaches another (profile.set → profile.changed). A routine made on Cindro's page shows
 * in Home's Coming up. Review fixes: routine rows keep their words readable in the 276 px side
 * column, every target is 44 px (or has a 44 px hit area), and a toast never sits on the composer.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

async function how(page: Page, bot: string) {
  const panel = page.getByRole("region", { name: `${bot}'s panel` });
  await panel.getByRole("tab", { name: "How it works" }).click({ timeout: 20_000 });
  const tab = panel.getByRole("tabpanel");
  // The tab's body slides in over the leaving one (P01): wait until only How it works is there.
  await expect(tab.locator(":scope > *")).toHaveCount(1);
  return tab;
}

/** Whether a press at the target's centre, and 20 px above and below it, lands on the target. */
async function hitsAtLeast44(el: Locator): Promise<boolean> {
  // elementFromPoint sees only the viewport: bring a target below the fold into view first.
  await el.scrollIntoViewIfNeeded();
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    if (r.height >= 44 && r.width >= 44) return true;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const at = (py: number) => {
      const hit = document.elementFromPoint(x, py);
      return hit !== null && (hit === node || node.contains(hit));
    };
    return at(y) && at(y - 20) && at(y + 20) && r.width >= 28;
  });
}

test("@live Bots: the shared Work brain saved on one client shows on another", async ({ browser }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  const a = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const b = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await a.goto(`/team/exec#${frag}`);
  await b.goto(`/team/exec#${frag}`);
  const brainA = (await how(a, "Cindro")).getByRole("region", { name: "Brain" });
  const brainB = (await how(b, "Cindro")).getByRole("region", { name: "Brain" });
  await brainA.getByRole("button", { name: "Change brain" }).click();
  await brainB.getByRole("button", { name: "Change brain" }).click();
  await brainA.getByRole("tab", { name: "Work" }).click();
  await brainB.getByRole("tab", { name: "Work" }).click();
  const tabA = brainA.getByRole("tabpanel");
  await tabA.getByRole("combobox", { name: "Service" }).selectOption("claude");
  await tabA.getByRole("combobox", { name: "Model" }).fill("live-work-model");
  await tabA.getByRole("button", { name: "Save brain" }).click();
  // A real Core may not know the model: Use anyway is the honest path, and still sends profile.set.
  const anyway = tabA.getByRole("button", { name: "Use anyway" });
  const saved = a.getByRole("status", { name: /Work brain is now/ });
  await expect(anyway.or(saved).first()).toBeVisible({ timeout: 15_000 });
  if (await anyway.isVisible()) await anyway.click();
  await expect(saved).toBeVisible({ timeout: 15_000 });
  await expect(brainB.getByRole("tabpanel").getByRole("combobox", { name: "Model" })).toHaveValue("live-work-model", { timeout: 15_000 });
  await a.close();
  await b.close();
});

test("@live Bots: a routine made on Cindro's page shows in Coming up", async ({ page }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag}`);
  const routines = (await how(page, "Cindro")).getByRole("region", { name: "Routines" });
  await routines.getByRole("button", { name: "Add a routine" }).click();
  const form = routines.getByRole("group", { name: "New routine" });
  await form.getByRole("textbox", { name: "Name" }).fill("Live routine");
  await form.getByRole("radio", { name: "Every day" }).click();
  await form.getByLabel("At", { exact: true }).fill("09:00");
  await form.getByRole("textbox", { name: "What to do" }).fill("Say hello");
  await form.getByRole("button", { name: "Add routine" }).click();
  await expect(routines.getByRole("list", { name: "Cindro's routines" }).getByText("Live routine")).toBeVisible({ timeout: 15_000 });
  await page.goto(`/home#${frag}`);
  // Home's own Coming up (the activity rail beside it shows the same list).
  await expect(page.getByRole("main").getByRole("region", { name: "Coming up" }).getByText("Live routine")).toBeVisible({ timeout: 20_000 });
});

test("@live Bots: routine rows stay readable in the side column, targets are 44 px, toasts clear the composer", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd({});
  const raw = await RawCore.open(d.url, d.adminToken);
  await raw.callRaw("schedule.create", { name: "Morning inbox sweep", cron: "0 8 * * 1-5", prompt: "Sweep the inbox", tz: "Europe/London", enabled: true });
  await raw.callRaw("schedule.create", { name: "Deploy hook", cron: "webhook", prompt: "Deploy", enabled: true });
  raw.close();
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag}`);
  const tab = await how(page, "Cindro");
  const list = tab.getByRole("region", { name: "Routines" }).getByRole("list", { name: "Cindro's routines" });
  await expect(list.getByText("Morning inbox sweep")).toBeVisible({ timeout: 20_000 });
  // Two-line rows: the words take at least half the row, and the name is one or two lines.
  for (const row of await list.getByRole("listitem").all()) {
    const rowBox = await row.boundingBox();
    const text = row.locator("[data-part='text']").first();
    const textBox = await text.boundingBox();
    expect(rowBox && textBox ? textBox.width / rowBox.width : 0).toBeGreaterThanOrEqual(0.5);
    expect(textBox?.height ?? 999).toBeLessThan(80);
  }
  // Every target on the first view is 44 px, or has a 44 px hit area.
  const targets = tab.locator("button:visible, [role='radio']:visible, [role='switch']:visible, select:visible, input:visible");
  const small: string[] = [];
  for (const t of await targets.all()) {
    if (!(await hitsAtLeast44(t))) small.push((await t.getAttribute("aria-label")) ?? (await t.textContent()) ?? "?");
  }
  expect(small).toEqual([]);
  // A toast sits above the chat's composer, never on it.
  const look = tab.getByRole("region", { name: "Look" });
  await look.getByRole("button", { name: "Change look" }).click();
  await look.getByRole("textbox", { name: "Personality" }).fill("Keeps the house in order");
  await look.getByRole("button", { name: "Save look" }).click();
  const toast = page.getByRole("status", { name: /Saved Cindro's look/ });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  const dock = page.locator("[data-dock='composer']").first();
  const toastBox = await toast.boundingBox();
  const dockBox = await dock.boundingBox();
  expect(toastBox && dockBox ? toastBox.y + toastBox.height : 9999).toBeLessThanOrEqual(dockBox?.y ?? 0);
});
