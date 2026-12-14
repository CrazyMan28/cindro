/**
 * F09 review: the services are made without side effects, so StrictMode's double render leaks
 * nothing, and unmounting the app stops saving the Query cache.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";

const live = { savers: 0 };
vi.mock("../query/persist", async (orig) => {
  const real = await orig<typeof import("../query/persist")>();
  return {
    ...real,
    persistQueryCache: (...args: Parameters<typeof real.persistQueryCache>) => {
      const stop = real.persistQueryCache(...args);
      live.savers++;
      let stopped = false;
      return () => {
        if (!stopped) live.savers--;
        stopped = true;
        stop();
      };
    },
  };
});

const { App } = await import("../app");

function core() {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  for (const [m, r] of [["bots.list", { bots: [] }], ["jobs.list", { jobs: [] }], ["approval.pending", { approvals: [] }], ["question.list", { questions: [] }], ["phone.calls.list", { live: [] }]] as const) c.handle(m, () => r);
  return c;
}

describe("AppProvider under StrictMode", () => {
  it("one cache saver runs while mounted, none after unmount", async () => {
    const c = core();
    const link = new FakeLink(c, { outbox: memoryStore() });
    const view = render(
      <StrictMode>
        <App link={link} history={createMemoryHistory({ initialEntries: ["/home"] })} />
      </StrictMode>,
    );
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    expect(live.savers).toBe(1);
    view.unmount();
    expect(live.savers).toBe(0);
  });

  it("seeds each list once per connect even with StrictMode's double effects", async () => {
    const c = core();
    const link = new FakeLink(c, { outbox: memoryStore() });
    render(
      <StrictMode>
        <App link={link} history={createMemoryHistory({ initialEntries: ["/home"] })} />
      </StrictMode>,
    );
    await waitFor(() => { expect(c.seen("phone.calls.list")).toHaveLength(1); });
    for (const m of ["bots.list", "jobs.list", "approval.pending", "question.list"]) expect(c.seen(m), m).toHaveLength(1);
  });
});
