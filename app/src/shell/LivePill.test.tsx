/**
 * F09 review: the live pill's countdown starts from the time it is shown, never from when the
 * pill mounted (which once read "Reconnecting in 3600 s").
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";

afterEach(() => { vi.useRealTimers(); });

describe("LivePill", () => {
  it("counts down from now when the link drops long after the pill mounted", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
    const c = new FakeCore();
    c.handle("ping", () => ({ pong: true }));
    c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
    c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
    const link = new FakeLink(c, { outbox: memoryStore() });
    render(<App link={link} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
    const pill = await screen.findByRole("status", { name: "Connection" });
    await waitFor(() => { expect(pill).toHaveTextContent("Connected"); });
    vi.setSystemTime(1_000_000 + 3_600_000);
    act(() => { c.drop(); });
    expect(pill).toHaveTextContent(/Reconnecting in ([1-9]|[1-5]\d) s|Reconnecting…/);
    expect(pill).not.toHaveTextContent(/\d{3,} s/);
  });
});
