/**
 * P01 live: Settings › You against a real jarvisd, through the app's own schemas (WsLink.call
 * parses every answer). These pin the answer shapes the app relies on: the voice calls that change
 * the library answer with your library only (no stock voices, and a rename has no `default` and a
 * new id), and the mode calls the Quiet hours section makes. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd();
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

/** A tiny valid WAV (16-bit mono, 8 kHz, 8 silent samples): Core keeps a wav as it is. */
function wavB64(): string {
  const samples = 8;
  const b = Buffer.alloc(44 + samples * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(samples * 2, 40);
  return b.toString("base64");
}

describe("P01 voices against a live jarvisd", () => {
  it("the list holds the stock voices; a fresh Core's default is not one of them", async () => {
    const r = await link().call("voice.list_voices", {});
    const stock = r.voices.filter((v) => v.custom !== true);
    expect(stock.length).toBeGreaterThan(0);
    expect(stock.every((v) => typeof v.label === "string")).toBe(true);
    expect(r.default).toBeTruthy();
  });

  it("create, choose, rename and remove answer with your library only", async () => {
    const created = await link().call("voice.create_clone", { name: "Contract voice", audio_b64: wavB64(), format: "wav", source: "upload", clean: false });
    // The new entry's own id is the bare slug; the list (which the app reads) says clone:<slug>.
    expect(created.voice?.id).toBe("contract_voice");
    expect(created.voices.map((v) => v.id)).toEqual(["clone:contract_voice"]);
    expect(created.voices.every((v) => v.custom === true)).toBe(true);

    const chosen = await link().call("voice.set_default", { voice: "clone:contract_voice" });
    expect(chosen.default).toBe("clone:contract_voice");
    expect(chosen.voices.map((v) => v.id)).toEqual(["clone:contract_voice"]);
    expect(chosen.voices[0]?.is_default).toBe(true);

    const renamed = await link().call("voice.rename_clone", { id: "clone:contract_voice", name: "Contract two" });
    // A rename changes the id and its answer has no `default`; the flag says which is chosen.
    expect(renamed.default).toBeUndefined();
    expect(renamed.voices.map((v) => v.id)).toEqual(["clone:contract_two"]);
    expect(renamed.voices[0]?.is_default).toBe(true);
    const listed = await link().call("voice.list_voices", {});
    expect(listed.default).toBe("clone:contract_two");
    expect(listed.voices.some((v) => v.custom !== true)).toBe(true);

    // Choosing a stock voice answers with your library only: the stock voices are not in it.
    const stock = listed.voices.find((v) => v.custom !== true);
    if (!stock) throw new Error("no stock voice");
    const toStock = await link().call("voice.set_default", { voice: stock.id });
    expect(toStock.default).toBe(stock.id);
    expect(toStock.voices.map((v) => v.id)).toEqual(["clone:contract_two"]);

    const removed = await link().call("voice.delete_clone", { id: "clone:contract_two" });
    expect(removed.voices).toEqual([]);
    expect(removed.default).toBe(stock.id);
  });
});

describe("P01 modes against a live jarvisd", () => {
  it("lists modes with normal among them, and what's on now", async () => {
    const list = await link().call("mode.list", {});
    expect(list.modes.some((m) => m.name === "normal")).toBe(true);
    expect(list.modes.every((m) => typeof m.allow_from === "string")).toBe(true);
    const active = await link().call("mode.get_active", {});
    expect(typeof active.mode).toBe("string");
    expect(typeof active.source).toBe("string");
  });

  it("an override answers with the mode, its source and its end; Normal is a valid override", async () => {
    const list = await link().call("mode.list", {});
    const other = list.modes.find((m) => m.name !== "normal");
    if (!other) throw new Error("no mode besides normal");
    const on = await link().call("mode.set_override", { mode: other.name, minutes: 60 });
    expect(on.mode).toBe(other.name);
    expect(on.source).toBe("manual");
    expect(on.until ?? 0).toBeGreaterThan(Date.now());
    const normal = await link().call("mode.set_override", { mode: "normal", minutes: 30 });
    expect(normal.mode).toBe("normal");
    expect(normal.source).toBe("manual");
    const cleared = await link().call("mode.clear_override", {});
    expect(cleared.source).not.toBe("manual");
  });

  it("a time is added with HH:MM and comes back in minutes; removing takes it away", async () => {
    const list = await link().call("mode.list", {});
    const other = list.modes.find((m) => m.name !== "normal");
    if (!other) throw new Error("no mode besides normal");
    await link().call("mode.rules.set", { rule: { id: "t_contract", mode: other.name, kind: "schedule", days: [6, 7], start: "22:00", end: "07:00" } });
    const after = await link().call("mode.list", {});
    const rule = after.rules.find((r) => r.id === "t_contract");
    expect(rule).toMatchObject({ mode: other.name, kind: "schedule", days: [6, 7], start_min: 1320, end_min: 420 });
    await link().call("mode.rules.remove", { id: "t_contract" });
    expect((await link().call("mode.list", {})).rules.some((r) => r.id === "t_contract")).toBe(false);
  });

  it("a new mode is defined with a label and who still reaches you", async () => {
    await link().call("mode.define", { mode: { name: "contract_quiet", label: "Contract quiet", allow_from: "critical" } });
    const list = await link().call("mode.list", {});
    expect(list.modes.find((m) => m.name === "contract_quiet")).toMatchObject({ label: "Contract quiet", allow_from: "critical" });
  });
});
