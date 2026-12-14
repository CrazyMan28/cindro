/** L01: the Stage's schemas keep what the app shows and drop host internals. */
import { describe, expect, it } from "vitest";
import { sessionCreate } from "./composer";
import { takeover } from "./desktop";

describe("desktop.takeover.status", () => {
  it("keeps whether the window holding the controls is still connected (a lease can outlive it)", () => {
    expect(takeover.parse({ user_control: true, held_by_you: false, controller_connected: false, location: "x", diagnostic: "SECRET" })).toMatchObject({ controller_connected: false });
    expect(takeover.parse({ user_control: true, controller_connected: true })).toMatchObject({ controller_connected: true });
    expect(takeover.parse({})).not.toHaveProperty("diagnostic");
  });
});

describe("session.create", () => {
  it("keeps the session and never Core's agent_desktop block (mcp_url, swaysock, pids)", () => {
    const r = sessionCreate.result.parse({ session_id: "s1", agent_desktop: { mcp_url: "http://127.0.0.1:9/SECRET", swaysock: "/run/SECRET", pids: [1] } });
    expect(r).toEqual({ session_id: "s1" });
  });
});
