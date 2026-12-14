/**
 * F09: which link the app runs on (PLAN F09). Tauri: TauriLink (the key stays in Rust). Browser:
 * a WsLink only in a VITE_DEV_LINK build, from the URL fragment, which is then wiped.
 */
import { describe, expect, it, vi } from "vitest";
import { TauriLink } from "../protocol/link/TauriLink";
import { WsLink } from "../protocol/link/WsLink";
import { createLink, readDevLink, wipeKeyFragments } from "./linkFactory";

describe("readDevLink", () => {
  it("reads #core and #key and nothing else", () => {
    expect(readDevLink("#core=ws%3A%2F%2F127.0.0.1%3A8795%2Fcontrol%2Fws&key=abc")).toEqual({ url: "ws://127.0.0.1:8795/control/ws", key: "abc" });
    expect(readDevLink("#core=ws://h/x")).toBeUndefined();
    expect(readDevLink("")).toBeUndefined();
  });
  it("refuses anything but ws:// or wss:// to a loopback host", () => {
    expect(readDevLink("#core=http%3A%2F%2F127.0.0.1&key=a")).toBeUndefined();
    expect(readDevLink("#core=ws%3A%2F%2Fevil.example%2Fws&key=a")).toBeUndefined();
    expect(readDevLink("#core=ws%3A%2F%2Flocalhost%3A1%2Fws&key=a")).toBeDefined();
  });
  it("matches the dev-link CSP exactly (ws://127.0.0.1:* and ws://localhost:*): no wss, no [::1]", () => {
    expect(readDevLink("#core=wss%3A%2F%2Flocalhost%3A1%2Fws&key=a")).toBeUndefined();
    expect(readDevLink("#core=wss%3A%2F%2F127.0.0.1%3A1%2Fws&key=a")).toBeUndefined();
    expect(readDevLink("#core=ws%3A%2F%2F%5B%3A%3A1%5D%3A1%2Fws&key=a")).toBeUndefined();
  });
});

describe("createLink", () => {
  it("in Tauri it is a TauriLink, whatever the URL says", () => {
    const l = createLink({ tauri: true, devLink: true, hash: "#core=ws%3A%2F%2F127.0.0.1%3A1%2Fws&key=k", clearHash: vi.fn() });
    expect(l).toBeInstanceOf(TauriLink);
  });
  it("in a dev-link browser build it is a WsLink, and the fragment is wiped at once", () => {
    const clearHash = vi.fn();
    const l = createLink({ tauri: false, devLink: true, hash: "#core=ws%3A%2F%2F127.0.0.1%3A1%2Fws&key=k", clearHash });
    expect(l).toBeInstanceOf(WsLink);
    expect(clearHash).toHaveBeenCalledOnce();
  });
  it("a dev-link build wipes a fragment with a key even when it refuses the link", () => {
    for (const hash of ["#core=ws%3A%2F%2Fevil.example%2Fws&key=k", "#key=k", "#core=bad&key=k&x=1"]) {
      const clearHash = vi.fn();
      expect(createLink({ tauri: false, devLink: true, hash, clearHash })).toBeNull();
      expect(clearHash, hash).toHaveBeenCalledOnce();
    }
    const clearHash = vi.fn();
    createLink({ tauri: false, devLink: true, hash: "#section-2", clearHash });
    expect(clearHash).not.toHaveBeenCalled();
  });
  it("a key put in the fragment later is wiped too (hashchange)", () => {
    const target = new EventTarget();
    let hash = "";
    const clear = vi.fn(() => { hash = ""; });
    const off = wipeKeyFragments({ target, hash: () => hash, clear });
    hash = "#section";
    target.dispatchEvent(new Event("hashchange"));
    expect(clear).not.toHaveBeenCalled();
    hash = "#core=ws%3A%2F%2F127.0.0.1%3A1%2Fws&key=k";
    target.dispatchEvent(new Event("hashchange"));
    expect(clear).toHaveBeenCalledOnce();
    off();
    hash = "#key=again";
    target.dispatchEvent(new Event("hashchange"));
    expect(clear).toHaveBeenCalledOnce();
  });
  it("a release browser build has no link, and leaves the URL alone", () => {
    const clearHash = vi.fn();
    expect(createLink({ tauri: false, devLink: false, hash: "#core=ws%3A%2F%2F127.0.0.1%3A1%2Fws&key=k", clearHash })).toBeNull();
    expect(clearHash).not.toHaveBeenCalled();
  });
});
