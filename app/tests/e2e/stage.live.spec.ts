import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * L01 live: a fresh Core. A bot's panel shows its computer's peek (a thumbnail watch and the
 * viewing lease); Open grows it into the Stage, which says where the computer runs; Close drops
 * the live watch. With CINDRO_AGENT_DESKTOP=1 (the self-hosted runner, which has sway and the
 * engine) frames arrive, you take the controls, a click goes through and you hand back.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

test("@live stage: peek → Stage → where it runs → Close; with a desktop, drive and hand back", async ({ page }) => {
  test.setTimeout(180_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag}`);

  const peek = page.getByRole("figure", { name: "Cindro's computer" });
  await expect(peek.getByRole("img", { name: "Cindro's screen" })).toBeVisible({ timeout: 20_000 });
  await peek.getByRole("button", { name: "Open Cindro's computer" }).click();
  await expect(page).toHaveURL(/\/team\/exec\/task\/computer/);

  const stage = page.getByRole("region", { name: "Cindro's computer" });
  await expect(stage.getByText(/server desktop|desktop on your laptop|Desktop on this computer/)).toBeVisible({ timeout: 15_000 });

  if (process.env.CINDRO_AGENT_DESKTOP === "1") {
    await expect(stage.locator("[data-picture]")).toHaveAttribute("data-picture", "live", { timeout: 60_000 });
    await stage.getByRole("button", { name: "Take the controls" }).click();
    await expect(stage.getByRole("button", { name: "Hand back" })).toBeVisible({ timeout: 30_000 });
    const box = await stage.locator("canvas").boundingBox();
    if (!box) throw new Error("no picture");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(stage.getByText("The computer didn't answer.")).toHaveCount(0);
    await stage.getByRole("button", { name: "Hand back" }).click();
    await expect(stage.getByRole("button", { name: "Take the controls" })).toBeVisible({ timeout: 30_000 });
  }

  await stage.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/team\/exec$/);
});
