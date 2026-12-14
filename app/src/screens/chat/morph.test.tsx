/**
 * The reply chip → bubble morph (S04, MOTION §3): the chip and your pending bubble carry the same
 * shared-element id, so Motion moves one into the other; under reduced motion the bubble fades
 * in instead (no shared move). Motion is mocked to expose the layoutId it was given.
 */
import { render, screen } from "@testing-library/react";
import { createElement, forwardRef, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bubble } from "../../services/composer";

const reduced = vi.hoisted(() => ({ on: false }));

vi.mock("motion/react", () => {
  const motionOnly = new Set(["initial", "animate", "exit", "transition", "layout"]);
  const tag = (name: string) =>
    forwardRef<HTMLElement, Record<string, unknown> & { children?: ReactNode }>(function MotionTag({ layoutId, ...props }, ref) {
      const rest = Object.fromEntries(Object.entries(props).filter(([k]) => !motionOnly.has(k)));
      return createElement(name, { ...rest, ref, "data-layout-id": layoutId });
    });
  return {
    motion: new Proxy({}, { get: (_t, name: string) => tag(name) }),
    AnimatePresence: ({ children }: { children?: ReactNode }) => children,
  };
});
vi.mock("../../shell/useReducedMotion", () => ({ useReducedMotion: () => reduced.on }));

const { ReplyChips } = await import("./ReplyChips");
const { PendingBubble } = await import("./Message");

afterEach(() => { reduced.on = false; });

/** A reply chip's bubble on its way (S05: PendingBubble takes the outbox's Bubble). */
const chipBubble = (text: string): Bubble => ({ key: "k1", text, images: [], status: "sending", fromChip: true, note: true, retry: () => undefined, remove: () => undefined });

describe("reply chip → your bubble", () => {
  it("the chip and the pending bubble share one layoutId", () => {
    render(<ReplyChips chips={["Yes", "Not yet"]} shown onPick={() => undefined} />);
    expect(screen.getByRole("button", { name: "Yes" })).toHaveAttribute("data-layout-id", "reply:Yes");
    render(<PendingBubble bubble={chipBubble("Yes")} />);
    const bubble = screen.getByText("Yes", { selector: "[data-layout-id]:not(button)" });
    expect(bubble).toHaveAttribute("data-layout-id", "reply:Yes");
    expect(screen.getByText("Sending…")).toBeInTheDocument();
  });

  it("under reduced motion the bubble fades in, with no shared move", () => {
    reduced.on = true;
    render(<PendingBubble bubble={chipBubble("Yes")} />);
    expect(screen.getByText("Yes")).not.toHaveAttribute("data-layout-id");
  });
});
