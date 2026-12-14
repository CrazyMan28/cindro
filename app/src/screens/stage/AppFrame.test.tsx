/**
 * L03 red team: a bot's app runs in a frame that can't reach Cindro (PLAN L03 build notes): an
 * opaque origin (no allow-same-origin), no permissions, no referrer, and only the frame's own
 * ready/resize messages are read.
 */
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppFrame } from "./AppFrame";

/** The test DOM loads no cindro-app:// page, so the frame gets a stand-in window. */
function frameWindow(f: HTMLIFrameElement) {
  const post = vi.fn();
  const own = { postMessage: post } as unknown as Window;
  Object.defineProperty(f, "contentWindow", { configurable: true, get: () => own });
  return { own, post };
}

describe("AppFrame", () => {
  it("is sandboxed with scripts and forms only, no permissions, no referrer", () => {
    render(<AppFrame botId="forge" name="Forge" theme="dark" />);
    const f = screen.getByTitle("Forge's app");
    expect(f.tagName).toBe("IFRAME");
    expect(f).toHaveAttribute("src", "cindro-app://forge/");
    expect(f.getAttribute("sandbox")?.split(" ").sort()).toEqual(["allow-forms", "allow-scripts"]);
    expect(f).toHaveAttribute("allow", "");
    expect(f).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(f).not.toHaveAttribute("name");
  });

  it("an odd bot id gets no frame", () => {
    render(<AppFrame botId="../x" name="X" theme="dark" />);
    expect(screen.queryByTitle("X's app")).toBeNull();
  });

  it("reads a resize from its own frame only", () => {
    render(<AppFrame botId="forge" name="Forge" theme="dark" />);
    const f = screen.getByTitle<HTMLIFrameElement>("Forge's app");
    const { own } = frameWindow(f);
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "resize", height: 333 }, source: window })); });
    expect(f.style.height).not.toBe("333px");
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "resize", height: 333 }, source: own })); });
    expect(f.style.height).toBe("333px");
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "resize", height: 99_999 }, source: own })); });
    expect(f.style.height).toBe("333px");
  });

  it("tells the app the theme when it's ready, to any origin but with nothing else", () => {
    render(<AppFrame botId="forge" name="Forge" theme="light" />);
    const f = screen.getByTitle<HTMLIFrameElement>("Forge's app");
    const { own, post } = frameWindow(f);
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "ready" }, source: own })); });
    expect(post).toHaveBeenCalledWith({ v: 1, type: "theme", theme: "light" }, "*");
  });
});
