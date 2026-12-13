import { describe, expect, it } from "vitest";
import { browserCsp, tauriSecurity } from "../../../tools/csp.ts";

describe("browserCsp", () => {
  it("serializes directives in order and drops the Tauri IPC sources", () => {
    expect(
      browserCsp({
        "default-src": "'self'",
        "connect-src": "ipc: http://ipc.localhost ws:",
        "object-src": "'none'",
      }),
    ).toBe("default-src 'self'; connect-src ws:; object-src 'none'");
  });

  it("drops a directive left empty, so it falls back to default-src", () => {
    expect(
      browserCsp({
        "default-src": "'self'",
        "connect-src": "ipc: http://ipc.localhost",
      }),
    ).toBe("default-src 'self'");
  });
});

describe("tauri.conf.json security", () => {
  const { csp, devCsp } = tauriSecurity();

  it("keeps the production policy strict (no inline styles or scripts, no remote origins)", () => {
    expect(csp["default-src"]).toBe("'self'");
    expect(csp["style-src"]).toBe("'self'");
    expect(csp["script-src"]).toBeUndefined();
    expect(browserCsp(csp)).not.toMatch(/https?:\/\/(?!cindro-app\.localhost)/);
  });

  it("allows the bot-app scheme on every platform: Linux uses cindro-app:, Windows and Android http://cindro-app.localhost", () => {
    for (const policy of [csp, devCsp]) {
      expect(policy["frame-src"]?.split(" ")).toEqual(["cindro-app:", "http://cindro-app.localhost"]);
    }
  });

  it("lets the Vite HMR socket connect in dev on desktop and on a phone (TAURI_DEV_HOST)", () => {
    const sources = devCsp["connect-src"]?.split(" ") ?? [];
    expect(sources).toContain("ws:");
    // No dead per-port entries: `ws:` covers 127.0.0.1:1420 and <TAURI_DEV_HOST>:1421.
    expect(sources.filter((s) => s.startsWith("ws://"))).toEqual([]);
  });
});
