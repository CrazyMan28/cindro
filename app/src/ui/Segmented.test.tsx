/**
 * Segmented (P01 review): one radio group, one tab stop. By default the arrow keys move the choice
 * and the focus together and wrap (WAI-ARIA radio group). With `commit="explicit"`, for choices
 * that change things on Core, the arrows move focus only and Space or Enter picks. The chosen
 * segment stands out from its track by at least 3:1 in both themes (WCAG 1.4.11). P02 review
 * M5/B4: Enter or Space picks on the key itself; `disabled` stops a second change while one is on
 * its way; a pending choice is marked, never checked.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { contrast } from "../design/contrast";
import { tokens } from "../design/tokens";
import { Segmented } from "./Segmented";
import { SEGMENT_COLORS } from "./segmentColors";

const OPTS = [
  { id: "a", label: "Alpha" },
  { id: "b", label: "Beta" },
  { id: "c", label: "Gamma" },
] as const;

const radios = () => screen.getAllByRole("radio");
const tabStops = () => radios().filter((r) => r.tabIndex === 0);

describe("Segmented", () => {
  it("has one tab stop: the chosen segment, or the first when none is chosen", () => {
    const { rerender } = render(<Segmented label="Pick" options={OPTS} value="b" onChange={vi.fn()} />);
    expect(tabStops()).toEqual([screen.getByRole("radio", { name: "Beta" })]);
    rerender(<Segmented label="Pick" options={OPTS} value={undefined} onChange={vi.fn()} />);
    expect(tabStops()).toEqual([screen.getByRole("radio", { name: "Alpha" })]);
  });

  it("arrow keys move the choice and the focus together, and wrap", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTS} value="c" onChange={fn} />);
    const gamma = screen.getByRole("radio", { name: "Gamma" });
    gamma.focus();
    fireEvent.keyDown(gamma, { key: "ArrowRight" });
    expect(fn).toHaveBeenLastCalledWith("a");
    expect(screen.getByRole("radio", { name: "Alpha" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), { key: "ArrowUp" });
    expect(fn).toHaveBeenLastCalledWith("c");
    expect(gamma).toHaveFocus();
  });

  it("explicit: arrows move focus only; Enter or Space (a click) picks", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTS} value="a" onChange={fn} commit="explicit" />);
    const alpha = screen.getByRole("radio", { name: "Alpha" });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("radio", { name: "Beta" }), { key: "ArrowRight" });
    const gamma = screen.getByRole("radio", { name: "Gamma" });
    expect(gamma).toHaveFocus();
    expect(fn).not.toHaveBeenCalled();
    expect(tabStops()).toEqual([gamma]);
    fireEvent.click(gamma);
    expect(fn).toHaveBeenCalledWith("c");
  });

  it("clicking the chosen segment again changes nothing (explicit)", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTS} value="a" onChange={fn} commit="explicit" />);
    fireEvent.click(screen.getByRole("radio", { name: "Alpha" }));
    expect(fn).not.toHaveBeenCalled();
  });

  it("Home and End jump to the ends", () => {
    const fn = vi.fn();
    render(<Segmented label="Pick" options={OPTS} value="b" onChange={fn} />);
    const beta = screen.getByRole("radio", { name: "Beta" });
    fireEvent.keyDown(beta, { key: "End" });
    expect(fn).toHaveBeenLastCalledWith("c");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Gamma" }), { key: "Home" });
    expect(fn).toHaveBeenLastCalledWith("a");
  });

  it("is named by a visible label when given its id", () => {
    render(
      <>
        <span id="lbl">Theme</span>
        <Segmented labelledBy="lbl" options={OPTS} value="a" onChange={vi.fn()} />
      </>,
    );
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
  });

  it("the chosen segment stands out from the track by at least 3:1, dark and light", () => {
    for (const theme of ["dark", "light"] as const) {
      const c = theme === "dark" ? tokens.color : tokens.light;
      const fill = c[SEGMENT_COLORS.chosen];
      const track = c[SEGMENT_COLORS.track];
      const text = c[SEGMENT_COLORS.chosenText];
      expect(contrast(fill, track), theme).toBeGreaterThanOrEqual(3);
      expect(contrast(text, fill), theme).toBeGreaterThanOrEqual(4.5);
    }
  });

  describe("P02 review", () => {
    it("arrows choose as they move by default", () => {
      const fn = vi.fn();
      render(<Segmented label="Pick" options={OPTS} value="a" onChange={fn} />);
      fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), { key: "ArrowRight" });
      expect(fn).toHaveBeenCalledWith("b");
      expect(screen.getByRole("radio", { name: "Beta" })).toHaveFocus();
    });

    it("explicit (manual activation): arrows only move the focus; Enter or Space chooses", () => {
      const fn = vi.fn();
      render(<Segmented label="Pick" options={OPTS} value="a" onChange={fn} commit="explicit" />);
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
      render(<Segmented label="Pick" options={OPTS} value="a" onChange={fn} commit="explicit" disabled />);
      fireEvent.click(screen.getByRole("radio", { name: "Beta" }));
      expect(fn).not.toHaveBeenCalled();
      expect(screen.getByRole("radio", { name: "Beta" })).toBeDisabled();
    });

    it("a pending choice is marked, and is not the checked one", () => {
      render(<Segmented label="Pick" options={OPTS} value="a" onChange={() => undefined} pending="c" />);
      expect(screen.getByRole("radio", { name: "Gamma" })).toHaveAttribute("data-pending", "true");
      expect(screen.getByRole("radio", { name: "Gamma" })).toHaveAttribute("aria-checked", "false");
    });
  });
});
