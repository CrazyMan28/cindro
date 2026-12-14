import { expect, type Page, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RECOVERY_PIN } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * S12 live: the computer toggle in Settings › Safety against a real Core. Turning it on is a host
 * security change, so Core holds it for an independent approval; on Core's own computer the
 * toggle waits for your phone (BRIEF §4). The harness answers that exact approval with the
 * recovery PIN: an allow lands it on through security.configuration_applied, a deny lands it
 * back off with plain words.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  admin = undefined;
  d = undefined;
});

const SWITCH = "Let Cindro use this computer";

async function pressAndWait(page: Page, url: string, key: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: url, key }).toString();
  await page.goto(`/home?sheet=safety#${frag}`);
  const safety = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Safety" });
  const sw = safety.getByRole("switch", { name: SWITCH });
  await expect(sw).toHaveAttribute("aria-checked", "false", { timeout: 20_000 });
  await sw.click();
  await expect(safety.getByText("Waiting for your phone")).toBeVisible({ timeout: 15_000 });
  await expect(sw).toHaveAttribute("aria-busy", "true");
  return { safety, sw };
}

/** The toggle's own held change: the one security-configuration ask Core is holding. */
async function heldChange(core: RawCore): Promise<string> {
  const pending = (await core.callRaw("approval.pending", {})) as { approvals: Record<string, unknown>[] };
  const held = pending.approvals.filter((a) => JSON.stringify(a).includes("security-configuration"));
  expect(held).toHaveLength(1);
  const id = held[0]?.approval_id ?? held[0]?.id;
  expect(typeof id).toBe("string");
  return id as string;
}

test("@live Safety: the computer toggle waits for your phone, then Core applies it", async ({ page }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });

  const { sw } = await pressAndWait(page, d.url, d.adminToken);
  const before = (await admin.callRaw("settings.get", {})) as { let_jarvis_use_computer?: boolean };
  expect(before.let_jarvis_use_computer).toBe(false);

  await admin.callRaw("approval.respond", { approval_id: await heldChange(admin), decision: "allow", recovery_pin: RECOVERY_PIN });

  await expect(sw).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
  await expect(sw).not.toHaveAttribute("aria-busy", "true");
  const after = (await admin.callRaw("settings.get", {})) as { let_jarvis_use_computer?: boolean };
  expect(after.let_jarvis_use_computer).toBe(true);
});

test("@live Safety: a no lands the computer toggle back off, in plain words", async ({ page }) => {
  test.setTimeout(90_000);
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });

  const { safety, sw } = await pressAndWait(page, d.url, d.adminToken);
  await admin.callRaw("approval.respond", { approval_id: await heldChange(admin), decision: "deny" });

  await expect(sw).toHaveAttribute("aria-checked", "false", { timeout: 15_000 });
  await expect(sw).not.toHaveAttribute("aria-busy", "true");
  await expect(safety.getByRole("status")).toContainText("You said no.");
  const after = (await admin.callRaw("settings.get", {})) as { let_jarvis_use_computer?: boolean };
  expect(after.let_jarvis_use_computer).toBe(false);
});
