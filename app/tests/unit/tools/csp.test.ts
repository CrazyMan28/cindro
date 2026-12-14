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

describe("browserCsp for a dev-link build (F09)", () => {
  const prod = { "default-src": "'self'", "connect-src": "ipc: http://ipc.localhost" };
  it("adds loopback WebSockets only when asked", () => {
    expect(browserCsp(prod, { devLink: true })).toBe("default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*");
    expect(browserCsp(prod)).toBe("default-src 'self'");
    expect(browserCsp(prod, { devLink: false })).toBe("default-src 'self'");
  });
  it("keeps sources a policy already has", () => {
    expect(browserCsp({ "connect-src": "ipc: ws:" }, { devLink: true })).toBe("connect-src ws: 'self' ws://127.0.0.1:* ws://localhost:*");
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

describe("code that the strict style-src would break", () => {
  it("never uses AnimatePresence's popLayout: it positions the leaving child with an inline <style>, which style-src 'self' blocks, and the child then never leaves", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = path.join(import.meta.dirname, "../../../src");
    const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));
    expect(files.length).toBeGreaterThan(0);
    const using = files.filter((f) => fs.readFileSync(path.join(root, f), "utf8").includes("popLayout"));
    expect(using).toEqual([]);
  });
});
