import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * P03 live: the Connected tile against a real Core. A tiny stdio tool server added from Tools &
 * add-ons tests as working with its one tool (mcp.add → mcp.test). Accounts renders Core's
 * connector.list: on a fresh Core, nothing is connected; a GitHub key reads Connected (Core's
 * status is `connected`), and Disconnect (Core marks it `revoked`) reads Not connected again.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

async function connected(page: import("@playwright/test").Page, core: Jarvisd) {
  const frag = new URLSearchParams({ core: core.url, key: core.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=connected#${frag}`);
  return page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Connected" });
}

test("@live Connected: a stdio tool connection is added and tests as working", async ({ page }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  const panel = await connected(page, d);
  const tools = panel.getByRole("region", { name: "Tools & add-ons" });
  await tools.getByRole("button", { name: "Open Tools & add-ons" }).click({ timeout: 20_000 });
  await tools.getByRole("button", { name: "Add a tool connection" }).click();
  const form = tools.getByRole("group", { name: "New tool connection" });
  await form.getByRole("textbox", { name: "Name" }).fill("Echo");
  const server = resolve(import.meta.dirname, "../fixtures/echo-tools.ts");
  // The command is split on spaces by Core: a path with one would not start (a failure, not a skip).
  if (/\s/.test(server) || /\s/.test(process.execPath)) throw new Error(`a path has a space: ${process.execPath} ${server}`);
  await form.getByRole("textbox", { name: "Command" }).fill(`${process.execPath} --experimental-strip-types --no-warnings ${server}`);
  await form.getByRole("button", { name: "Add" }).click();
  const list = tools.getByRole("list", { name: "Tool connections" });
  await expect(list.getByRole("switch", { name: "Echo" })).toBeVisible({ timeout: 15_000 });
  await list.getByRole("button", { name: "More for Echo" }).click();
  await list.getByRole("button", { name: "Test Echo" }).click();
  await expect(list.getByText("Works · 1 tool")).toBeVisible({ timeout: 30_000 });
});

test("@live Connected: Accounts renders Core's list, nothing connected on a fresh Core", async ({ page }) => {
  test.setTimeout(60_000);
  d = await startJarvisd({});
  const panel = await connected(page, d);
  const accounts = panel.getByRole("region", { name: "Accounts" });
  const list = accounts.getByRole("list", { name: "Accounts" });
  await expect(list.getByRole("heading")).toHaveText(["Google", "GitHub", "Canvas"], { timeout: 20_000 });
  await expect(list.getByText("Not connected")).toHaveCount(3);
});

test("@live Connected: a GitHub key reads Connected, and Disconnect reads Not connected with Connect", async ({ page }) => {
  test.setTimeout(60_000);
  d = await startJarvisd({});
  const panel = await connected(page, d);
  const accounts = panel.getByRole("region", { name: "Accounts" });
  const row = accounts.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "GitHub" }) });
  await row.getByRole("button", { name: "Connect GitHub" }).click({ timeout: 20_000 });
  const form = accounts.getByRole("group", { name: "Connect GitHub" });
  await form.getByLabel("GitHub key").fill("ghp_live_dummy");
  await form.getByRole("button", { name: "Connect" }).click();
  await expect(row.getByText("Connected", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(row.getByText(/Needs/)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("ghp_live_dummy");
  await row.getByRole("button", { name: "Open GitHub" }).click();
  await row.getByRole("button", { name: "More for GitHub" }).click();
  await row.getByRole("button", { name: "Disconnect GitHub" }).click();
  await row.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(row.getByText("Not connected")).toBeVisible({ timeout: 15_000 });
  await expect(row.getByRole("button", { name: "Connect GitHub" })).toBeVisible();
});
