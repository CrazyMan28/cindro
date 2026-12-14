/** P08: approving a bot's skill proposal changes skills, and Core sends no skill event. */
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import "../protocol/contractA/methods";
import type { Proposal } from "../protocol/contractA/methods/inbox";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";
import { AppProvider } from "./AppProvider";
import { useReviewAct } from "./inbox";
import { useSkills } from "./skills";

function core() {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("skills.list", () => ({ skills: [] }));
  c.handle("review.approve", () => ({ ok: true }));
  return c;
}

const proposal = (payload: Record<string, unknown>, kind = "skill"): Proposal => ({ id: 7, kind, by: "forge", session_id: "s_forge", payload, state: "pending", created: 1 });

describe("approving a review", () => {
  it("a skill proposal reads the skills list again once Core applied it", async () => {
    const c = core();
    const link = new FakeLink(c, { outbox: memoryStore() });
    const wrapper = ({ children }: { children: ReactNode }) => <AppProvider link={link}>{children}</AppProvider>;
    const { result } = renderHook(() => ({ act: useReviewAct(), skills: useSkills() }), { wrapper });
    await waitFor(() => { expect(result.current.skills.loaded).toBe(true); });
    const before = c.seen("skills.list").length;
    act(() => { result.current.act.answer(proposal({ _method: "skills.create", name: "standup", description: "x", body: "y" }), true); });
    await waitFor(() => { expect(c.seen("review.approve")).toHaveLength(1); });
    await waitFor(() => { expect(c.seen("skills.list").length).toBeGreaterThan(before); });
  });
});
