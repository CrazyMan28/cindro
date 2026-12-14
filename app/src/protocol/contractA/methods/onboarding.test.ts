/**
 * S11 onboarding methods: Core's v2 setup conversation, as a live jarvisd answers (PLAN S11 build
 * notes). FakeLink round-trips a method nobody declared, so each case also checks something only
 * the declaration gives: a default filled in, a bad shape refused, or the secure flag's redaction.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { redact, REDACTED } from "../../redact";
import { methodDef, methodNames } from "../registry";
import "./index";

const STATE = {
  version: 2,
  rev: 3,
  phase: "active",
  done: false,
  objectives: { identity: "addressed", preferences: "open", team: "skipped" },
  executive: { name: "Cindro", face: { body: "blob", colour: "#E8A87C", state: "idle" }, personality: "Warm", voice_id: "" },
  providers: [
    // Core's Codex entry: `chatgpt` unless the account is an API key (then `codex`), label "Codex".
    { id: "chatgpt", label: "Codex", status: "Sign in to Codex on cindro-core.", available: false },
    { id: "api:openai", label: "OpenAI API", status: "Ready", available: true, models: [{ id: "gpt-x", label: "GPT X", efforts: ["low", "high"] }] },
  ],
  selection: { provider: "api:openai", model: "gpt-x", effort: "low" },
  session_id: "s_setup",
  busy: false,
  session_state: "idle",
  cards: {
    c1: { id: "c1", kind: "identity", name: "Nova", user_name: "Sam", status: "pending", revision: 1 },
    c2: { id: "c2", kind: "connections", service: "gmail", purpose: "Read my mail", status: "applied", revision: 2, result: {} },
  },
  card_order: ["c1", "c2"],
};

describe("onboarding methods", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });

  it("declares every method the setup page calls", () => {
    expect(methodNames()).toEqual(
      expect.arrayContaining([
        "onboarding.get", "onboarding.start", "onboarding.select_model", "onboarding.card", "onboarding.objective",
        "onboarding.finish", "onboarding.suspend", "onboarding.reset", "onboarding.retry",
        "auth.chatgpt.login", "auth.chatgpt.status", "auth.chatgpt.cancel", "settings.get", "settings.set",
      ]),
    );
  });

  it("onboarding.get reads the v2 state: phase, objectives, providers, cards in order", async () => {
    core.handle("onboarding.get", () => STATE);
    const r = await link.call("onboarding.get", {});
    expect(r.phase).toBe("active");
    expect(r.session_id).toBe("s_setup");
    expect(r.providers[0]).toMatchObject({ id: "chatgpt", available: false, status: "Sign in to Codex on cindro-core." });
    // The declaration fills what Core left out, and refuses a card order that isn't a list.
    expect(r.providers[0]?.models).toEqual([]);
    expect(methodDef("onboarding.get")?.result.safeParse({ ...STATE, card_order: "c1" }).success).toBe(false);
    expect(r.providers[1]?.models[0]?.efforts).toEqual(["low", "high"]);
    expect(r.card_order).toEqual(["c1", "c2"]);
    expect(r.cards.c1).toMatchObject({ kind: "identity", status: "pending", revision: 1, name: "Nova" });
    expect(r.executive.face.body).toBe("blob");
  });

  it("an older Core's state (no phase, no cards) still reads, with empty defaults", async () => {
    core.handle("onboarding.get", () => ({ done: false, objectives: { identity: "open" } }));
    const r = await link.call("onboarding.get", {});
    expect(r.phase).toBeUndefined();
    expect(r.cards).toEqual({});
    expect(r.card_order).toEqual([]);
    expect(r.providers).toEqual([]);
  });

  it("onboarding.start sends the look, personality and brain", async () => {
    core.handle("onboarding.start", () => STATE);
    const params = { body: "drop", colour: "#7FB3FF", personality: "Calm", provider: "api:openai", model: "gpt-x", effort: "low" } as const;
    const r = await link.call("onboarding.start", params);
    expect(core.seen("onboarding.start")[0]).toEqual(params);
    expect(r.phase).toBe("active");
    expect(methodDef("onboarding.start")?.params.safeParse({ body: "drop", colour: "#7FB3FF" }).success).toBe(false);
  });

  it("onboarding.card applies a card's changes at its revision and may answer an approval id", async () => {
    core.handle("onboarding.card", () => ({ ...STATE, approval_id: "ap_9" }));
    const r = await link.call("onboarding.card", { card_id: "c1", action: "apply", changes: { name: "Nova" }, card_revision: 1 });
    expect(core.seen("onboarding.card")[0]).toEqual({ card_id: "c1", action: "apply", changes: { name: "Nova" }, card_revision: 1 });
    expect(r.approval_id).toBe("ap_9");
    expect(methodDef("onboarding.card")?.params.safeParse({ card_id: "c1", action: "later", changes: {}, card_revision: 1 }).success).toBe(false);
  });

  it("objective, finish, suspend, reset and retry each answer the state", async () => {
    for (const m of ["onboarding.objective", "onboarding.finish", "onboarding.suspend", "onboarding.reset", "onboarding.retry"]) core.handle(m, () => STATE);
    await link.call("onboarding.objective", { objective: "team", status: "skipped" });
    expect(core.seen("onboarding.objective")[0]).toEqual({ objective: "team", status: "skipped" });
    expect((await link.call("onboarding.finish", {})).phase).toBe("active");
    expect((await link.call("onboarding.suspend", {})).rev).toBe(3);
    expect((await link.call("onboarding.reset", {})).done).toBe(false);
    expect((await link.call("onboarding.retry", {})).busy).toBe(false);
    expect(methodDef("onboarding.objective")?.params.safeParse({ objective: "team" }).success).toBe(false);
  });

  it("auth.chatgpt.login asks for a device code (fresh for a new one) and reads Codex's answer and expiry", async () => {
    core.handle("auth.chatgpt.login", () => ({ type: "chatgptDeviceCode", loginId: "L1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device", expiresAt: 1_900_000 }));
    const r = await link.call("auth.chatgpt.login", { device: true, fresh: true });
    expect(core.seen("auth.chatgpt.login")[0]).toEqual({ device: true, fresh: true });
    expect(r).toMatchObject({ loginId: "L1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device", expiresAt: 1_900_000 });
    expect(methodDef("auth.chatgpt.login")?.params.safeParse({ device: "yes" }).success).toBe(false);
    // Core waits up to 30 s for Codex to start a sign-in: the call outlives it.
    expect(methodDef("auth.chatgpt.login")?.meta.timeoutMs).toBeGreaterThan(30_000);
  });

  it("auth.chatgpt.status and cancel", async () => {
    core.handle("auth.chatgpt.status", () => ({ type: "chatgpt", email: "me@example.com", plan: "plus" }));
    core.handle("auth.chatgpt.cancel", () => ({}));
    expect((await link.call("auth.chatgpt.status", {})).signed_in).toBe(false);
    expect(methodDef("auth.chatgpt.cancel")?.params.safeParse({}).success).toBe(false);
    await link.call("auth.chatgpt.cancel", { login_id: "L1" });
    expect(core.seen("auth.chatgpt.cancel")[0]).toEqual({ login_id: "L1" });
  });

  it("settings.get reports which provider keys are set, never the keys", async () => {
    core.handle("settings.get", () => ({ api_keys_set: { openai: true, anthropic: false } }));
    const r = await link.call("settings.get", {});
    expect(r.api_keys_set).toEqual({ openai: true, anthropic: false });
    core.handle("settings.get", () => ({}));
    expect((await link.call("settings.get", {})).api_keys_set).toEqual({});
  });

  it("settings.set takes a patch; a provider key's params are always redacted", async () => {
    core.handle("settings.set", () => ({ ok: true }));
    const r = await link.call("settings.set", { patch: { api_keys: { openai: "sk-live-xyz" } } }, { secure: true });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(redact({ patch: { api_keys: { openai: "sk-live-xyz" } } }))).not.toContain("sk-live-xyz");
    expect(redact({ api_keys: { openai: "k" } })).toEqual({ api_keys: REDACTED });
  });

  it("settings.set may answer that the key waits for an OK on Core's computer", async () => {
    core.handle("settings.set", () => ({ ok: true, applied: false, needs_approval: true, state: "awaiting_authorization", approval_id: "ap_k" }));
    const r = await link.call("settings.set", { patch: { api_keys: { openai: "sk-live-xyz" } } }, { secure: true });
    expect(r).toMatchObject({ applied: false, needs_approval: true, approval_id: "ap_k" });
    expect(methodDef("settings.set")?.result.safeParse({ ok: true, needs_approval: "yes" }).success).toBe(false);
  });
});
