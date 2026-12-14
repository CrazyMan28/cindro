/**
 * P06 live: Settings › Safety against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). A fresh Core is Auto with no Safety reviewer and was never exposed, so a
 * mode change applies at once. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { untilEvent } from "./harness/session";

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

describe("P06 methods against a live jarvisd", () => {
  it("a fresh Core: Auto, no reviewer, and the Safety check says so", async () => {
    const mode = await link().call("policy.mode.get", {});
    expect(mode.mode).toBe("Auto");
    expect(mode.modes).toEqual(["Auto", "Run Everything", "Ask", "Read-only"]);
    expect(mode.bots.find((b) => b.id === "exec")).toBeDefined();
    const overview = await link().call("security.overview", {});
    expect(overview.operational).toBe(false);
    expect(overview.issues.map((i) => i.code)).toContain("reviewer_inactive");
    await expect(link().call("judge.status", {})).resolves.toMatchObject({ state: "unconfigured" });
  });

  it("policy.mode.set applies at once on a Core that was never exposed, and says policy.changed", async () => {
    const changed = untilEvent(link(), "policy.changed", () => true, 10_000);
    const r = await link().call("policy.mode.set", { mode: "Ask" });
    expect(r.needs_approval).not.toBe(true);
    expect(typeof r.rev).toBe("number");
    await changed;
    await expect(link().call("policy.mode.get", {})).resolves.toMatchObject({ mode: "Ask" });
    const bot = await link().call("policy.mode.set", { mode: "Read-only", bot_id: "exec" });
    expect(bot.needs_approval).not.toBe(true);
    await link().call("policy.mode.set", { mode: "inherit", bot_id: "exec" });
  });

  it("house rules, Standing OKs, restore points and incidents parse", async () => {
    const rules = await link().call("constitution.list", {});
    expect(Array.isArray(rules.rules)).toBe(true);
    const grants = await link().call("grants.list", {});
    expect(Array.isArray(grants.standing)).toBe(true);
    await expect(link().call("snapshot.list", {})).resolves.toMatchObject({ snapshots: [] });
    const inc = await link().call("incidents.list", {});
    expect(Array.isArray(inc.incidents)).toBe(true);
  });

  it("an Off switch is listed until it is cleared", async () => {
    await link().call("killswitch.set", { scope: "agent", id: "exec" });
    const on = await link().call("killswitch.list", {});
    expect(on.switches).toEqual(expect.arrayContaining([expect.objectContaining({ scope: "agent", id: "exec" })]));
    await link().call("killswitch.clear", { scope: "agent", id: "exec" });
    const off = await link().call("killswitch.list", {});
    expect(off.switches.find((s) => s.id === "exec")).toBeUndefined();
  });

  it("the activity record lists, checks out and exports inline", async () => {
    const list = await link().call("audit.list", { limit: 50 });
    expect(Array.isArray(list.entries)).toBe(true);
    const v = await link().call("audit.verify", {});
    expect(v.ok).toBe(true);
    const x = await link().call("audit.export", { inline: true });
    expect(typeof x.jsonl === "string" || typeof x.inline_error === "string").toBe(true);
  });
});
