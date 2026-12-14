/**
 * P02 live: the How it works methods the review fixes rely on, against a real jarvisd through the
 * app's own schemas. An order edited with its whole stored body keeps what the form doesn't show
 * (label, mode, agent, trusted logins, runs a day); a profile saved with its stored fields keeps
 * its fallback and limits; `emergency.status` says whether STOP has paused routines. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { keptOrder, keptProfile } from "../../src/services/howitworks";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

describe("P02 review fixes against a live jarvisd", () => {
  it("emergency.status reads whether routines are paused", async () => {
    const s = await link().call("emergency.status", {});
    expect(typeof s.schedules_paused).toBe("boolean");
  });

  it("an order edited with its whole stored body keeps label, mode, agent, trusted logins and runs a day", async () => {
    const made = await link().call("proactive.orders.put", { title: "Fix ready", kind: "ready_issue", repo: "me/app", instructions: "Fix it.", every_min: 60, label: "agent-ready", mode: "plan", agent: "claude_code", trusted_logins: ["alice"], max_per_day: 1 });
    const id = made.id;
    const stored = (await link().call("proactive.orders.list", {})).orders.find((o) => o.id === id);
    if (!stored) throw new Error("order not listed");
    await link().call("proactive.orders.put", { ...keptOrder(stored), id, title: "Fix ready issues" });
    const after = (await link().call("proactive.orders.list", {})).orders.find((o) => o.id === id);
    expect(after).toMatchObject({ title: "Fix ready issues", label: "agent-ready", mode: "plan", agent: "claude_code", trusted_logins: ["alice"], max_per_day: 1 });
  });

  it("a profile saved with its stored fields keeps its fallback and limits", async () => {
    // Core takes a fallback only when that role already has a profile.
    await link().call("profile.set", { profile: { role_key: "executive", provider: "claude", model: "", effort: "" }, force: true });
    await link().call("profile.set", { profile: { role_key: "worker.default", provider: "claude", model: "", effort: "", fallback: ["executive"], concurrency: 2 }, force: true });
    const stored = (await link().call("profile.list", {})).profiles.find((p) => p.role_key === "worker.default");
    if (!stored) throw new Error("profile not listed");
    await link().call("profile.set", { profile: { ...keptProfile(stored), effort: "low" }, force: true });
    const after = (await link().call("profile.list", {})).profiles.find((p) => p.role_key === "worker.default");
    expect(after).toMatchObject({ effort: "low", fallback: ["executive"], concurrency: 2 });
  });

  it("a sorting rule is set flat (field, pattern, level) and removed", async () => {
    const r = await link().call("proactive.rules.set", { field: "sender", pattern: "bank.com", level: "alert" });
    expect(typeof r.id).toBe("number");
    const removed = await link().call("proactive.rules.remove", { id: Number(r.id) });
    expect(removed.ok).toBe(true);
  });
});
