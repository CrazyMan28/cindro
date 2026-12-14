/**
 * P07 live: Vault and About against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). A fresh Core has no keys, no passwords, no recovery PIN and default
 * capacity; with a PIN set, exposing its computer is held for an OK, and once that is OK'd (with
 * the recovery PIN: a fresh Core has no phone) a PIN change is held too. Set JARVISD.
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
/** The ask for exposing the computer, OK'd by the test after it. */
let exposure = "";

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

describe("P07 methods against a live jarvisd", () => {
  it("keys are only saved-or-not; passwords and browser profiles list without secrets", async () => {
    const s = await link().call("settings.get", {});
    expect(s.api_keys_set).toMatchObject({ openai: false, anthropic: false });
    const v = await link().call("vault.list", {});
    expect(v.entries).toEqual([]);
    expect(typeof v.open).toBe("boolean");
    await expect(link().call("browser.profile.list", {})).resolves.toMatchObject({ profiles: [] });
  });

  it("a password added, listed with its style, and removed", async () => {
    const r = await link().call("vault.add", { origin: "https://shop.example.com", username: "sam", password: "pw-123456", mode: "ask" });
    expect(r.id).toMatch(/^V-/);
    const v = await link().call("vault.list", {});
    expect(v.entries).toEqual([expect.objectContaining({ id: r.id, origin: "https://shop.example.com", mode: "ask", source: "local" })]);
    expect(JSON.stringify(v)).not.toContain("pw-123456");
    await link().call("vault.remove", { id: r.id });
  });

  it("sign-ins, usage and capacity parse", async () => {
    const health = await link().call("auth.health", {});
    expect(typeof health).toBe("object");
    const claude = await link().call("auth.claude.status", {});
    expect(typeof claude.running).toBe("boolean");
    const usage = await link().call("usage.summary", { by: "agent", hours: 24 });
    expect(Array.isArray(usage.rows)).toBe(true);
    const cap = await link().call("capacity.get", {});
    expect(cap.reserved_interactive).toBe(1);
    expect(cap.provider_caps.codex).toBe(3);
  });

  it("hooks list Core's events", async () => {
    const h = await link().call("hooks.list", {});
    expect(h.events).toContain("PreToolUse");
  });

  it("update.check answers with Core's version or its reason", async () => {
    const u = await link().call("update.check", {});
    expect(typeof u.ok).toBe("boolean");
    if (u.ok) expect(typeof u.latest).toBe("string");
    else expect(typeof u.reason).toBe("string");
  }, 60_000);

  it("the recovery PIN: set and changed at once on a fresh Core; with it set, exposing the computer waits for an OK", async () => {
    expect(await link().call("recovery_pin.status", {})).toMatchObject({ set: false, usable: true, approval_phones: [] });
    await link().call("recovery_pin.set", { pin: "482916" });
    expect(await link().call("recovery_pin.status", {})).toMatchObject({ set: true });
    expect(await link().call("recovery_pin.set", { pin: "555555", current_pin: "482916" })).toMatchObject({ ok: true });
    const r = await link().call("settings.set", { patch: { let_jarvis_use_computer: true } });
    expect(r).toMatchObject({ needs_approval: true, state: "awaiting_authorization" });
    exposure = String(r.approval_id);
  });

  it("once the exposure is OK'd with the recovery PIN (no phone has keys), a PIN change waits for an OK too", async () => {
    expect(exposure).not.toBe("");
    const applied = untilEvent(link(), "security.configuration_applied", (e) => e.approval_id === exposure, 20_000);
    await link().call("approval.respond", { session_id: "", approval_id: exposure, decision: "allow", recovery_pin: "555555" });
    expect(await applied).toMatchObject({ ok: true });
    expect(await link().call("settings.get", {})).toMatchObject({ let_jarvis_use_computer: true });
    const change = await link().call("recovery_pin.set", { pin: "777777", current_pin: "555555" }, { secure: true });
    expect(change).toMatchObject({ needs_approval: true, state: "awaiting_authorization" });
    // Held: the PIN is still set and nothing else moved.
    expect(await link().call("recovery_pin.status", {})).toMatchObject({ set: true });
  });
});
