/** F13: the desktop bridge maps the client onto Core's phone.event, phone.http and phone.mcp (ARCHITECTURE 4.6). */
import { describe, expect, it, vi } from "vitest";
import { CoreError } from "../contractA/errors";
import type { CoreEvent, LinkState } from "../link/CoreLink";
import { PhoneError } from "./AgentPhoneClient";
import { CorePhoneBridge, type PhoneLink } from "./CorePhoneBridge";

type Handler = (params: Record<string, unknown>) => unknown;

function fakeLink(handlers: Record<string, Handler> = {}) {
  const events = new Set<(e: CoreEvent) => void>();
  const states = new Set<(s: LinkState) => void>();
  const calls: [string, Record<string, unknown>][] = [];
  let state: LinkState = "connected";
  const call = vi.fn((method: string, params: Record<string, unknown>) => {
    calls.push([method, params]);
    const h = handlers[method];
    if (!h) return Promise.resolve(method === "phone.event.subscribe" ? { ok: true, subscribed: params.on, bridge_connected: true } : {});
    try {
      return Promise.resolve(h(params));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
  const link = {
    get state() { return state; },
    call,
    onEvent: (fn: (e: CoreEvent) => void) => { events.add(fn); return () => { events.delete(fn); }; },
    onState: (fn: (s: LinkState) => void) => { states.add(fn); return () => { states.delete(fn); }; },
  } as unknown as PhoneLink;
  return {
    link,
    calls,
    emit: (e: CoreEvent) => { for (const fn of [...events]) fn(e); },
    setState: (s: LinkState) => { state = s; for (const fn of [...states]) fn(s); },
    listeners: () => events.size + states.size,
  };
}

const record = (id: string, state: string, from = "100", to = "101") => ({ id, from_extension: from, to_extension: to, state });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("CorePhoneBridge", () => {
  it("start subscribes to phone.event and reports whether Core's bridge is up", async () => {
    const f = fakeLink({ "phone.event.subscribe": () => ({ ok: true, subscribed: true, bridge_connected: false }) });
    const b = new CorePhoneBridge(f.link);
    await b.start();
    expect(f.calls).toEqual([["phone.event.subscribe", { on: true }]]);
    expect(b.state().connection).toBe("offline");
    expect(b.kind).toBe("core");
  });

  it("re-subscribes after every reconnect, and stop unsubscribes and lets go of the link", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.start();
    expect(b.state().connection).toBe("online");
    f.setState("offline");
    expect(b.state().connection).toBe("offline");
    f.setState("connected");
    await flush();
    expect(f.calls.filter(([m]) => m === "phone.event.subscribe")).toHaveLength(2);
    expect(b.state().connection).toBe("online");
    b.stop();
    await flush();
    expect(f.calls.at(-1)).toEqual(["phone.event.subscribe", { on: false }]);
    expect(f.listeners()).toBe(0);
  });

  it("phone.event frames drive the state and reach events(); other events and bad frames do nothing", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.start();
    const seen: string[] = [];
    const off = b.events((fr) => seen.push(fr.type));
    const states = vi.fn();
    b.subscribe(states);
    f.emit({ event: "phone.event", data: { type: "incoming_call", call: record("c1", "ringing", "101", "100") } });
    f.emit({ event: "session.message", data: { type: "incoming_call" } });
    expect(() => { f.emit({ event: "phone.event", data: { type: "call_state" } }); }).not.toThrow();
    f.emit({ event: "phone.event", data: "not an object" });
    expect(b.state().incoming).toBe("c1");
    expect(seen).toEqual(["incoming_call"]);
    expect(states).toHaveBeenCalledTimes(1);
    off();
    f.emit({ event: "phone.event", data: { type: "call_end", callId: "c1" } });
    expect(seen).toEqual(["incoming_call"]);
    expect(b.state().calls.c1?.state).toBe("ended");
  });

  it("dial posts /api/dial through phone.http and adds the call it gets back", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 201, data: record("c2", "ringing") }) });
    const b = new CorePhoneBridge(f.link);
    await b.dial("101", "From the app");
    expect(f.calls).toEqual([["phone.http", { method: "POST", path: "/api/dial", body: { fromExtension: "100", toExtension: "101", reason: "From the app" } }]]);
    expect(b.state().calls.c2).toMatchObject({ state: "ringing", direction: "out", peer: "101" });
  });

  it("accept, reject and end post to the call's REST verbs with my extension", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 200, data: {} }) });
    const b = new CorePhoneBridge(f.link, { extension: "100" });
    await b.accept("c1");
    await b.reject("a/b", "busy");
    await b.end("c1");
    expect(f.calls).toEqual([
      ["phone.http", { method: "POST", path: "/api/calls/c1/accept", body: { extension: "100" } }],
      ["phone.http", { method: "POST", path: "/api/calls/a%2Fb/reject", body: { extension: "100", reason: "busy" } }],
      ["phone.http", { method: "POST", path: "/api/calls/c1/end", body: { extension: "100" } }],
    ]);
  });

  it("a non-2xx status is an http_<status> PhoneError with the server's error", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 403, data: { error: "caller 100 is not allowed" } }) });
    const b = new CorePhoneBridge(f.link);
    const err = await b.dial("101").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneError);
    expect(err).toMatchObject({ code: "http_403", message: "caller 100 is not allowed" });
  });

  it("Core's phone errors keep their code", async () => {
    const f = fakeLink({ "phone.http": () => { throw new CoreError("phone_not_configured", "phone subsystem is not set up"); } });
    const b = new CorePhoneBridge(f.link);
    await expect(b.end("c1")).rejects.toMatchObject({ name: "PhoneError", code: "phone_not_configured" });
  });

  it("say sends text into the call through phone.mcp send_call_message", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.say("c1", "check the build");
    expect(f.calls).toEqual([["phone.mcp", { name: "send_call_message", arguments: { call_id: "c1", message: "check the build", from_extension: "100" } }]]);
  });

  it("push to talk buffers PCM16, sends it to /api/audio/stt on release and says the words", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 200, data: { transcript: { id: "t1" }, stt: { text: "hello there" } } }) });
    const b = new CorePhoneBridge(f.link);
    await b.pttStart("c1");
    await b.pttChunk("c1", new Uint8Array([1, 2]));
    await b.pttChunk("c1", new Uint8Array([3]));
    await expect(b.pttEnd("c1")).resolves.toBe("hello there");
    expect(f.calls).toEqual([
      ["phone.http", { method: "POST", path: "/api/audio/stt", body: { callId: "c1", fromExtension: "100", audioBase64: "AQID", audioFormat: "pcm_s16le", sampleRate: 16000, channels: 1 } }],
      ["phone.mcp", { name: "send_call_message", arguments: { call_id: "c1", message: "hello there", from_extension: "100" } }],
    ]);
  });

  it("push to talk with no words says nothing; a chunk or release without a start is refused", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 200, data: { stt: { text: "  " } } }) });
    const b = new CorePhoneBridge(f.link);
    await b.pttStart("c1");
    await expect(b.pttEnd("c1")).resolves.toBe("");
    expect(f.calls.some(([m]) => m === "phone.mcp")).toBe(false);
    await expect(b.pttChunk("c1", new Uint8Array([1]))).rejects.toMatchObject({ code: "bad_state" });
    await expect(b.pttEnd("c1")).rejects.toMatchObject({ code: "bad_state" });
  });

  it("screening take over and end go through the twilio screening tools", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.screeningTakeOver("c9");
    await b.screeningEnd("c9");
    expect(f.calls).toEqual([
      ["phone.mcp", { name: "twilio_screening_take_over", arguments: { call_id: "c9" } }],
      ["phone.mcp", { name: "twilio_screening_end", arguments: { call_id: "c9" } }],
    ]);
  });

  it("messages, reply and markRead use the messages REST", async () => {
    const list = [{ id: "m1", from_extension: "101", body: "PR is green", status: "unread" }];
    const f = fakeLink({ "phone.http": (p) => (p.method === "GET" ? { status: 200, data: list } : { status: 200, data: {} }) });
    const b = new CorePhoneBridge(f.link);
    await expect(b.messages()).resolves.toEqual(list);
    expect(b.state().messages.m1).toMatchObject({ body: "PR is green" });
    await b.reply("m1", { text: "thanks" });
    await b.reply("m1", { option: "Yes" });
    await b.markRead("m1");
    expect(f.calls).toEqual([
      ["phone.http", { method: "GET", path: "/api/messages?extension=100&limit=100" }],
      ["phone.http", { method: "POST", path: "/api/messages/m1/reply", body: { response_text: "thanks" } }],
      ["phone.http", { method: "POST", path: "/api/messages/m1/reply", body: { selected_option: "Yes" } }],
      ["phone.http", { method: "POST", path: "/api/messages/m1/read", body: {} }],
    ]);
  });

  it("says what it can do on the desktop", () => {
    expect(new CorePhoneBridge(fakeLink().link).capabilities).toEqual({ ptt: "upload", screening: true, nativeAudio: false });
  });
});
