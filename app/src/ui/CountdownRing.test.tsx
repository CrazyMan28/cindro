import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CountdownRing } from "./CountdownRing";

const offset = (el: HTMLElement) => Number(el.querySelector("circle[stroke-dashoffset]")?.getAttribute("stroke-dashoffset"));
const round = (el: HTMLElement) => Number(el.querySelector("circle[stroke-dasharray]")?.getAttribute("stroke-dasharray"));

afterEach(() => {
  delete document.documentElement.dataset.motion;
});

describe("CountdownRing", () => {
  it("the ring's left part tracks the time left", () => {
    const { container, rerender } = render(<CountdownRing left={300} total={300}>5:00</CountdownRing>);
    const el = container.firstElementChild as HTMLElement;
    expect(offset(el)).toBeCloseTo(0);
    rerender(<CountdownRing left={150} total={300}>2:30</CountdownRing>);
    expect(offset(el)).toBeCloseTo(round(el) / 2);
    rerender(<CountdownRing left={0} total={300}>0:00</CountdownRing>);
    expect(offset(el)).toBeCloseTo(round(el));
  });

  it("turns to needs-you under a minute", () => {
    const { container, rerender } = render(<CountdownRing left={61} total={300}>1:01</CountdownRing>);
    const el = container.firstElementChild as HTMLElement;
    expect(el).toHaveAttribute("data-tone", "live");
    rerender(<CountdownRing left={59} total={300}>0:59</CountdownRing>);
    expect(el).toHaveAttribute("data-tone", "needsYou");
  });

  it("holds still under reduced motion (it still counts: it is progress)", () => {
    document.documentElement.dataset.motion = "reduced";
    const { container } = render(<CountdownRing left={120} total={300}>2:00</CountdownRing>);
    const el = container.firstElementChild as HTMLElement;
    expect(el).toHaveAttribute("data-still", "true");
    expect(el).toHaveTextContent("2:00");
  });

  it("a fixed tone wins (S11's sign-in ring stays terracotta)", () => {
    const { container } = render(<CountdownRing left={800} total={900} tone="needsYou">x</CountdownRing>);
    expect(container.firstElementChild).toHaveAttribute("data-tone", "needsYou");
  });
});
