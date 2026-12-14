/**
 * The segmented choice (P01, P02 review M5/B4): by default arrows move the choice with the focus;
 * `manual` (for a choice that changes Core at once) moves only the focus, and Enter or Space
 * chooses. `disabled` stops a second change while one is on its way.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Segmented } from "./Segmented";

const OPTIONS = [
  { id: "a", label: "Alpha" },
  { id: "b", label: "Beta" },
  { id: "c", label: "Gamma" },
] as const;

describe("Segmented", () => {
  it("arrows choose as they move by default", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTIONS} value="a" onChange={fn} />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), { key: "ArrowRight" });
    expect(fn).toHaveBeenCalledWith("b");
    expect(screen.getByRole("radio", { name: "Beta" })).toHaveFocus();
  });

  it("manual: arrows only move the focus; Enter or Space chooses", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTIONS} value="a" onChange={fn} manual />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("radio", { name: "Beta" }), { key: "ArrowRight" });
    expect(fn).not.toHaveBeenCalled();
    const gamma = screen.getByRole("radio", { name: "Gamma" });
    expect(gamma).toHaveFocus();
    fireEvent.keyDown(gamma, { key: "Enter" });
    expect(fn).toHaveBeenCalledWith("c");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Beta" }), { key: " " });
    expect(fn).toHaveBeenLastCalledWith("b");
  });

  it("disabled: nothing is chosen while a change is on its way", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTIONS} value="a" onChange={fn} manual disabled />);
    fireEvent.click(screen.getByRole("radio", { name: "Beta" }));
    expect(fn).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: "Beta" })).toBeDisabled();
  });

  it("a pending choice is marked, and is not the checked one", () => {
    render(<Segmented label="Pick" options={OPTIONS} value="a" onChange={() => undefined} pending="c" />);
    expect(screen.getByRole("radio", { name: "Gamma" })).toHaveAttribute("data-pending", "true");
    expect(screen.getByRole("radio", { name: "Gamma" })).toHaveAttribute("aria-checked", "false");
  });
});
