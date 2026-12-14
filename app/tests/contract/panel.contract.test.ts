/**
 * S08 live: the bot panel's methods against a real jarvisd through the app's own schemas
 * (WsLink.call parses every answer). Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;
let forge = "";

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  forge = hired.bot.id;
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe("S08 methods against a live jarvisd", () => {
  it("bots.panel reads the whole panel; a hidden suggestion is ok", async () => {
    const p = await link().call("bots.panel", { id: forge });
    expect(p.bot).toMatchObject({ id: forge, name: "Forge" });
    expect(["none", "awake"]).toContain(p.computer.state);
    expect(Array.isArray(p.suggestions)).toBe(true);
    expect(typeof p.voice_brain.model).toBe("string");
    await expect(link().call("bots.suggestion.hide", { id: forge, suggestion_id: "nothing" })).resolves.toMatchObject({ ok: true });
  });

  it("notes: put, edit, list, refuse a credential, remove once, each with notes.changed", async () => {
    const changed = untilEvent(link(), "notes.changed", () => true, 10_000);
    const { id } = await link().call("notes.put", { title: "Groceries", body: "milk" });
    await changed;
    const edited = untilEvent(link(), "notes.changed", () => true, 10_000);
    await link().call("notes.put", { id, title: "Groceries", body: "milk, eggs" });
    await edited;
    const list = await link().call("notes.list", {});
    expect(list.notes.find((n) => n.id === id)).toMatchObject({ title: "Groceries", body: "milk, eggs" });
    expect(await codeOf(link().call("notes.put", { title: "", body: "x" }))).toBe("bad_request");
    expect(await codeOf(link().call("notes.put", { title: "k", body: "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }))).toBe("bad_request");
    const removed = untilEvent(link(), "notes.changed", () => true, 10_000);
    await expect(link().call("notes.remove", { id })).resolves.toMatchObject({ removed: true });
    await removed;
    expect(await codeOf(link().call("notes.remove", { id }))).toBe("not_found");
  });

  it("files on the desktop: roots, write create-only, the manifest, read back with its sha256", async () => {
    const roots = await link().call("workspace.list", { bot: forge });
    expect(roots.roots[0]).toMatchObject({ owner: forge });
    const changed = untilEvent(link(), "workspace.changed", (e) => e.bot === forge, 10_000);
    const w = await link().call("workspace.write", { bot: forge, path: "notes/hello.txt", data_b64: btoa("hello world"), base_sha: "" });
    await changed;
    expect(await codeOf(link().call("workspace.write", { bot: forge, path: "notes/hello.txt", data_b64: btoa("again"), base_sha: "" }))).toBe("conflict");
    const m = await link().call("workspace.manifest", { bot: forge });
    expect(m.files.find((f) => f.path === "notes/hello.txt")).toMatchObject({ size: 11, sha256: w.sha256 });
    const r = await link().call("workspace.read", { bot: forge, path: "notes/hello.txt" });
    expect(atob(r.data_b64)).toBe("hello world");
    expect(r.sha256).toBe(w.sha256);
    expect(await codeOf(link().call("workspace.read", { bot: forge, path: "nope.txt" }))).toBe("not_found");
  });

  it("the control channel refuses the phone's workspace.mobile methods", async () => {
    expect(await codeOf(link().call("workspace.mobile.roots", {}))).not.toBe("ok");
  });

  it("actions: list by chat; an unknown cancel is not_found", async () => {
    const st = (await link().callRaw("bots.standing", { id: forge })) as { session_id: string };
    const a = await link().call("action.list", { session_id: st.session_id });
    expect(Array.isArray(a.actions)).toBe(true);
    expect(await codeOf(link().call("action.cancel", { action_id: "nope" }))).toBe("not_found");
  });

  it("tasks: create one for later with the bot as owner, list it, cancel it", async () => {
    const later = Date.now() + 3_600_000;
    const t = await link().call("task.create", { title: "Tidy downloads", prompt: "Tidy downloads", owner_agent: forge, spec: { not_before: later } });
    expect(t.task).toMatchObject({ status: "pending", owner_agent: forge });
    const list = await link().call("task.list", {});
    expect(list.tasks.find((x) => x.id === t.id)).toMatchObject({ owner_agent: forge, spec: { not_before: later } });
    const c = await link().call("task.cancel", { id: t.id });
    expect(c.task.status).toBe("cancelled");
  });

  it("a retried give with the same idempotency_key is the same task", async () => {
    const give = { title: "Back up photos", prompt: "Back up photos", owner_agent: forge, idempotency_key: `k-${String(Date.now())}` };
    const a = await link().call("task.create", give);
    const b = await link().call("task.create", give);
    expect(b.id).toBe(a.id);
    await link().call("task.cancel", { id: a.id });
  });

  it("holds and memory read per bot", async () => {
    await expect(link().call("ledger.list", { target: forge })).resolves.toMatchObject({ holds: [] });
    await expect(link().call("memory.list", { owner: forge, limit: 50 })).resolves.toMatchObject({ memories: [] });
  });

  it("a hold on the bot is listed with its reason and when it ends", async () => {
    const before = Date.now();
    await link().callRaw("ledger.hold", { target: forge, reason: "Waiting for the release", minutes: 30 });
    const { holds } = await link().call("ledger.list", { target: forge });
    const h = holds.find((x) => x.reason === "Waiting for the release");
    expect(h).toBeDefined();
    expect(h?.until ?? 0).toBeGreaterThan(before);
  });

  it("memory.list by owner lists only that bot's memories", async () => {
    const scout = ((await link().callRaw("bots.hire", { bot: { name: "Scout", personality: "Finds things", voice_id: "" } })) as { bot: { id: string } }).bot.id;
    await link().callRaw("memory.add", { text: "Builds break on Fridays", owner: forge });
    await link().callRaw("memory.add", { text: "Likes maps", owner: scout });
    const mine = await link().call("memory.list", { owner: forge, limit: 50 });
    expect(mine.memories.map((m) => m.text)).toEqual(["Builds break on Fridays"]);
  });
});
