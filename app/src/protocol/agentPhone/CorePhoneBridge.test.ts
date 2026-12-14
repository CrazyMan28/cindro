/** F13: the desktop bridge maps the client onto Core's phone.event, phone.ws.send and phone.http (ARCHITECTURE 4.6). */
import { describe, expect, it, vi } from "vitest";
import { CoreError } from "../contractA/errors";
import type { CoreEvent, LinkState } from "../link/CoreLink";
import { PhoneError } from "./AgentPhoneClient";
import { CorePhoneBridge, MAX_PTT_BYTES, type PhoneLink } from "./CorePhoneBridge";

type Handler = (params: Record<string, unknown>) => unknown;

function fakeLink(handlers: Record<string, Handler> = {}) {
  const events = new Set<(e: CoreEvent) => void>();
  const states = new Set<(s: LinkState) => void>();
  const calls: [string, Record<string, unknown>][] = [];
  let state: LinkState = "connected";
  const call = vi.fn((method: string, params: Record<string, unknown>) => {
    calls.push([method, params]);
    const h = handlers[method];
    if (!h) {
      if (method === "phone.event.subscribe") return Promise.resolve({ ok: true, subscribed: params.on, bridge_connected: true });
      if (method === "phone.ws.send") return Promise.resolve({ ok: true, type: (params.frame as { type?: unknown } | undefined)?.type });
      return Promise.resolve({});
    }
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

  it("dial, accept, reject and end are frames on Core's socket through phone.ws.send (review #1, B1)", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link, { extension: "100" });
    await b.dial("101", "From the app");
    await b.accept("c1");
    await b.reject("a/b", "busy");
    await b.end("c1");
    expect(f.calls).toEqual([
      ["phone.ws.send", { frame: { type: "dial", fromExtension: "100", toExtension: "101", reason: "From the app" } }],
      ["phone.ws.send", { frame: { type: "call_accept", callId: "c1", extension: "100" } }],
      ["phone.ws.send", { frame: { type: "call_reject", callId: "a/b", extension: "100", reason: "busy" } }],
      ["phone.ws.send", { frame: { type: "call_end", callId: "c1", extension: "100" } }],
    ]);
    // The hub answers with frames (dial_result, call_accept, call_end); nothing is made up here.
    expect(b.state().order).toEqual([]);
  });

  it("a frame this app may not send is bad_frame and is never handed to Core", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await expect(b.dial("not an extension")).rejects.toMatchObject({ name: "PhoneError", code: "bad_frame" });
    await expect(b.say("c1", "   ")).rejects.toMatchObject({ code: "bad_frame" });
    expect(f.calls).toEqual([]);
  });

  it("Core's refusals keep their code; a Core without phone.ws.send is unsupported", async () => {
    const f = fakeLink({ "phone.ws.send": () => { throw new CoreError("phone_not_connected", "the phone socket is not up yet"); } });
    const b = new CorePhoneBridge(f.link);
    await expect(b.end("c1")).rejects.toMatchObject({ name: "PhoneError", code: "phone_not_connected" });
    const old = new CorePhoneBridge(fakeLink({ "phone.ws.send": () => { throw new CoreError("unknown_method", "unknown method: phone.ws.send"); } }).link);
    await expect(old.accept("c1")).rejects.toMatchObject({ code: "unsupported" });
  });

  it("say is a call_message frame and adds my own line, which the hub never sends back (review #5, S3)", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.start();
    f.emit({ event: "phone.event", data: { type: "call_accept", callId: "c1", call: record("c1", "active", "101", "100") } });
    const frames = vi.fn();
    b.events(frames);
    await b.say("c1", " check the build ");
    expect(f.calls.at(-1)).toEqual(["phone.ws.send", { frame: { type: "call_message", callId: "c1", fromExtension: "100", content: "check the build" } }]);
    expect(b.state().calls.c1?.lines).toEqual([{ from: "100", text: "check the build", mine: true }]);
    expect(frames).not.toHaveBeenCalled();
  });

  it("a say Core refuses adds no line", async () => {
    const f = fakeLink({ "phone.ws.send": () => { throw new CoreError("phone_unreachable", "down"); } });
    const b = new CorePhoneBridge(f.link);
    await b.start();
    f.emit({ event: "phone.event", data: { type: "call_accept", callId: "c1", call: record("c1", "active", "101", "100") } });
    await expect(b.say("c1", "hello")).rejects.toMatchObject({ code: "phone_unreachable" });
    expect(b.state().calls.c1?.lines).toEqual([]);
  });

  it("push to talk buffers PCM16, sends it to /api/audio/stt on release and says the words as my line", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 200, data: { transcript: { id: "t1" }, stt: { text: "hello there" } } }) });
    const b = new CorePhoneBridge(f.link);
    await b.start();
    f.emit({ event: "phone.event", data: { type: "call_accept", callId: "c1", call: record("c1", "active", "101", "100") } });
    f.calls.length = 0;
    await b.pttStart("c1");
    await b.pttChunk("c1", new Uint8Array([1, 2]));
    await b.pttChunk("c1", new Uint8Array([3]));
    await expect(b.pttEnd("c1")).resolves.toBe("hello there");
    expect(f.calls).toEqual([
      ["phone.http", { method: "POST", path: "/api/audio/stt", body: { callId: "c1", fromExtension: "100", audioBase64: "AQID", audioFormat: "pcm_s16le", sampleRate: 16000, channels: 1 } }],
      ["phone.ws.send", { frame: { type: "call_message", callId: "c1", fromExtension: "100", content: "hello there" } }],
    ]);
    expect(b.state().calls.c1?.lines).toEqual([{ from: "100", text: "hello there", mine: true }]);
  });

  it("push to talk with no words says nothing; a chunk or release without a start is refused", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 200, data: { stt: { text: "  " } } }) });
    const b = new CorePhoneBridge(f.link);
    await b.pttStart("c1");
    await expect(b.pttEnd("c1")).resolves.toBe("");
    expect(f.calls.some(([m]) => m === "phone.ws.send")).toBe(false);
    await expect(b.pttChunk("c1", new Uint8Array([1]))).rejects.toMatchObject({ code: "bad_state" });
    await expect(b.pttEnd("c1")).rejects.toMatchObject({ code: "bad_state" });
  });

  it("push to talk past the upload cap is ptt_too_long and keeps what was recorded (review #8)", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 200, data: { stt: { text: "the first part" } } }) });
    const b = new CorePhoneBridge(f.link);
    expect(MAX_PTT_BYTES).toBe(778_240);
    await b.pttStart("c1");
    await b.pttChunk("c1", new Uint8Array(MAX_PTT_BYTES - 2));
    await expect(b.pttChunk("c1", new Uint8Array(4))).rejects.toMatchObject({ name: "PhoneError", code: "ptt_too_long" });
    await b.pttChunk("c1", new Uint8Array(2));
    await expect(b.pttEnd("c1")).resolves.toBe("the first part");
    const body = f.calls[0]?.[1].body as { audioBase64: string };
    expect(atob(body.audioBase64)).toHaveLength(MAX_PTT_BYTES);
  });

  it("when the words cannot be said after speech to text, the error carries them (review #8)", async () => {
    const f = fakeLink({
      "phone.http": () => ({ status: 200, data: { stt: { text: "hello there" } } }),
      "phone.ws.send": () => { throw new CoreError("phone_unreachable", "down"); },
    });
    const b = new CorePhoneBridge(f.link);
    await b.pttStart("c1");
    const err = await b.pttEnd("c1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneError);
    expect(err).toMatchObject({ code: "phone_unreachable", heard: "hello there" });
  });

  it("screening take over and end are frames too", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.screeningTakeOver("c9");
    await b.screeningEnd("c9");
    expect(f.calls).toEqual([
      ["phone.ws.send", { frame: { type: "screening_take_over", callId: "c9", extension: "100" } }],
      ["phone.ws.send", { frame: { type: "screening_end", callId: "c9", extension: "100" } }],
    ]);
    expect(f.calls.some(([m]) => m === "phone.mcp")).toBe(false);
  });

  it("the hub's refusal of a frame arrives as state.lastError (review #10)", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.start();
    f.emit({ event: "phone.event", data: { type: "error", message: "call cannot be accepted from state ended" } });
    expect(b.state().lastError).toEqual({ message: "call cannot be accepted from state ended" });
  });

  it("follows Core's bridge_state events, and any phone frame means the bridge is up (review #7, S5)", async () => {
    const f = fakeLink({ "phone.event.subscribe": () => ({ ok: true, subscribed: true, bridge_connected: false }) });
    const b = new CorePhoneBridge(f.link);
    const frames = vi.fn();
    b.events(frames);
    await b.start();
    expect(b.state().connection).toBe("offline");
    f.emit({ event: "phone.event", data: { type: "bridge_state", connected: true } });
    expect(b.state().connection).toBe("online");
    f.emit({ event: "phone.event", data: { type: "bridge_state", connected: false } });
    expect(b.state().connection).toBe("offline");
    f.emit({ event: "phone.event", data: { type: "incoming_call", call: record("c1", "ringing", "101", "100") } });
    expect(b.state().connection).toBe("online");
    expect(frames).toHaveBeenCalledTimes(1);
  });

  it("at subscribe, bridge_ready (authenticated) wins over bridge_connected (socket open)", async () => {
    const f = fakeLink({ "phone.event.subscribe": () => ({ ok: true, subscribed: true, bridge_connected: true, bridge_ready: false }) });
    const b = new CorePhoneBridge(f.link);
    await b.start();
    expect(b.state().connection).toBe("offline");
  });

  it("when the bridge comes back, live calls are checked against the server (review #7, S5)", async () => {
    const f = fakeLink({
      "phone.http": (p) => {
        if (p.path === "/api/calls/c1") return { status: 200, data: { ...record("c1", "ended", "101", "100"), messages: [], transcripts: [] } };
        if (p.path === "/api/calls/c2") return { status: 404, data: { error: "call_not_found" } };
        return { status: 200, data: record("c3", "active", "100", "102") };
      },
    });
    const b = new CorePhoneBridge(f.link);
    await b.start();
    f.emit({ event: "phone.event", data: { type: "call_accept", callId: "c1", call: record("c1", "active", "101", "100") } });
    f.emit({ event: "phone.event", data: { type: "incoming_call", call: record("c2", "ringing", "103", "100") } });
    f.emit({ event: "phone.event", data: { type: "call_accept", callId: "c3", call: record("c3", "active", "100", "102") } });
    f.emit({ event: "phone.event", data: { type: "bridge_state", connected: false } });
    f.calls.length = 0;
    f.emit({ event: "phone.event", data: { type: "bridge_state", connected: true } });
    await flush();
    await flush();
    expect(f.calls.map(([m, p]) => `${m} ${String(p.method)} ${String(p.path)}`)).toEqual([
      "phone.http GET /api/calls/c1",
      "phone.http GET /api/calls/c2",
      "phone.http GET /api/calls/c3",
    ]);
    expect(b.state().calls.c1?.state).toBe("ended");
    expect(b.state().calls.c2?.state).toBe("failed");
    expect(b.state().calls.c3?.state).toBe("active");
    expect(b.state().active).toBe("c3");
    expect(b.state().incoming).toBeUndefined();
  });

  it("stop leaves the connection idle (review #9)", async () => {
    const f = fakeLink();
    const b = new CorePhoneBridge(f.link);
    await b.start();
    expect(b.state().connection).toBe("online");
    b.stop();
    expect(b.state().connection).toBe("idle");
  });

  it("messages, reply and markRead use the messages REST and keep the store current (review #13, #17)", async () => {
    const m1 = { id: "m1", thread_id: "t1", from_extension: "101", to_extension: "100", title: "Build", body: "PR is green", priority: "normal", status: "delivered", requires_response: 1, response_options: "[\"Yes\",\"No\"]" };
    const answer = { id: "m2", thread_id: "t1", from_extension: "100", to_extension: "101", title: "Re: Build", body: "thanks", priority: "normal", status: "queued", requires_response: 0, response_options: "[]" };
    const f = fakeLink({
      "phone.http": (p) => {
        if (p.method === "GET") return { status: 200, data: [m1] };
        if (String(p.path).endsWith("/reply")) return { status: 200, data: { original: { ...m1, status: "replied" }, reply: answer } };
        return { status: 200, data: { ...m1, status: "read" } };
      },
    });
    const b = new CorePhoneBridge(f.link);
    const frames = vi.fn();
    b.events(frames);
    await expect(b.messages()).resolves.toEqual([m1]);
    expect(b.state().messages.m1).toMatchObject({ body: "PR is green" });
    await b.reply("m1", { text: " thanks " });
    expect(b.state().messages.m1).toMatchObject({ status: "replied" });
    expect(b.state().messages.m2).toMatchObject({ body: "thanks", thread_id: "t1" });
    await b.reply("m1", { option: "Yes" });
    await b.markRead("m1");
    expect(b.state().messages.m1).toMatchObject({ status: "read" });
    await expect(b.reply("m1", { text: " " })).rejects.toMatchObject({ code: "bad_frame" });
    expect(f.calls).toEqual([
      ["phone.http", { method: "GET", path: "/api/messages?extension=100&limit=100" }],
      ["phone.http", { method: "POST", path: "/api/messages/m1/reply", body: { response_text: "thanks" } }],
      ["phone.http", { method: "POST", path: "/api/messages/m1/reply", body: { selected_option: "Yes" } }],
      ["phone.http", { method: "POST", path: "/api/messages/m1/read", body: {} }],
    ]);
    expect(frames).not.toHaveBeenCalled();
  });

  it("http is the phone server's REST for the L06, P09 and S09 screens; the token stays in Core (B2)", async () => {
    const f = fakeLink({ "phone.http": (p) => (p.path === "/api/calls" ? { status: 200, data: [record("c1", "ended")] } : { status: 403, data: { error: "forbidden_path" } }) });
    const b = new CorePhoneBridge(f.link);
    await expect(b.http("GET", "/api/calls")).resolves.toEqual([record("c1", "ended")]);
    await expect(b.http("PUT", "/api/extensions/101/voice", { voice: "v1" })).rejects.toMatchObject({ code: "http_403", message: "forbidden_path" });
    expect(f.calls).toEqual([
      ["phone.http", { method: "GET", path: "/api/calls" }],
      ["phone.http", { method: "PUT", path: "/api/extensions/101/voice", body: { voice: "v1" } }],
    ]);
  });

  it("Core's phone.http refusal keeps its code", async () => {
    const f = fakeLink({ "phone.http": () => { throw new CoreError("forbidden", "phone.http does not allow POST /api/agents/x/tokens"); } });
    const b = new CorePhoneBridge(f.link);
    await expect(b.http("POST", "/api/agents/x/tokens")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a non-2xx status is an http_<status> PhoneError with the server's error", async () => {
    const f = fakeLink({ "phone.http": () => ({ status: 403, data: { error: "caller 100 is not allowed" } }) });
    const b = new CorePhoneBridge(f.link);
    const err = await b.messages().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneError);
    expect(err).toMatchObject({ code: "http_403", message: "caller 100 is not allowed" });
  });

  it("says what it can do on the desktop", () => {
    expect(new CorePhoneBridge(fakeLink().link).capabilities).toEqual({ ptt: "upload", screening: true, nativeAudio: false });
  });
});
