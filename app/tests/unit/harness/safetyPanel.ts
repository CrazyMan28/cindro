/**
 * Finding a Safety section in a flow test (P06): some sit under More, the ladder is always open,
 * the rest open with their Open button. Opening an open section does nothing.
 */
import { fireEvent, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The section named `name`, opened: More first when it's folded there, then its Open button. */
export async function open(panel: HTMLElement, name: string): Promise<HTMLElement> {
  let r = within(panel).queryByRole("region", { name });
  if (!r) {
    const more = await within(panel).findByRole("button", { name: /^More/ });
    if (more.getAttribute("aria-expanded") !== "true") fireEvent.click(more);
    r = await within(panel).findByRole("region", { name });
  }
  const region = r;
  const toggle = new RegExp(`^(Open|Close) ${escape(name)}$`);
  await waitFor(() => {
    expect(within(region).queryByRole("button", { name: toggle }) ?? within(region).queryByRole("radiogroup")).toBeTruthy();
  });
  const openIt = within(region).queryByRole("button", { name: `Open ${name}` });
  if (openIt) fireEvent.click(openIt);
  return region;
}
