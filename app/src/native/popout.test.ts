/** L03: the pop-out window is opened by Rust (`popout_open`), never by the page (PLAN L03 build notes). */
import { describe, expect, it, vi } from "vitest";
import { tauriPopout } from "./popout";

describe("tauriPopout", () => {
  it("asks Rust to open the card's window", async () => {
    const invoke = vi.fn(() => Promise.resolve(null));
    const p = tauriPopout({ invoke, listen: vi.fn() });
    await expect(p.open({ sessionId: "s1", cardId: "widget_a", title: "CPU" })).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("popout_open", { sessionId: "s1", cardId: "widget_a", title: "CPU" });
  });

  it("a refusal is false, not a throw", async () => {
    const p = tauriPopout({ invoke: vi.fn(() => Promise.reject(new Error("bad id"))), listen: vi.fn() });
    await expect(p.open({ sessionId: "s1", cardId: "x y", title: "" })).resolves.toBe(false);
  });
});
