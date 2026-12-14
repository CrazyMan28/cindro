/**
 * The face as a shared element (DESIGN §7.4 #1-#2, MOTION §3 "Face → bot page"): a bot's face
 * carries `face:<botId>`, so Motion grows the face you tapped into the chat header. Under reduced
 * motion there is no shared move: the face fades in where it lands. Motion is mocked to expose
 * the layoutId it was given. A face on its way out gives the id up, so the copy taking it over
 * never holds that exit open (a pin rolled back on Team).
 */
import { render, screen } from "@testing-library/react";
import { createElement, forwardRef, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const reduced = vi.hoisted(() => ({ on: false }));
const presence = vi.hoisted(() => ({ present: true }));

vi.mock("motion/react", () => {
  const motionOnly = new Set(["initial", "animate", "exit", "transition", "layout"]);
  const tag = (name: string) =>
    forwardRef<HTMLElement, Record<string, unknown> & { children?: ReactNode }>(function MotionTag({ layoutId, ...props }, ref) {
      const rest = Object.fromEntries(Object.entries(props).filter(([k]) => !motionOnly.has(k)));
      return createElement(name, { ...rest, ref, "data-layout-id": layoutId, "data-initial": JSON.stringify(props.initial ?? null) });
    });
  return { motion: new Proxy({}, { get: (_t, name: string) => tag(name) }), useIsPresent: () => presence.present };
});
vi.mock("../shell/useReducedMotion", () => ({ useReducedMotion: () => reduced.on }));

const { SharedFace } = await import("./SharedFace");

afterEach(() => {
  reduced.on = false;
  presence.present = true;
});

describe("SharedFace", () => {
  it("gives the face its shared-element id, face:<botId>", () => {
    render(<SharedFace botId="forge"><span>face</span></SharedFace>);
    const el = screen.getByText("face").parentElement;
    expect(el).toHaveAttribute("data-layout-id", "face:forge");
    expect(el).toHaveAttribute("data-shared", "face:forge");
  });

  it("with no shared id (another copy of this face carries it), it is a plain box", () => {
    render(<SharedFace botId="forge" shared={false}><span>face</span></SharedFace>);
    const el = screen.getByText("face").parentElement;
    expect(el).not.toHaveAttribute("data-layout-id");
    expect(el).not.toHaveAttribute("data-shared");
  });

  it("under reduced motion it fades in where it lands, with no shared move", () => {
    reduced.on = true;
    render(<SharedFace botId="forge"><span>face</span></SharedFace>);
    const el = screen.getByText("face").parentElement;
    expect(el).not.toHaveAttribute("data-layout-id");
    expect(el).toHaveAttribute("data-initial", JSON.stringify({ opacity: 0 }));
  });

  it("on its way out (an exit under AnimatePresence) it gives the shared id up at once", () => {
    presence.present = false;
    render(<SharedFace botId="forge"><span>face</span></SharedFace>);
    const el = screen.getByText("face").parentElement;
    expect(el).not.toHaveAttribute("data-layout-id");
    expect(el).not.toHaveAttribute("data-shared");
  });
});
