import { expect, test } from "@playwright/test";
import { browserCsp, tauriSecurity } from "../../tools/csp.ts";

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
    // The preview serves the app's production CSP, so a violation shows up as a console error.
    expect(response?.headers()["content-security-policy"]).toBe(browserCsp(tauriSecurity().csp));

    await expect(page).toHaveTitle("Cindro");
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Cindro" })).toBeVisible();

    // Let late module errors (lazy chunks, effects) surface before asserting.
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual([]);
  });
});

test.describe("production CSP in the browser layers", () => {
  test("an inline style is refused and reported on the console, as in the Tauri webview", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.goto("/");
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = "body { color: red; }";
      document.head.append(style);
    });
    await expect.poll(() => errors.join("\n")).toMatch(/Content Security Policy/);
  });
});
