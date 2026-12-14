/**
 * PrefsSync (P01 review): Core's look prefs reach <html>, but a real `?theme=` at launch wins for
 * that page, a bad one blocks nothing, a `data-motion` set by someone else (the reduced-motion
 * launch flag, a test) is left alone, and the applied theme is remembered on this device so the
 * next launch starts in it (no dark frame for a light user).
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../app";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";
import { THEME_KEY } from "../design/applyTheme";

type Obj = Record<string, unknown>;

function core(prefs: Obj) {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("ui.prefs.get", () => ({ detail: "simple", screens: {}, pins: [], rev: 1, ...prefs }));
  return c;
}

const open = (c: FakeCore) => {
  render(<App link={new FakeLink(c, { outbox: memoryStore() })} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
};

const root = () => document.documentElement;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  window.history.replaceState({}, "", "/");
  delete root().dataset.theme;
  delete root().dataset.motion;
  delete root().dataset.motionBy;
});

describe("PrefsSync", () => {
  it("applies Core's theme and remembers it on this device for the next launch", async () => {
    open(core({ theme: "light", motion: "full" }));
    await waitFor(() => {
      expect(root().dataset.theme).toBe("light");
    });
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
  });

  it("a real ?theme= at launch wins over Core's theme", async () => {
    window.history.replaceState({}, "", "/home?theme=light");
    root().dataset.theme = "light";
    const c = core({ theme: "dark", motion: "full" });
    open(c);
    await waitFor(() => {
      expect(c.seen("ui.prefs.get").length).toBeGreaterThan(0);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(root().dataset.theme).toBe("light");
  });

  it("a bad ?theme= does not block Core's theme", async () => {
    window.history.replaceState({}, "", "/home?theme=foo");
    open(core({ theme: "light", motion: "full" }));
    await waitFor(() => {
      expect(root().dataset.theme).toBe("light");
    });
  });

  it("leaves a data-motion it did not set", async () => {
    root().dataset.motion = "reduced";
    const c = core({ theme: "dark", motion: "full" });
    open(c);
    await waitFor(() => {
      expect(c.seen("ui.prefs.get").length).toBeGreaterThan(0);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(root().dataset.motion).toBe("reduced");
  });

  it("Core's reduced motion does not take over a data-motion someone else set", async () => {
    root().dataset.motion = "reduced";
    const c = core({ theme: "dark", motion: "reduced" });
    open(c);
    await waitFor(() => {
      expect(c.seen("ui.prefs.get").length).toBeGreaterThan(0);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(root().dataset.motionBy).toBeUndefined();
  });
});
