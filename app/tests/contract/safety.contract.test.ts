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
import { allowWithPin, RECOVERY_PIN, untilEvent } from "./harness/session";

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

  // P06 review fixes: the rest of the 25 methods, against Core.
  it("constitution.preview refuses a rule with no id and checks one that has the id it will get", async () => {
    await expect(link().callRaw("constitution.preview", { rule: { text: "Never send money", category: "deny" } })).rejects.toMatchObject({ code: "bad_request" });
    const r = await link().call("constitution.preview", { rule: { id: "r-contract", text: "Never send money", category: "deny", enabled: true } });
    expect(Array.isArray(r.conflicts)).toBe(true);
    expect(r.precedence).toMatch(/Never allow/);
  });

  it("a house rule goes in whole, comes back with its scope, is removed, and an earlier version comes back", async () => {
    const rule = { id: "r-round", text: "Scout asks before emailing someone new", category: "ask" as const, enabled: true, actor: "exec", exceptions: ["replies to Dana"], expires_at: 4_102_444_800_000 };
    const set = await link().call("constitution.set", { rule });
    expect(typeof set.version).toBe("number");
    const listed = await link().call("constitution.list", {});
    const back = listed.rules.find((r) => r.id === "r-round");
    expect(back).toMatchObject({ actor: "exec", exceptions: ["replies to Dana"], expires_at: 4_102_444_800_000, category: "ask" });
    const removed = await link().call("constitution.remove", { id: "r-round" });
    expect(removed.version).toBeGreaterThan(set.version ?? 0);
    expect((await link().call("constitution.list", {})).rules.find((r) => r.id === "r-round")).toBeUndefined();
    const rolled = await link().call("constitution.rollback", { version: set.version ?? 0 });
    expect(rolled.version).toBeGreaterThan(removed.version ?? 0);
    expect((await link().call("constitution.list", {})).rules.find((r) => r.id === "r-round")).toMatchObject({ actor: "exec" });
    await link().call("constitution.remove", { id: "r-round" });
  });

  it("the Safety reviewer: no model is refused, Turn on needs a brain first, Turn off is at once", async () => {
    await expect(link().call("judge.profile.set", { selection: { provider: "codex", model: "" } })).rejects.toMatchObject({ code: "bad_request" });
    await expect(link().call("judge.promote", { mode: "evaluated" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(link().call("judge.demote", {})).resolves.toMatchObject({ ok: true });
  });

  it("revoking a bot's group adds it to revoked while its row stays; an unknown OK is refused", async () => {
    await expect(link().call("grants.revoke", { id: "none" })).rejects.toMatchObject({ code: "bad_request" });
    const r = await link().call("grants.revoke", { agent: "exec", group: "files" });
    expect(typeof r.rev).toBe("number");
    const g = await link().call("grants.list", {});
    expect(g.revoked).toContain("exec:files");
  });

  it("snapshot.restore refuses an id it doesn't have", async () => {
    await expect(link().call("snapshot.restore", { id: "bad" })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("teammates: a link is made both ways, listed, and undone; an unknown bot is refused", async () => {
    const hired = (await link().callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
    const forge = hired.bot.id;
    const scout = ((await link().callRaw("bots.hire", { bot: { name: "Scout", personality: "Finds things", voice_id: "" } })) as { bot: { id: string } }).bot.id;
    await expect(link().call("team.links.set", { a: scout, b: forge, linked: true })).resolves.toMatchObject({ ok: true });
    const listed = await link().call("team.links.list", {});
    expect(listed.links.some((l) => [l.a, l.b].sort().join() === [scout, forge].sort().join())).toBe(true);
    await expect(link().call("team.links.set", { a: forge, b: scout, linked: false })).resolves.toMatchObject({ ok: true });
    expect((await link().call("team.links.list", {})).links).toEqual([]);
    await expect(link().call("team.links.set", { a: scout, b: "nobody", linked: true })).rejects.toMatchObject({ code: "not_found" });
  });

  it("once the computer was exposed, a mode change waits for an OK, then applies", async () => {
    await link().callRaw("recovery_pin.set", { pin: RECOVERY_PIN });
    const expose = (await link().callRaw("settings.set", { patch: { let_jarvis_use_computer: true } })) as { approval_id?: string };
    if (expose.approval_id) await allowWithPin(link(), expose.approval_id);
    const r = await link().call("policy.mode.set", { mode: "Read-only" });
    expect(r.needs_approval).not.toBe(true);
    const held = await link().call("policy.mode.set", { mode: "Ask" });
    expect(held).toMatchObject({ needs_approval: true, state: "awaiting_authorization" });
    expect(held.approval_id).toMatch(/\S/);
    const applied = untilEvent(link(), "security.configuration_applied", (d) => (d as { approval_id?: string }).approval_id === held.approval_id, 10_000);
    await allowWithPin(link(), held.approval_id ?? "");
    await expect(applied).resolves.toMatchObject({ ok: true });
    await expect(link().call("policy.mode.get", {})).resolves.toMatchObject({ mode: "Ask" });
  });
});
