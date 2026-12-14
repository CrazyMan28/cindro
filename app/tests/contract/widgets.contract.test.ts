/**
 * L03 live: a bot's live card against a real jarvisd (PLAN L03 build notes). The exec bot is
 * classic (`render_widget` is a gateway tool talkers don't get) and its turns go to the mock
 * brain, which renders a card, then a revision of it. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat, MOCK_MODEL, untilEvent, untilEvents } from "./harness/session";

const CPU = { type: "column", state: { cpu: null }, bindings: { cpu: "core.cpu_percent" }, children: [{ type: "gauge", label: "CPU", value: { get: "cpu" }, min: 0, max: 100, unit: "%" }] };
const CPU2 = { ...CPU, children: [...CPU.children, { type: "text", text: "Updated" }] };

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("WIDGET_LIVE"), call: [{ name: "render_widget", args: { title: "CPU now", id: "cpu", spec: CPU } }] },
    { when: (r) => r.lastToolText() !== "", say: "There it is." },
    { when: (r) => r.lastUserText().includes("WIDGET_AGAIN"), call: [{ name: "render_widget", args: { title: "CPU again", id: "cpu", spec: CPU2 } }] },
    { when: (r) => r.lastToolText() !== "", say: "Updated it." },
  ]);
  d = await startJarvisd({ mockBrain: brain, env: { JARVIS_DEFAULT_BOT_ARCHITECTURE: "classic" } });
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  await admin.callRaw("settings.set", { patch: { default_brain: "api", default_model: MOCK_MODEL } });
  await admin.callRaw("bots.architecture.set", { id: "exec", architecture: "classic" }).catch(() => undefined);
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

type Card = { kind?: string; card_id?: string; card_type?: string; title?: string; spec?: unknown };

describe("live cards against a live jarvisd", () => {
  it("render_widget becomes a chat_card; a second call with the same id is a revision of the same card; readings come while a chat lease is held", async () => {
    const sid = await apiChat(link());
    await link().callRaw("session.subscribe", { session_ids: [sid] });
    await link().callRaw("session.send", { session_id: sid, text: "WIDGET_LIVE: show my cpu" });

    const evs = await untilEvents(link(), sid, (es) => es.some((e) => e.kind === "chat_card"), 30_000);
    const card = evs.find((e) => e.kind === "chat_card") as Card;
    expect(card.card_type).toBe("widget");
    expect(card.card_id).toMatch(/^widget_[0-9a-f]+$/);
    expect(card.title).toBe("CPU now");
    expect(card.spec).toMatchObject({ type: "column", bindings: { cpu: "core.cpu_percent" } });

    await expect(link().call("widget.viewing", { scope: sid, kind: "chat", active: true })).resolves.toMatchObject({ ok: true });
    const st = await untilEvent(link(), "session.event", (e) => e.session_id === sid && (e.ev as { kind?: string } | undefined)?.kind === "widget_state", 15_000);
    const ev = st.ev as { card_id?: string; values?: Record<string, unknown> };
    expect(ev.card_id).toBe(card.card_id);
    expect(typeof ev.values?.cpu === "number" || ev.values?.cpu === null).toBe(true);
    await expect(link().call("widget.viewing", { scope: sid, kind: "chat", active: false })).resolves.toMatchObject({ ok: true });

    await link().callRaw("session.send", { session_id: sid, text: "WIDGET_AGAIN: update it" });
    const live = await untilEvent(link(), "session.event", (e) => e.session_id === sid && (e.ev as Card | undefined)?.kind === "chat_card" && (e.ev as Card).title === "CPU again", 30_000);
    expect((live.ev as Card).card_id).toBe(card.card_id);
    await brain?.drained(15_000);
  }, 120_000);

  it("a popout lease is accepted for a card scope", async () => {
    await expect(link().call("widget.viewing", { scope: "widget:widget_x", kind: "popout", active: true })).resolves.toMatchObject({ ok: true });
    await expect(link().call("widget.viewing", { scope: "widget:widget_x", kind: "popout", active: false })).resolves.toMatchObject({ ok: true });
  });

  it("ui.prefs keeps a card pin next to a bot pin", async () => {
    const r = await link().call("ui.prefs.set", { pins: ["exec", "card:s1:widget_a"] });
    expect(r.pins).toEqual(["exec", "card:s1:widget_a"]);
    await link().call("ui.prefs.set", { pins: [] });
  });
});
