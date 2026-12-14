/**
 * S07 ActivityLine: a timed line keeps its timer when it is too long for its place (the words
 * take the ellipsis, the time never does), and a screen reader hears the line once, whole.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActivityLine } from "./ActivityLine";

describe("ActivityLine", () => {
  it("draws the words and the time apart, so only the words are cut", () => {
    const { container } = render(<ActivityLine text="Renaming IMG_20190714_183245_HDR_BURST_COVER.jpg · 0:42" />);
    expect(container.querySelector('[data-part="words"]')).toHaveTextContent(/^Renaming IMG_20190714_183245_HDR_BURST_COVER\.jpg$/);
    expect(container.querySelector('[data-part="time"]')).toHaveTextContent("0:42");
    expect(screen.getByText("Renaming IMG_20190714_183245_HDR_BURST_COVER.jpg · 0:42")).toBeInTheDocument();
  });

  it("a line with no timer is all words", () => {
    const { container } = render(<ActivityLine text="Delete the build folder?" needsYou />);
    expect(container.querySelector('[data-part="time"]')).toBeNull();
    expect(container.querySelector('[data-part="words"]')).toHaveTextContent("Delete the build folder?");
  });

  it("with spoken words, only those are read", () => {
    const { container } = render(<ActivityLine text="Still working · 0:45" spoken="Still working" />);
    expect(container.querySelector('[data-part="time"]')).toHaveTextContent("0:45");
    expect(screen.getByText("Still working", { selector: "span:not([aria-hidden])" })).toBeInTheDocument();
  });
});
