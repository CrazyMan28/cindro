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
import { CASSETTE_DIR, listCassettes, readCassette, redactFrame, type Cassette } from "../../fake-daemon/cassette";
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

  it.each(names)("%s is redacted", (name) => {
    const text = readFileSync(`${CASSETTE_DIR}/${name}`, "utf8");
    expect(text).not.toMatch(/"(token|admin_token|api_key|password|secret|recovery_pin)"\s*:\s*"(?!<redacted>)/i);
    expect(text).not.toMatch(/[A-Za-z0-9+/]{200,}={0,2}/);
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
