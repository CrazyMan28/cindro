/**
 * P09 live: phone calls settings against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). A fresh Core has no Mistral key, no phone server and no Twilio number, so
 * the phone server's own settings refuse with `phone_not_configured`. Set JARVISD.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { CoreError } from "../../src/protocol/contractA/errors";
import { SETUP_STEPS, unheld } from "../../src/protocol/contractA/methods/phone";
import { WsLink } from "../../src/protocol/link/WsLink";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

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

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof CoreError ? e.code : String(e);
  }
}

describe("P09 methods against a live jarvisd", () => {
  it("phone.setup status: the six steps by id, not ready without a Mistral key", async () => {
    const s = await link().call("phone.setup", { action: "status" });
    expect(s.steps.map((x) => x.id)).toEqual([...SETUP_STEPS]);
    expect(s.steps.find((x) => x.id === "mistral")?.ok).toBe(false);
    expect(s.ready).toBe(false);
    expect(s.user_extension).toBe("100");
    expect(JSON.stringify(s)).not.toMatch(/Settings ›|npm ci/);
  }, 30_000);

  it("phone.calls.settings: get, set answer_calls, and the event", async () => {
    const got = await link().call("phone.calls.settings", { action: "get" });
    expect(typeof got.answer_calls).toBe("boolean");
    expect(got.user_extension).toBe("100");
    expect(Array.isArray(got.bots)).toBe(true);
    const events: unknown[] = [];
    const off = link().onEvent((e) => { if (e.event === "phone.calls.settings.changed") events.push(e.data); });
    const set = await link().call("phone.calls.settings", { action: "set", answer_calls: false });
    expect(set.answer_calls).toBe(false);
    await expect.poll(() => events.length, { timeout: 5_000 }).toBeGreaterThan(0);
    expect(events[0]).toMatchObject({ answer_calls: false });
    off();
    expect((await link().call("phone.calls.settings", { action: "get" })).answer_calls).toBe(false);
    await link().call("phone.calls.settings", { action: "set", answer_calls: true });
  });

  it("phone.calls.settings refuses a line without enabled", async () => {
    expect(await code(link().call("phone.calls.settings", { action: "set", bot_id: "exec" }))).toBe("bad_request");
  });

  it("phone.config get: Twilio's flags, never a secret value", async () => {
    const raw = (await link().callRaw("phone.config", { action: "get" })) as Record<string, unknown>;
    expect(raw.twilio).toMatchObject({ has_account_sid: false, has_auth_token: false });
    const text = JSON.stringify(raw);
    expect(text).not.toMatch(/"(admin_token|device_token|agent_token|twilio_auth_token|auth_token)"/);
    const parsed = await link().call("phone.config", { action: "get" });
    expect(Object.keys(parsed)).not.toContain("server_url");
    expect(Object.keys(parsed)).not.toContain("has_admin_token");
  });

  it("phone.policy: list in Core's order, set, reset", async () => {
    const list = await link().call("phone.policy.list", {});
    expect(list.capabilities.map((c) => c.id)).toEqual(["answer_calls", "send_sms", "outbound_calls", "spend_money", "access_memory", "computer_use_on_call", "access_files"]);
    const answer = list.capabilities[0];
    expect(answer?.choiceLabels.map((c) => c.value)).toEqual(["allowed_only", "screen_unknown"]);
    const set = await link().call("phone.policy.set", { id: "spend_money", value: "deny" });
    expect(set.capabilities.find((c) => c.id === "spend_money")?.value).toBe("deny");
    expect(await code(link().call("phone.policy.set", { id: "spend_money", value: "maybe" }))).toBe("bad_request");
    const reset = await link().call("phone.policy.reset", {});
    expect(reset.capabilities.find((c) => c.id === "spend_money")?.value).toBe("ask");
  });

  it("without Twilio or a phone server, Core says so by code", async () => {
    expect(await code(link().call("phone.twilio_caller_ids_list", {}))).toBe("twilio_not_configured");
    expect(await code(link().call("phone.http", { method: "GET", path: "/api/screening" }))).toBe("phone_not_configured");
  });
});

/**
 * A Core whose computer was once open to bots (the `host-authority-exposed` latch) holds the
 * *reads* `phone.setup {status}` and `phone.config {get|test}` for an OK: ControlServer lists both
 * methods as authority mutations for every action (Core gap, FEATURES). The app reads that answer
 * as its own state (`read_held`), never as data. A recovery PIN is set first, so Core can ask.
 */
describe("P09 reads on a Core that was once exposed", () => {
  let e: Jarvisd | undefined;
  let held: WsLink | undefined;

  beforeAll(async () => {
    e = await startJarvisd({});
    const first = new WsLink({ url: e.url, token: e.adminToken });
    await first.connect();
    await first.call("recovery_pin.set", { pin: "482916" });
    first.close();
    writeFileSync(join(e.home, ".config", "jarvis", "host-authority-exposed"), "cindro-host-authority-exposure-v1\n", { mode: 0o600 });
    await e.restart();
    held = new WsLink({ url: e.url, token: e.adminToken });
    await held.connect();
  }, 120_000);

  afterAll(async () => {
    held?.close();
    await e?.stop({ failed: failed() });
  });

  const on = () => {
    if (!held) throw new Error("jarvisd did not start (see beforeAll)");
    return held;
  };

  it("phone.setup status and phone.config get/test answer needs_approval, not data", async () => {
    for (const [method, params] of [
      ["phone.setup", { action: "status" }],
      ["phone.config", { action: "get" }],
      ["phone.config", { action: "test" }],
    ] as const) {
      const raw = (await on().callRaw(method, params)) as Record<string, unknown>;
      expect(raw).toMatchObject({ needs_approval: true, state: "awaiting_authorization" });
      expect(raw).not.toHaveProperty("steps");
    }
  });

  it("the app's read says so by code (read_held)", async () => {
    expect(await code(on().call("phone.setup", { action: "status" }).then(unheld))).toBe("read_held");
    expect(await code(on().call("phone.config", { action: "get" }).then(unheld))).toBe("read_held");
  });

  it("the call settings and the permissions list are still read at once", async () => {
    expect(typeof (await on().call("phone.calls.settings", { action: "get" })).answer_calls).toBe("boolean");
    expect((await on().call("phone.policy.list", {})).capabilities.length).toBeGreaterThan(0);
  });
});
