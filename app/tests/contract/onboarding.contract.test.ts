/**
 * S11 live: Core's v2 onboarding against a real jarvisd, through the app's own schemas (WsLink.call
 * parses every answer). The mock brain plays the executive and puts an identity card up with its
 * native `team__setup_card` tool. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { brainName, brainStatus } from "../../src/services/onboarding";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { MOCK_MODEL } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  brain = await startMockBrain([
    { say: "Hello! I'm awake. What should I call you?", call: [{ name: "team__setup_card", args: { card: { kind: "identity", name: "Nova", user_name: "Sam" } } }] },
    { say: "Here is your name card." },
    { say: "Okay." },
  ]);
  d = await startJarvisd({ mockBrain: brain, firstRun: true });
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
  await brain?.close();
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

const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
};

describe("S11 onboarding against a live jarvisd", () => {
  it("a fresh Core is in the appearance phase with providers and nine objectives", async () => {
    const st = await link().call("onboarding.get", {});
    expect(st.phase).toBe("appearance");
    expect(st.done).toBe(false);
    expect(Object.keys(st.objectives).sort()).toEqual(["connections", "devices", "goals", "identity", "memory", "preferences", "proactivity", "routines", "team"]);
    expect(st.providers.length).toBeGreaterThan(0);
    expect(st.providers.every((p) => typeof p.status === "string")).toBe(true);
  });

  it("Core's Codex entry is `chatgpt` (or `codex` for an API-key account), and the app gives it a way on", async () => {
    const st = await link().call("onboarding.get", {});
    const codex = st.providers.find((p) => p.label === "Codex");
    expect(codex).toBeDefined();
    if (!codex) return;
    expect(["chatgpt", "codex"]).toContain(codex.id);
    expect(brainName(codex)).toBe("ChatGPT");
    // Not signed in → the device code; not installed (or not answering) → another brain or Check again.
    const fix = brainStatus(codex).fix;
    if (codex.available) expect(fix).toBe("none");
    else if (/^sign in/i.test(codex.status)) expect(fix).toBe("code");
    else expect(["another", "recheck"]).toContain(fix);
    // Core's raw words never reach the tile: it shows the app's plain short words.
    expect(brainStatus(codex).short).not.toMatch(/cindro-core|provider/i);
  });

  it("the old answer method is refused; finish before start says not_started", async () => {
    expect(await codeOf(link().callRaw("onboarding.answer", {}))).toBe("upgrade_required");
    expect(await codeOf(link().call("onboarding.finish", {}))).toBe("not_started");
  });

  it("an unavailable brain is refused with provider_unavailable", async () => {
    expect(await codeOf(link().call("onboarding.start", { body: "blob", colour: "#e07a4f", personality: "Warm", provider: "api:openai", model: MOCK_MODEL }))).toBe("provider_unavailable");
  });

  it("a provider key saved securely is reported only as set", async () => {
    const r = await link().call("settings.set", { patch: { api_keys: { openai: "sk-contract-only-1" } } }, { secure: true });
    expect(r.ok).toBe(true);
    const s = await link().call("settings.get", {});
    expect(s.api_keys_set.openai).toBe(true);
    expect(JSON.stringify(s)).not.toContain("sk-contract-only-1");
  });

  it("wake → the executive's identity card → apply → objective skipped → finish", async () => {
    await link().callRaw("profile.set", { profile: { role_key: "worker.default", provider: "api:openai", model: MOCK_MODEL } });
    const ready = await until(() => link().call("onboarding.get", {}), (s) => s.providers.some((p) => p.id === "api:openai" && p.available));
    expect(ready.providers.find((p) => p.id === "api:openai")?.available).toBe(true);
    const started = await link().call("onboarding.start", { body: "drop", colour: "#5b8def", personality: "Calm", provider: "api:openai", model: MOCK_MODEL });
    expect(started.phase).toBe("active");
    expect(started.session_id).toBeTruthy();

    const withCard = await until(() => link().call("onboarding.get", {}), (s) => s.card_order.length > 0);
    const id = withCard.card_order[0] ?? "";
    const card = withCard.cards[id];
    expect(card).toMatchObject({ kind: "identity", status: "pending", name: "Nova" });

    const hist = await link().callRaw("session.history", { session_id: started.session_id, limit: 50 }) as { events: { ev: Record<string, unknown> }[] };
    const row = hist.events.find((e) => e.ev.kind === "chat_card");
    expect(row?.ev).toMatchObject({ card_id: id, card_type: "setup_review" });
    expect(JSON.stringify(hist.events)).not.toContain("CINDRO_CARD");

    const applied = await link().call("onboarding.card", { card_id: id, action: "apply", changes: { user_name: "Samuel" }, card_revision: card?.revision ?? 1 });
    expect(applied.cards[id]?.status).toBe("applied");
    expect(applied.executive.name).toBe("Nova");

    const skipped = await link().call("onboarding.objective", { objective: "team", status: "skipped" });
    expect(skipped.objectives.team).toBe("skipped");

    const paused = await until(() => link().call("onboarding.suspend", {}).catch(() => link().call("onboarding.get", {})), (s) => s.phase === "suspended");
    expect(paused.phase).toBe("suspended");
    expect((await link().call("onboarding.reset", {})).phase).toBe("active");

    const done = await until(() => link().call("onboarding.finish", {}).catch(() => link().call("onboarding.get", {})), (s) => s.phase === "completed");
    expect(done.done).toBe(true);
  }, 60_000);
});
