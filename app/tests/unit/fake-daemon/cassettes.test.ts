/**
 * F07: the cassette recorder sits between a link and Core and saves the frames both ways,
 * redacted; the fake daemon replays a cassette byte-for-byte. Cassettes recorded from a live
 * jarvisd (tests/fake-daemon/cassettes) let e2e run the real protocol with no daemon.
 */
import { readFileSync } from "node:fs";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import "../../../src/protocol/contractA/methods/core";
import { WsLink } from "../../../src/protocol/link/WsLink";
import { startFakeDaemon, type FakeDaemon } from "../../contract/fakeDaemon";
import { startRecorder, type Recorder } from "../../fake-daemon/recorder";
import { CASSETTE_DIR, listCassettes, readCassette, redactCassette, redactFrame, type Cassette } from "../../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../../fake-daemon/server";
import { rawText } from "../../contract/text";

const REAL = "real-admin-key-7f3a9c";
const B64 = Buffer.alloc(300, 7).toString("base64");

const open: { close(): unknown }[] = [];
const keep = <T extends { close(): unknown }>(x: T) => (open.push(x), x);
afterEach(async () => {
  for (const x of open.splice(0).reverse()) await x.close();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fakeCore(): Promise<FakeDaemon> {
  const d = keep(await startFakeDaemon({ token: REAL }));
  d.core.handle("ping", () => ({}));
  d.core.handle("status.get", () => ({ version: "1.2.3", sessions: 2 }));
  d.core.handle("echo.secret", () => ({ token: "abc-def", nested: { api_key: "sk-1", image_b64: B64, note: `key ${REAL}` } }));
  return d;
}

/** Connects a WsLink through `url` and runs the same calls each time. */
async function session(url: string) {
  const link = new WsLink({ url, token: "any" });
  await link.connect();
  const status = await link.callRaw("status.get", {});
  const secret = await link.callRaw("echo.secret", {});
  link.close();
  return { status, secret };
}

describe("cassette redaction", () => {
  it("hides secret keys, key values and base64 blobs, and leaves the rest byte-identical", () => {
    const frame = JSON.stringify({ v: 1, id: 3, ok: true, result: { token: "abc", fine: "hello", img: B64, note: `uses ${REAL}` } });
    const out = redactFrame(frame, [REAL]);
    expect(out).not.toContain("abc");
    expect(out).not.toContain(REAL);
    expect(out).not.toContain(B64.slice(0, 40));
    expect(JSON.parse(out)).toMatchObject({ v: 1, id: 3, ok: true, result: { fine: "hello" } });
    const plain = JSON.stringify({ v: 1, id: 1, method: "ping", params: {} });
    expect(redactFrame(plain, [REAL])).toBe(plain);
  });

  it("never passes through a frame it cannot parse", () => {
    expect(redactFrame(`not json ${REAL}`, [REAL])).not.toContain(REAL);
  });

  it("knows plural, hyphenated and compound secret names, and every string under api_keys and headers", () => {
    const frame = JSON.stringify({
      v: 1,
      id: 7,
      method: "settings.set",
      params: {
        patch: { api_keys: { anthropic: "sk-ant-api03-planted-planted-planted", mistral: "plain-looking-value" } },
        headers: { "X-Api-Key": "hdr-planted-1", "Content-Type": "application/json" },
        "x-api-key": "hdr-planted-2",
        refresh_tokens: ["rt-planted-1", "rt-planted-2"],
        current_pin: "482913",
        new_pin: "135790",
        pins: ["1111"],
      },
    });
    const out = JSON.parse(redactFrame(frame, [])) as { params: Record<string, unknown> };
    expect(out.params.patch).toEqual({ api_keys: { anthropic: "<redacted>", mistral: "<redacted>" } });
    expect(out.params.headers).toEqual({ "X-Api-Key": "<redacted>", "Content-Type": "<redacted>" });
    expect(out.params["x-api-key"]).toBe("<redacted>");
    expect(out.params.refresh_tokens).toEqual(["<redacted>", "<redacted>"]);
    expect(out.params).toMatchObject({ current_pin: "<redacted>", new_pin: "<redacted>", pins: ["<redacted>"] });
  });

  it("finds provider keys in free text", () => {
    const keys = [
      "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv",
      "sk-proj-AbCdEfGhIjKlMnOpQrStUvWx",
      "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
      "gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
      "xoxb-1234567890-abcdefghijkl",
      "AIzaSyA-abcdefghijklmnopqrstuvwxyz12345",
    ];
    const out = redactFrame(JSON.stringify({ v: 1, event: "log", data: { text: `keys: ${keys.join(" and ")}` } }), []);
    for (const k of keys) expect(out).not.toContain(k);
    expect(out).toContain("keys: ");
  });

  it("hides devices.pair_start's code and payload, and that code wherever it shows up later", () => {
    const cassette: Cassette = {
      version: 1,
      name: "pair",
      frames: [
        { dir: "send", text: JSON.stringify({ v: 1, id: 5, method: "devices.pair_start", params: { role: "client" } }) },
        { dir: "recv", text: JSON.stringify({ v: 1, id: 5, ok: true, result: { code: "QX7P-29KD", payload: "cindro://pair?c=QX7P-29KD&fp=ab12", expires_in: 300 } }) },
        { dir: "recv", text: JSON.stringify({ v: 1, event: "devices.pairing", data: { hint: "Type QX7P-29KD on the phone" } }) },
        { dir: "send", text: JSON.stringify({ v: 1, id: 6, method: "recovery_pin.set", params: { current_pin: "111111", pin: "222222" } }) },
      ],
    };
    const text = JSON.stringify(redactCassette(cassette));
    expect(text).not.toContain("QX7P-29KD");
    expect(text).not.toContain("111111");
    const reply = JSON.parse(redactCassette(cassette).frames[1]?.text ?? "{}") as { result: Record<string, unknown> };
    expect(reply.result).toEqual({ code: "<redacted>", payload: "<redacted>", expires_in: 300 });
  });

  it("redacts leaf strings only: objects and arrays keep their shape, and sort_key/public_key are not secrets", () => {
    const frame = JSON.stringify({
      v: 1,
      id: 2,
      ok: true,
      result: {
        auth: { claude: { signed_in: true, method: "oauth" }, codex: { signed_in: false } },
        token: { kind: "bearer", expires: 5 },
        sort_key: "b-001",
        public_key: "pk-abc",
      },
    });
    const out = JSON.parse(redactFrame(frame, [])) as { result: Record<string, unknown> };
    expect(out.result.auth).toEqual({ claude: { signed_in: true, method: "oauth" }, codex: { signed_in: false } });
    expect(out.result.token).toEqual({ kind: "<redacted>", expires: 5 });
    expect(out.result).toMatchObject({ sort_key: "b-001", public_key: "pk-abc" });
  });

  it("maps a bare model alias (a family name a CLI resolves itself) to a stand-in too", () => {
    // Core's capability list names aliases as ids; "opus" and friends must not reach a cassette.
    const frame = JSON.stringify({
      v: 1,
      id: 4,
      ok: true,
      result: { models: [{ id: "opus", provider: "x" }, { id: "sonnet" }, { id: "haiku" }, { id: "fable" }], note: "pick opus or sonnet" },
    });
    const out = redactFrame(frame, []);
    expect(out).not.toMatch(/\b(opus|sonnet|haiku|fable)\b/i);
    const r = JSON.parse(out) as { result: { models: { id: string }[]; note: string } };
    expect(new Set(r.result.models.map((m) => m.id)).size).toBe(4);
    expect(r.result.note).toBe(`pick ${r.result.models[0]?.id ?? ""} or ${r.result.models[1]?.id ?? ""}`);
  });

  it("maps each real model id to its own stable stand-in, in id fields and in free text alike", () => {
    // Made-up ids in the shape of Core's model lists (no real model is named here).
    const frame = JSON.stringify({
      v: 1,
      id: 3,
      ok: true,
      result: {
        models: [{ id: "claude-opus-0-1" }, { id: "claude-sonnet-0-2" }, { id: "gpt-0.3" }, { id: "mock-model" }],
        note: "The default is claude-opus-0-1.",
      },
    });
    const out = redactFrame(frame, []);
    expect(out).not.toMatch(/claude-(opus|sonnet)|gpt-0/);
    const r = JSON.parse(out) as { result: { models: { id: string }[]; note: string } };
    const ids = r.result.models.map((m) => m.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids[3]).toBe("mock-model");
    expect(r.result.note).toBe(`The default is ${ids[0] ?? ""}.`);
  });
});

describe("recorder", () => {
  it("forwards both ways with the real key upstream, and saves a redacted cassette", async () => {
    const core = await fakeCore();
    const rec: Recorder = keep(await startRecorder({ upstream: core.url, token: REAL }));
    const got = await session(rec.url);
    expect(got.status).toEqual({ version: "1.2.3", sessions: 2 });
    core.sendRaw(JSON.stringify({ v: 1, event: "screen.frame", data: { b64: B64, auth: { password: "p" } } }));
    await sleep(100);
    const cassette = rec.cassette();
    const text = JSON.stringify(cassette);
    for (const secret of [REAL, "abc-def", "sk-1", B64.slice(0, 40), '"p"']) expect(text).not.toContain(secret);
    expect(cassette.frames.some((f) => f.dir === "send" && f.text.includes('"method":"status.get"'))).toBe(true);
    expect(cassette.frames.some((f) => f.dir === "recv" && f.text.includes('"version":"1.2.3"'))).toBe(true);
    // The raw log keeps the bytes (for byte-for-byte comparisons in tests), never saved to disk.
    expect(rec.raw().some((f) => f.text.includes(B64))).toBe(true);
  });
});

describe("recorder secrets", () => {
  it("never treats the client's own key as a secret: a short one cannot corrupt the cassette", async () => {
    const core = await fakeCore();
    core.core.handle("status.get", () => ({ version: "1.2.3", note: "exec x" }));
    const rec = keep(await startRecorder({ upstream: core.url, token: REAL }));
    const link = new WsLink({ url: rec.url, token: "x" });
    await link.connect();
    await link.callRaw("status.get", {});
    link.close();
    await sleep(50);
    expect(rec.cassette().frames.map((f) => f.text)).toEqual(rec.raw().map((f) => f.text));
  });
});

describe("cassette daemon", () => {
  it("replays a cassette to WsLink: Core's frames as recorded, replies re-addressed to the client's ids", async () => {
    const core = await fakeCore();
    const rec = keep(await startRecorder({ upstream: core.url, token: REAL }));
    const live = await session(rec.url);
    const cassette = rec.cassette();

    const replay: CassetteDaemon = keep(await startCassetteDaemon(cassette));
    const check = keep(await startRecorder({ upstream: replay.url, token: "unused" }));
    const again = await session(check.url);
    expect(replay.mismatches()).toEqual([]);
    expect(again.status).toEqual(live.status);
    const sent = (c: Cassette) => c.frames.filter((f) => f.dir === "recv").map((f) => f.text);
    expect(check.raw().filter((f) => f.dir === "recv").map((f) => f.text)).toEqual(sent(cassette));
  });

  /** A raw client: sends frames, collects what comes back. */
  async function raw(url: string) {
    const ws = new WebSocket(`${url}?token=x`);
    const got: Record<string, unknown>[] = [];
    ws.on("message", (b) => got.push(JSON.parse(rawText(b)) as Record<string, unknown>));
    await new Promise((r) => ws.once("open", r));
    const replyTo = async (id: number) => {
      for (let i = 0; i < 100 && !got.some((f) => f.id === id); i++) await sleep(20);
      return got.find((f) => f.id === id);
    };
    return { ws, got, replyTo, send: (method: string, params: Record<string, unknown>, id: number) => { ws.send(JSON.stringify({ v: 1, id, method, params })); } };
  }

  it("starts over for each connection, matches by method and params, and answers with the client's own ids", async () => {
    const core = await fakeCore();
    const rec = keep(await startRecorder({ upstream: core.url, token: REAL }));
    await session(rec.url);
    const replay = keep(await startCassetteDaemon(rec.cassette()));
    for (const base of [100, 200]) {
      const c = await raw(replay.url);
      c.send("status.get", {}, base + 1);
      c.send("echo.secret", {}, base + 2);
      expect(await c.replyTo(base + 1)).toMatchObject({ ok: true, result: { version: "1.2.3", sessions: 2 } });
      expect(await c.replyTo(base + 2)).toMatchObject({ ok: true, result: { nested: { api_key: "<redacted>" } } });
      c.ws.close();
    }
    expect(replay.mismatches()).toEqual([]);
  });

  it("answers concurrent calls whatever order they come in (a queue per method and params)", async () => {
    const core = await fakeCore();
    const rec = keep(await startRecorder({ upstream: core.url, token: REAL }));
    await session(rec.url);
    const replay = keep(await startCassetteDaemon(rec.cassette()));
    const c = await raw(replay.url);
    c.send("echo.secret", { request_id: "fresh-one" }, 7);
    c.send("status.get", {}, 3);
    expect(await c.replyTo(3)).toMatchObject({ ok: true, result: { version: "1.2.3" } });
    expect(await c.replyTo(7)).toMatchObject({ ok: true });
    c.ws.close();
    expect(replay.mismatches()).toEqual([]);
  });

  it("the recorder tags frames with their connection, and the k-th replayed connection gets the k-th recorded one", async () => {
    const core = await fakeCore();
    let n = 0;
    core.core.handle("status.get", () => ({ n: ++n }));
    const rec = keep(await startRecorder({ upstream: core.url, token: REAL }));
    await session(rec.url);
    await session(rec.url);
    await sleep(50);
    const cassette = rec.cassette();
    expect(new Set(cassette.frames.map((f) => f.conn))).toEqual(new Set([0, 1]));
    const replay = keep(await startCassetteDaemon(cassette));
    for (const want of [1, 2]) {
      const c = await raw(replay.url);
      c.send("status.get", {}, 1);
      expect(await c.replyTo(1)).toMatchObject({ result: { n: want } });
      c.ws.close();
      await sleep(20);
    }
    expect(replay.mismatches()).toEqual([]);
  });

  it("reports a client that strays from the cassette instead of answering it", async () => {
    const cassette: Cassette = {
      version: 1,
      name: "tiny",
      frames: [
        { dir: "send", text: JSON.stringify({ v: 1, id: 1, method: "ping", params: {} }) },
        { dir: "recv", text: JSON.stringify({ v: 1, id: 1, ok: true, result: {} }) },
      ],
    };
    const replay = keep(await startCassetteDaemon(cassette));
    const ws = new WebSocket(`${replay.url}?token=x`);
    await new Promise((r) => ws.once("open", r));
    const closed = new Promise<number>((r) => ws.once("close", (code) => { r(code); }));
    ws.send(JSON.stringify({ v: 1, id: 1, method: "session.delete", params: {} }));
    expect(await closed).toBe(1011);
    expect(replay.mismatches()[0]).toMatch(/session\.delete/);
  });
});

describe("cassette daemon stalls", () => {
  it("fails loudly when a reply waits on a request that never comes: the blocking frame is reported and the socket closed with 1011", async () => {
    const req = (id: number, method: string) => ({ dir: "send" as const, text: JSON.stringify({ v: 1, id, method, params: {} }) });
    const res = (id: number) => ({ dir: "recv" as const, text: JSON.stringify({ v: 1, id, ok: true, result: {} }) });
    const cassette: Cassette = { version: 1, name: "stall", frames: [req(1, "ping"), res(1), req(2, "ui.prefs.get"), res(2), req(3, "approval.list"), res(3)] };
    const replay = keep(await startCassetteDaemon(cassette, { stallMs: 100 }));
    const ws = new WebSocket(`${replay.url}?token=x`);
    await new Promise((r) => ws.once("open", r));
    const closed = new Promise<number>((r) => ws.once("close", (code) => { r(code); }));
    // approval.list is in the cassette, but its reply waits behind ui.prefs.get, which never comes.
    ws.send(JSON.stringify({ v: 1, id: 7, method: "ping", params: {} }));
    ws.send(JSON.stringify({ v: 1, id: 8, method: "approval.list", params: {} }));
    expect(await closed).toBe(1011);
    expect(replay.mismatches().join("\n")).toMatch(/stalled.*ui\.prefs\.get/);
  });
});

describe("committed cassettes", () => {
  const names = listCassettes();

  it("there is at least one, recorded from a live jarvisd", () => {
    expect(names.length).toBeGreaterThan(0);
  });

  it.each(names)("%s is redacted by the recorder's own rules (nothing left to hide)", (name) => {
    const cassette = readCassette(name);
    expect(redactCassette(cassette)).toEqual(cassette);
  });

  it.each(names)("%s holds no secret-looking value, base64 blob, provider key or real model id", (name) => {
    const text = readFileSync(`${CASSETTE_DIR}/${name}`, "utf8");
    expect(text).not.toMatch(/\\"[\w-]*(token|api_?key|password|secret|pin)s?\\":\\"(?!<redacted>)/i);
    expect(text).not.toMatch(/[A-Za-z0-9+/]{200,}={0,2}/);
    expect(text).not.toMatch(/\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|xox[abprs]-[\w-]{10,}|AIza[\w-]{30,})/);
    expect(text).not.toMatch(/\b(claude-(opus|sonnet|haiku|fable)|gpt-\d|gemini-\d|o\d-mini|mistral-(large|small|medium)|grok-\d|deepseek-)/i);
  });

  it.each(names)("%s replays byte-for-byte to a client that sends the same frames", async (name) => {
    const cassette = readCassette(name);
    const replay = keep(await startCassetteDaemon(cassette));
    const ws = new WebSocket(`${replay.url}?token=x`);
    const got: string[] = [];
    ws.on("message", (raw) => got.push(rawText(raw)));
    await new Promise((r) => ws.once("open", r));
    for (const f of cassette.frames.filter((x) => x.dir === "send")) ws.send(f.text);
    const want = cassette.frames.filter((x) => x.dir === "recv").map((x) => x.text);
    for (let i = 0; i < 100 && got.length < want.length; i++) await sleep(20);
    ws.close();
    expect(replay.mismatches()).toEqual([]);
    expect(got).toEqual(want);
  });
});
