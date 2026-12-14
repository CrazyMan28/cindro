import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntentChip } from "./IntentChip";

describe("IntentChip", () => {
  it("is a ghost chip that opens its card on tap, and shows the Tab key that opens it (not ↵, which sends)", () => {
    const fn = vi.fn();
    render(<IntentChip label="Open phone setup card" onOpen={fn} />);
    const chip = screen.getByRole("button", { name: "Open phone setup card" });
    expect(chip).toHaveTextContent("Tab");
    expect(chip).not.toHaveTextContent("↵");
    fireEvent.click(chip);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("opens on Tab", () => {
    const fn = vi.fn();
    render(<IntentChip label="Open phone setup card" onOpen={fn} />);
    const chip = screen.getByRole("button", { name: "Open phone setup card" });
    const ev = fireEvent.keyDown(chip, { key: "Tab" });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(ev).toBe(false); // default prevented: Tab opens, it does not move focus
  });

  it("leaves Shift+Tab alone", () => {
    const fn = vi.fn();
    render(<IntentChip label="Open phone setup card" onOpen={fn} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Open phone setup card" }), { key: "Tab", shiftKey: true });
    expect(fn).not.toHaveBeenCalled();
  });
});
