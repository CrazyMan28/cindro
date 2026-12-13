/** F13: the Android bridge's contract with the cindro-phone Kotlin plugin (A06), via a mocked plugin. */
import { describe, expect, it, vi } from "vitest";
import { PhoneError } from "./AgentPhoneClient";
import { NativePhoneBridge, type PhoneConnection, type PhonePlugin } from "./NativePhoneBridge";

function mockPlugin(over: { send?: PhonePlugin["send"]; http?: PhonePlugin["http"]; pttEnd?: PhonePlugin["pttEnd"] } = {}) {
  const frameFns = new Set<(json: string) => void>();
  const connFns = new Set<(c: PhoneConnection) => void>();
  const sent: unknown[] = [];
  const mocks = {
    start: vi.fn<PhonePlugin["start"]>(() => Promise.resolve()),
    stop: vi.fn<PhonePlugin["stop"]>(() => Promise.resolve()),
    send: vi.fn<PhonePlugin["send"]>(over.send ?? ((json: string) => { sent.push(JSON.parse(json)); return Promise.resolve(); })),
    http: vi.fn<PhonePlugin["http"]>(over.http ?? (() => Promise.resolve({ status: 200, data: {} }))),
    pttStart: vi.fn<PhonePlugin["pttStart"]>(() => Promise.resolve()),
    pttEnd: vi.fn<PhonePlugin["pttEnd"]>(over.pttEnd ?? (() => Promise.resolve(""))),
  };
  const plugin: PhonePlugin = {
    ...mocks,
    onFrame: (fn) => { frameFns.add(fn); return () => { frameFns.delete(fn); }; },
    onConnection: (fn) => { connFns.add(fn); return () => { connFns.delete(fn); }; },
  };
  return {
    plugin,
    mocks,
    sent,
    frame: (raw: unknown) => { for (const fn of [...frameFns]) fn(typeof raw === "string" ? raw : JSON.stringify(raw)); },
    connection: (c: PhoneConnection) => { for (const fn of [...connFns]) fn(c); },
    listeners: () => frameFns.size + connFns.size,
  };
}

const opts = { serverUrl: "http://100.64.0.2:8799", extension: "100" };

describe("NativePhoneBridge", () => {
  it("start hands the plugin the server and extension, never a token", async () => {
    const m = mockPlugin();
    const b = new NativePhoneBridge(m.plugin, opts);
    await b.start();
    expect(m.mocks.start).toHaveBeenCalledWith({ serverUrl: "http://100.64.0.2:8799", extension: "100" });
    expect(JSON.stringify(m.mocks.start.mock.calls)).not.toMatch(/token/i);
    expect(b.kind).toBe("native");
  });

  it("the plugin's connection and frames drive the state; bad frames are dropped", async () => {
    const m = mockPlugin();
    const b = new NativePhoneBridge(m.plugin, opts);
    await b.start();
    m.connection("authenticating");
    expect(b.state().connection).toBe("connecting");
    m.connection("online");
    expect(b.state().connection).toBe("online");
    const seen: string[] = [];
    b.events((f) => seen.push(f.type));
    m.frame({ type: "incoming_call", call: { id: "c1", from_extension: "101", to_extension: "100", state: "ringing" } });
    m.frame("{garbage");
    m.frame({ type: "nope" });
    expect(b.state().incoming).toBe("c1");
    expect(seen).toEqual(["incoming_call"]);
  });

  it("each action is one validated frame through send", async () => {
    const m = mockPlugin();
    const b = new NativePhoneBridge(m.plugin, opts);
    await b.dial("101", "From the app");
    await b.accept("c1");
    await b.reject("c1", "busy");
    await b.end("c1");
    await b.say("c1", "hello");
    await b.screeningTakeOver("c9");
    await b.screeningEnd("c9");
    await b.markRead("m1");
    expect(m.sent).toEqual([
      { type: "dial", fromExtension: "100", toExtension: "101", reason: "From the app" },
      { type: "call_accept", callId: "c1", extension: "100" },
      { type: "call_reject", callId: "c1", extension: "100", reason: "busy" },
      { type: "call_end", callId: "c1", extension: "100" },
      { type: "call_message", callId: "c1", fromExtension: "100", content: "hello" },
      { type: "screening_take_over", callId: "c9", extension: "100" },
      { type: "screening_end", callId: "c9", extension: "100" },
      { type: "device_message_read", messageId: "m1" },
    ]);
  });

  it("an invalid action never reaches the plugin", async () => {
    const m = mockPlugin();
    const b = new NativePhoneBridge(m.plugin, opts);
    await expect(b.dial("1")).rejects.toMatchObject({ name: "PhoneError", code: "bad_frame" });
    await expect(b.say("c1", "")).rejects.toMatchObject({ code: "bad_frame" });
    expect(m.mocks.send).not.toHaveBeenCalled();
  });

  it("a send the plugin refuses keeps its code", async () => {
    const m = mockPlugin({ send: () => Promise.reject(Object.assign(new Error("socket closed"), { code: "phone_unreachable" })) });
    const b = new NativePhoneBridge(m.plugin, opts);
    const err = await b.end("c1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneError);
    expect(err).toMatchObject({ code: "phone_unreachable", message: "socket closed" });
  });

  it("push to talk uses the native mic: start and release go to the plugin, chunks are refused", async () => {
    const m = mockPlugin({ pttEnd: () => Promise.resolve("on my way") });
    const b = new NativePhoneBridge(m.plugin, opts);
    await b.pttStart("c1");
    expect(m.mocks.pttStart).toHaveBeenCalledWith({ callId: "c1" });
    await expect(b.pttChunk("c1", new Uint8Array([1]))).rejects.toMatchObject({ code: "unsupported" });
    await expect(b.pttEnd("c1")).resolves.toBe("on my way");
    expect(m.mocks.pttEnd).toHaveBeenCalledWith({ callId: "c1" });
    expect(b.capabilities).toEqual({ ptt: "native", screening: true, nativeAudio: true });
  });

  it("messages and reply use the plugin's REST", async () => {
    const list = [{ id: "m1", body: "PR is green" }];
    const m = mockPlugin({ http: (r) => Promise.resolve(r.method === "GET" ? { status: 200, data: list } : { status: 404, data: { error: "message_not_found" } }) });
    const b = new NativePhoneBridge(m.plugin, opts);
    await expect(b.messages()).resolves.toEqual(list);
    await expect(b.reply("m9", { text: "hi" })).rejects.toMatchObject({ code: "http_404", message: "message_not_found" });
    expect(m.mocks.http.mock.calls).toEqual([
      [{ method: "GET", path: "/api/messages?extension=100&limit=100" }],
      [{ method: "POST", path: "/api/messages/m9/reply", body: { response_text: "hi" } }],
    ]);
  });

  it("stop stops the plugin and lets go of its listeners", async () => {
    const m = mockPlugin();
    const b = new NativePhoneBridge(m.plugin, opts);
    await b.start();
    b.stop();
    expect(m.mocks.stop).toHaveBeenCalled();
    expect(m.listeners()).toBe(0);
  });
});
