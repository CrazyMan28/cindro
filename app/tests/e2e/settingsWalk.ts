/**
 * The walk through the Cindro sheet that `app-settings.json` recorded (S12): its reads and the
 * held computer switch. The record spec and the cassette specs take the same steps, so the app
 * makes the same calls the cassette holds.
 */
import { expect, type Locator, type Page } from "@playwright/test";

export const SWITCH = "Let Cindro use this computer";

export function sheetOf(page: Page): Locator {
  return page.getByRole("dialog", { name: "Cindro" });
}

/**
 * Opened at `/home?sheet=you`: waits for Core's summaries (Safety's says what needs a look when
 * Core's Safety check finds anything, P06), then You → Connected → Safety.
 */
export async function walkSettings(page: Page, timeout: number, atConnected?: () => Promise<void>): Promise<{ sheet: Locator; safety: Locator; sw: Locator }> {
  const sheet = sheetOf(page);
  await expect(sheet.getByRole("button", { name: /^About/ })).toHaveAccessibleName(/Cindro Core/, { timeout });
  await expect(sheet.getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/use this computer|needs? a look/, { timeout });
  await expect(sheet.getByRole("region", { name: "You" })).toBeVisible();
  await sheet.getByRole("button", { name: /^Connected/ }).click();
  await expect(sheet.getByRole("region", { name: "Connected" })).toBeVisible();
  await atConnected?.();
  await sheet.getByRole("button", { name: /^Safety/ }).click();
  const safety = sheet.getByRole("region", { name: "Safety" });
  const sw = safety.getByRole("switch", { name: SWITCH });
  await expect(sw).toHaveAttribute("aria-checked", "false", { timeout });
  await sw.click();
  await expect(safety.getByText("Waiting for your phone")).toBeVisible({ timeout });
  return { sheet, safety, sw };
}
