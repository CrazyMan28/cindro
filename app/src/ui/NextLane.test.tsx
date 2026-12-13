import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NextLane } from "./NextLane";

describe("NextLane", () => {
  it("lists steps with done / now / next, the current one marked", () => {
    const fix = vi.fn();
    render(
      <NextLane
        label="Pair your phone"
        steps={[
          { id: "a", label: "Install the app", state: "done" },
          { id: "b", label: "Scan the code", state: "current", fix: { label: "Show a new code", onClick: fix } },
          { id: "c", label: "Try a fingerprint", state: "next" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Pair your phone" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("✓");
    expect(items[0]).toHaveTextContent("Done: Install the app");
    expect(items[1]).toHaveAttribute("aria-current", "step");
    expect(items[1]).toHaveTextContent("●");
    // "◌" is not in the bundled Inter subset: the next step's ring is drawn in CSS, not a glyph.
    expect(items[2]).not.toHaveTextContent("◌");
    const ring = items[2]?.querySelector('[aria-hidden="true"]');
    expect(ring).toHaveTextContent(/^$/);
    expect(ring?.getAttribute("class")).not.toBe(items[0]?.querySelector('[aria-hidden="true"]')?.getAttribute("class"));
    expect(items[2]).toHaveTextContent("Next: Try a fingerprint");
    fireEvent.click(within(items[1] as HTMLElement).getByRole("button", { name: "Show a new code" }));
    expect(fix).toHaveBeenCalledTimes(1);
  });
});
