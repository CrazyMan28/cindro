import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RECOVERY_PIN } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * P06 live: Settings › Safety against a real Core. A fresh Core says the Safety reviewer isn't set
 * up; Ask first applies at once (it was never exposed); the activity record checks out. Once the
 * computer was exposed, loosening the step waits for your OK, and Core's
 * security.configuration_applied lands it.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  admin = undefined;
  d = undefined;
});

test("@live Safety on a fresh Core", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd({});
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=safety#${frag}`);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Safety" });
  await expect(panel.getByRole("button", { name: "Set up the Safety reviewer" })).toBeVisible({ timeout: 20_000 });
  const modes = panel.getByRole("region", { name: "How much bots do alone" });
  await expect(modes.getByRole("radio", { name: "Safety reviewer decides" })).toHaveAttribute("aria-checked", "true");
  await modes.getByRole("radio", { name: "Ask first" }).click();
  await modes.getByRole("button", { name: "Use this" }).click();
  await expect(modes.getByText("Saved")).toBeVisible({ timeout: 15_000 });
  await panel.getByRole("button", { name: "More", exact: true }).click();
  const reviewer = panel.getByRole("region", { name: "Safety reviewer" });
  await expect(reviewer.getByText("Not set up")).toBeVisible();
  const record = panel.getByRole("region", { name: "Activity record" });
  await record.getByRole("button", { name: "Open Activity record" }).click();
  await record.getByRole("button", { name: "Check the record" }).click();
  await expect(record.getByText(/^All \d+ entries check out\.$/)).toBeVisible({ timeout: 15_000 });
});

test("@live Safety: once the computer was exposed, loosening the step waits for your OK, then lands", async ({ page }) => {
  test.setTimeout(120_000);
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });
  // Expose the computer (held, OK'd with the PIN), then tighten to Only look, which applies at once.
  const expose = (await admin.callRaw("settings.set", { patch: { let_jarvis_use_computer: true } })) as { approval_id?: string };
  if (expose.approval_id) await admin.callRaw("approval.respond", { approval_id: expose.approval_id, decision: "allow", recovery_pin: RECOVERY_PIN });
  await admin.callRaw("policy.mode.set", { mode: "Read-only" });

  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/home?sheet=safety#${frag}`);
  const modes = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "How much bots do alone" });
  await expect(modes.getByRole("radio", { name: "Only look" })).toHaveAttribute("aria-checked", "true", { timeout: 20_000 });
  await modes.getByRole("radio", { name: "Ask first" }).click();
  await modes.getByRole("button", { name: "Use this" }).click();
  await expect(modes.getByText("Waiting for your OK")).toBeVisible({ timeout: 15_000 });
  const before = (await admin.callRaw("policy.mode.get", {})) as { mode?: string };
  expect(before.mode).toBe("Read-only");

  const pending = (await admin.callRaw("approval.pending", {})) as { approvals: { approval_id?: string; id?: string }[] };
  const ask = pending.approvals.at(-1);
  const id = ask?.approval_id ?? ask?.id;
  expect(id).toBeTruthy();
  await admin.callRaw("approval.respond", { approval_id: id, decision: "allow", recovery_pin: RECOVERY_PIN });

  await expect(modes.getByText("Saved")).toBeVisible({ timeout: 15_000 });
  await expect(modes.getByRole("radio", { name: "Ask first" })).toHaveAttribute("aria-checked", "true");
  const after = (await admin.callRaw("policy.mode.get", {})) as { mode?: string };
  expect(after.mode).toBe("Ask");
});
