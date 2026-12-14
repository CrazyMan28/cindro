import { expect, type Page, test } from "@playwright/test";
import { fakeCore, FAKE_FRAGMENT, inboxData } from "./fakeCore";

/**
 * S09 visual baselines: each Inbox segment (and the Captures filter) dark and light, compact at
 * the phone size and expanded at the desktop size (MOTION §6.4), over a fake Core in the page
 * (tests/e2e/fakeCore.ts) so the rows and their times are the same every run. Reduced motion, so
 * nothing is mid-animation.
 */
async function openInbox(page: Page, path: string, theme: "dark" | "light", width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await fakeCore(page, inboxData(Date.now()));
  await page.goto(`${path}?theme=${theme}#${FAKE_FRAGMENT}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.getByRole("status", { name: "Connection" })).toContainText("Connected");
}

async function shoot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  // No hover lift on whatever was clicked last.
  await page.mouse.move(0, 0);
  // The ping round trip ("8 ms", "71 ms") differs every run, and its width moves the top bar:
  // take it out of the picture.
  // (The top bar has it on wide windows only.)
  await page.getByText(/^\d+ ms$/).evaluateAll((els) => { for (const el of els) el.style.display = "none"; });
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    test(`inbox needs-you ${theme} ${size}`, async ({ page }) => {
      await openInbox(page, "/inbox/needs-you", theme, width, height);
      const list = page.getByRole("main").getByRole("list", { name: "Needs you" });
      await expect(list.getByText("Delete the old build folder?")).toBeVisible();
      await expect(list.getByText("Which repo should I watch for failing builds?")).toBeVisible();
      await shoot(page, `inbox-needs-you-${theme}-${size}.png`);
    });

    test(`inbox updates ${theme} ${size}`, async ({ page }) => {
      await openInbox(page, "/inbox/updates", theme, width, height);
      const list = page.getByRole("main").getByRole("list", { name: "Updates" });
      await expect(list.getByText("CI is red on main")).toBeVisible();
      await expect(list.getByText("Lunch on Friday?")).toBeVisible();
      await expect(list.getByText(/vendor-compare/)).toBeVisible();
      await shoot(page, `inbox-updates-${theme}-${size}.png`);
    });

    test(`inbox messages ${theme} ${size}`, async ({ page }) => {
      await openInbox(page, "/inbox/messages", theme, width, height);
      const list = page.getByRole("main").getByRole("list", { name: "Messages & calls" });
      await expect(list.getByText(/Found 3 failing tests/)).toBeVisible();
      await expect(list.getByText("The vendor list is ready for your review.")).toBeVisible();
      await expect(list.getByText("Book the dentist")).toBeVisible();
      await list.getByRole("button", { name: /Found 3 failing tests/ }).click();
      await expect(page.getByRole("main").getByRole("region", { name: "Thread with Forge" })).toBeVisible();
      await shoot(page, `inbox-messages-${theme}-${size}.png`);
    });

    test(`inbox captures ${theme} ${size}`, async ({ page }) => {
      await openInbox(page, "/inbox/messages", theme, width, height);
      const main = page.getByRole("main");
      await main.getByRole("group", { name: "Filter" }).getByRole("button", { name: "Captures" }).click();
      const drop = main.getByRole("region", { name: "Captures" });
      await drop.getByLabel("Add a capture").setInputFiles({ name: "meeting-notes.txt", mimeType: "text/plain", buffer: Buffer.from("Agenda: launch") });
      await expect(drop.getByRole("group", { name: "Send to…" })).toBeVisible();
      await shoot(page, `inbox-captures-${theme}-${size}.png`);
    });
  }
}
