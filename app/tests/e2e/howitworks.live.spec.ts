import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P02 live: a bot's How it works tab against a real Core. Saving the shared Work brain on one
 * client reaches another (profile.set → profile.changed). A routine made on Cindro's page shows
 * in Home's Coming up.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

async function how(page: import("@playwright/test").Page, bot: string) {
  const panel = page.getByRole("region", { name: `${bot}'s panel` });
  await panel.getByRole("tab", { name: "How it works" }).click({ timeout: 20_000 });
  return panel.getByRole("tabpanel");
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
  await tabA.getByRole("textbox", { name: "Model" }).fill("live-work-model");
  await tabA.getByRole("button", { name: "Save brain" }).click();
  // A real Core may not know the model: Use anyway is the honest path, and still sends profile.set.
  const anyway = tabA.getByRole("button", { name: "Use anyway" });
  const saved = brainA.getByText(/live-work-model/);
  await expect(anyway.or(saved).first()).toBeVisible({ timeout: 15_000 });
  if (await anyway.isVisible()) await anyway.click();
  await expect(brainB.getByRole("tabpanel").getByRole("textbox", { name: "Model" })).toHaveValue("live-work-model", { timeout: 15_000 });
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
  await form.getByLabel("At").fill("09:00");
  await form.getByRole("textbox", { name: "What to do" }).fill("Say hello");
  await form.getByRole("button", { name: "Add routine" }).click();
  await expect(routines.getByRole("list", { name: "Cindro's routines" }).getByText("Live routine")).toBeVisible({ timeout: 15_000 });
  await page.goto(`/home#${frag}`);
  await expect(page.getByRole("region", { name: "Coming up" }).getByText("Live routine")).toBeVisible({ timeout: 20_000 });
});
