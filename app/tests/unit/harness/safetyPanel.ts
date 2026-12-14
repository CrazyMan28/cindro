/**
 * Finding a Safety section in a flow test (P06): some sit under More, the ladder is always open,
 * the Safety check is a strip (See all shows every problem), the rest open with their Open
 * button. Opening an open section does nothing.
 */
import { fireEvent, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The section named `name`, not opened: More first when it's folded there. */
export async function section(panel: HTMLElement, name: string): Promise<HTMLElement> {
  await within(panel).findByRole("region", { name: "Safety check" });
  const r = within(panel).queryByRole("region", { name });
  if (r) return r;
  const more = await within(panel).findByRole("button", { name: /^More/ });
  if (more.getAttribute("aria-expanded") !== "true") fireEvent.click(more);
  return within(panel).findByRole("region", { name });
}

/** The section named `name`, opened: More first when it's folded there, then See all or its Open button. */
export async function open(panel: HTMLElement, name: string): Promise<HTMLElement> {
  const region = await section(panel, name);
  const toggle = new RegExp(`^(Open|Close) ${escape(name)}$`);
  // Loaded: its Open, its ladder, or (the Safety check) its strip or its one line.
  await waitFor(() => {
    const loaded =
      within(region).queryByRole("button", { name: toggle }) ??
      within(region).queryByRole("radiogroup") ??
      region.querySelector("[data-severity]") ??
      (region.textContent.trim() !== name && !within(region).queryByRole("status", { name: /Loading/ }) ? region : null);
    expect(loaded).toBeTruthy();
  });
  const seeAll = within(region).queryByRole("button", { name: /^See all/ });
  if (seeAll && seeAll.getAttribute("aria-expanded") !== "true") fireEvent.click(seeAll);
  const openIt = within(region).queryByRole("button", { name: `Open ${name}` });
  if (openIt) fireEvent.click(openIt);
  return region;
}
