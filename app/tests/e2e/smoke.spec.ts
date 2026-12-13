import { expect, test } from "@playwright/test";

test.describe("app smoke", () => {
  test("loads the built app with no console errors", async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        problems.push(`console.${msg.type()}: ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => {
      problems.push(`pageerror: ${err.message}`);
    });
    page.on("requestfailed", (req) => {
      problems.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ""}`);
    });

    const response = await page.goto("/");
    expect(response?.ok()).toBe(true);

    await expect(page).toHaveTitle("Cindro");
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Cindro" })).toBeVisible();

    // Let late module errors (lazy chunks, effects) surface before asserting.
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual([]);
  });
});
