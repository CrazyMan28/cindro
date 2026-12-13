import { describe, expect, it } from "vitest";
import playwrightConfig from "../../../playwright.config.ts";
import { browserCsp, tauriSecurity } from "../../../tools/csp.ts";
import { PREVIEW_PORT } from "../../../tools/e2e-port.ts";
import viteConfig from "../../../vite.config.ts";

describe("playwright webServer", () => {
  const server = playwrightConfig.webServer;
  if (!server || Array.isArray(server)) throw new Error("expected one webServer");

  it("always builds and serves the code under test (never reuses a running server)", () => {
    expect(server.reuseExistingServer).toBe(false);
    // The e2e build may set VITE_* flags (e.g. VITE_GALLERY=1) but must still rebuild first.
    expect(server.command).toMatch(/^(VITE_[A-Z_]+=\S+ )*bun run build && /);
    expect(server.command).toMatch(/--strictPort/);
  });

  it("does not share the `bun run preview` port", () => {
    const url = new URL(server.url ?? "");
    expect(Number(url.port)).not.toBe(PREVIEW_PORT);
    expect(server.command).toContain(`--port ${url.port}`);
  });
});

describe("vite preview", () => {
  it("serves the production CSP from tauri.conf.json, so the smoke catches CSP violations", () => {
    const headers = viteConfig.preview?.headers ?? {};
    expect(headers["Content-Security-Policy"]).toBe(browserCsp(tauriSecurity().csp));
  });
});

describe("vitest module cache", () => {
  it("is off: a vanilla-extract .css.ts evaluates tokens.ts at transform time, so a cached transform goes stale", () => {
    // node_modules (and with it .vitest-cache) is shared between worktrees, and the cache keys
    // on the .css.ts file alone: regenerated tokens kept serving the old vars.
    expect(viteConfig.test?.fsModuleCache).toBe(false);
  });
});

describe("vitest coverage", () => {
  const coverage = viteConfig.test?.coverage;

  it("uses v8 over src/ and excludes the entry point and the tests", () => {
    expect(coverage?.provider).toBe("v8");
    expect(coverage && "include" in coverage ? coverage.include : undefined).toEqual(["src/**/*.{ts,tsx}"]);
    expect(coverage?.exclude).toEqual(expect.arrayContaining(["src/main.tsx", "src/**/*.test.{ts,tsx}"]));
  });

  it("enforces the DoD floor: 80% lines overall, 90% in protocol, store and cards", () => {
    expect(coverage?.thresholds).toEqual({
      lines: 80,
      "src/{protocol,store,cards}/**": { lines: 90 },
    });
  });
});
