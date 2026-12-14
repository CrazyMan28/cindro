import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * L02 live: a fresh Core. The Stage's Code tab says the bot has no coding sessions (a real coding
 * round trip needs a paired laptop with a coding CLI: the self-hosted runner); the Browser tab
 * says the bot has no computer yet, or with CINDRO_AGENT_DESKTOP=1 shows its page and address.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live code and browser stages: tabs, no sessions, the browser's page or why not", async ({ page }) => {
  test.setTimeout(180_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec/task/code#${frag}`);

  const code = page.getByRole("region", { name: "Cindro's code" });
  await expect(code.getByText("Cindro has no coding sessions yet")).toBeVisible({ timeout: 20_000 });

  await page.getByRole("tablist", { name: "Cindro's stage" }).getByRole("tab", { name: "Browser" }).click();
  await expect(page).toHaveURL(/\/team\/exec\/task\/browser/);
  const browser = page.getByRole("region", { name: "Cindro's browser" });
  if (process.env.CINDRO_AGENT_DESKTOP === "1") {
    await expect(browser.getByRole("img", { name: "Cindro's browser" })).toBeVisible({ timeout: 60_000 });
    await expect(browser.getByText(/^https?:\/\//)).toBeVisible();
  } else {
    await expect(browser.getByText(/Cindro has no computer yet|Waking the computer…|The browser didn't answer\./)).toBeVisible({ timeout: 30_000 });
  }
  await expect(browser.getByText("Take the controls to browse")).toBeVisible();
});
