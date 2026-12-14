/**
 * The Toaster (BRIEF §4, P02 review): one live region that is always there, so a screen reader
 * hears each toast that is put into it; each toast is still a status named by its words, with
 * its Undo inside; and a toast never sits on the chat's composer.
 */
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createServices, ServicesContext } from "../services/services";
import { Toaster } from "./Toaster";

function mount(extra?: React.ReactNode) {
  const services = createServices(null);
  render(
    <ServicesContext.Provider value={services}>
      {extra}
      <Toaster />
    </ServicesContext.Provider>,
  );
  return services;
}

afterEach(() => {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
});

describe("Toaster", () => {
  it("keeps one polite live region mounted, even with no toast", () => {
    mount();
    const region = screen.getByTestId("toasts");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region.children).toHaveLength(0);
  });

  it("puts a new toast into that region, as a status named by its words, with its Undo inside", () => {
    const services = mount();
    const region = screen.getByTestId("toasts");
    act(() => { services.toasts.getState().show("Removed Check CI.", { label: "Undo", run: () => undefined }); });
    const toast = within(region).getByRole("status", { name: "Removed Check CI." });
    expect(within(toast).getByRole("button", { name: "Undo" })).toBeInTheDocument();
    // The region announces; the toast itself is not a second live region.
    expect(toast).toHaveAttribute("aria-live", "off");
    expect(toast).not.toHaveAttribute("aria-label");
  });

  it("sits above the chat's composer when one is on screen", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    const services = mount(<div data-dock="composer" />);
    const dock = document.querySelector<HTMLElement>("[data-dock='composer']");
    if (!dock) throw new Error("no dock");
    dock.getBoundingClientRect = () => ({ top: 680, bottom: 790, left: 0, right: 600, width: 600, height: 110, x: 0, y: 680, toJSON: () => ({}) });
    act(() => { services.toasts.getState().show("Saved."); });
    const region = screen.getByTestId("toasts");
    // 800 - 680 = 120 px of composer and margin under the toasts.
    expect(region.style.bottom).toMatch(/^calc\(120px \+ /);
  });
});
