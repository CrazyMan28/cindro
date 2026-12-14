/** F13: the shared phone store and helpers behind both bridges (ARCHITECTURE 4.6). */
import { describe, expect, it, vi } from "vitest";
import { CoreError } from "../contractA/errors";
import { PHONE_ERROR_CODES, PhoneError, PhoneStore, replyBody, toPhoneError } from "./AgentPhoneClient";

const ringing = { type: "incoming_call", call: { id: "c1", from_extension: "101", to_extension: "100", state: "ringing" } };

describe("PhoneStore", () => {
  it("a listener that throws does not stop the others or the caller (review #6)", () => {
    const store = new PhoneStore("100");
    const after = vi.fn();
    const frames = vi.fn();
    store.subscribe(() => { throw new Error("state listener broke"); });
    store.subscribe(after);
    store.events(() => { throw new Error("frame listener broke"); });
    store.events(frames);
    expect(() => { store.ingestRaw(ringing); }).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(frames).toHaveBeenCalledTimes(1);
    expect(store.listenerErrors).toBe(2);
    expect(store.state.incoming).toBe("c1");
  });

  it("a local change reaches state listeners but never events() (review #13)", () => {
    const store = new PhoneStore("100");
    const frames = vi.fn();
    const states = vi.fn();
    store.events(frames);
    store.subscribe(states);
    store.update((s) => ({ ...s, connection: "online" }));
    expect(states).toHaveBeenCalledTimes(1);
    expect(frames).not.toHaveBeenCalled();
    store.update((s) => s);
    expect(states).toHaveBeenCalledTimes(1);
  });
});

describe("toPhoneError (review #15)", () => {
  it("keeps every documented code", () => {
    for (const code of PHONE_ERROR_CODES) expect(toPhoneError(new CoreError(code, "m")).code).toBe(code);
    expect(toPhoneError(Object.assign(new Error("x"), { code: "http_409" })).code).toBe("http_409");
  });

  it("a Core without the method is unsupported; any other code is phone_unreachable and says which", () => {
    expect(toPhoneError(new CoreError("unknown_method", "unknown method: phone.ws.send"))).toMatchObject({ code: "unsupported" });
    const e = toPhoneError(new CoreError("weird_thing", "boom"));
    expect(e).toMatchObject({ code: "phone_unreachable" });
    expect(e.message).toContain("weird_thing");
    expect(toPhoneError("plain")).toMatchObject({ code: "phone_unreachable", message: "plain" });
  });

  it("documents exactly these codes", () => {
    expect([...PHONE_ERROR_CODES].sort()).toEqual([
      "bad_frame", "bad_request", "bad_state", "blocked_by_phone_policy", "forbidden", "offline",
      "phone_not_configured", "phone_not_connected", "phone_tool_error", "phone_unreachable", "ptt_too_long",
      "timeout", "unsupported",
    ]);
  });
});

describe("replyBody (review #16)", () => {
  it("sends trimmed text and the option, and drops blanks", () => {
    expect(replyBody({ text: "  on my way " })).toEqual({ response_text: "on my way" });
    expect(replyBody({ option: "Yes" })).toEqual({ selected_option: "Yes" });
    expect(replyBody({ text: " ", option: "No" })).toEqual({ selected_option: "No" });
  });

  it("a reply with neither text nor an option is refused", () => {
    expect(() => replyBody({})).toThrow(PhoneError);
    expect(() => replyBody({ text: "   ", option: "" })).toThrow(expect.objectContaining({ code: "bad_frame" }));
  });
});
