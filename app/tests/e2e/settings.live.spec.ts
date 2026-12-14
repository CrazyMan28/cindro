import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RECOVERY_PIN } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S12 live: the computer toggle in Settings › Safety against a real Core. Turning it on is a host
 * security change, so Core holds it for an independent approval; the toggle waits for your
 * fingerprint, the harness approves with the recovery PIN, and Core's
 * security.configuration_applied lands it on.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  admin = undefined;
  d = undefined;
});

test("@live Safety: the computer toggle waits for your fingerprint, then Core applies it", async ({ page }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });

  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home?sheet=safety#${frag}`);
  const safety = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Safety" });
  const sw = safety.getByRole("switch", { name: "Let Cindro use this computer" });
  await expect(sw).toHaveAttribute("aria-checked", "false", { timeout: 20_000 });

  await sw.click();
  await expect(safety.getByText("Waiting for your fingerprint")).toBeVisible({ timeout: 15_000 });
  await expect(sw).toHaveAttribute("aria-busy", "true");
  const before = (await admin.callRaw("settings.get", {})) as { let_jarvis_use_computer?: boolean };
  expect(before.let_jarvis_use_computer).toBe(false);

  const pending = (await admin.callRaw("approval.pending", {})) as { approvals: { approval_id?: string; id?: string; kind?: string }[] };
  const ask = pending.approvals.at(-1);
  const id = ask?.approval_id ?? ask?.id;
  expect(id).toBeTruthy();
  await admin.callRaw("approval.respond", { approval_id: id, decision: "allow", recovery_pin: RECOVERY_PIN });

  await expect(sw).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
  await expect(sw).not.toHaveAttribute("aria-busy", "true");
  const after = (await admin.callRaw("settings.get", {})) as { let_jarvis_use_computer?: boolean };
  expect(after.let_jarvis_use_computer).toBe(true);
});
