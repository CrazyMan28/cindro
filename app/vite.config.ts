import react from "@vitejs/plugin-react";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import { defineConfig } from "vitest/config";
import { browserCsp, tauriSecurity } from "./tools/csp.ts";
import { fontPreload } from "./tools/font-preload.ts";
import { projects } from "./vitest.workspace.ts";

// Set by the Tauri CLI when it runs `beforeDevCommand` for a mobile target.
const tauriDevHost = process.env.TAURI_DEV_HOST;
// Set by the Tauri CLI during `tauri build` / `tauri dev`.
const tauriPlatform = process.env.TAURI_ENV_PLATFORM;
const tauriDebug = Boolean(process.env.TAURI_ENV_DEBUG);

export default defineConfig({
  plugins: [react(), vanillaExtractPlugin(), fontPreload()],
  // Keep Tauri CLI output visible next to Vite's.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: tauriDevHost ?? "127.0.0.1",
    ...(tauriDevHost ? { ws: { protocol: "ws", host: tauriDevHost, port: 1421 } } : {}),
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // The browser test layers (Playwright against `vite preview`) run under the same CSP as the
  // Tauri webview, minus the IPC sources, so a violation fails the smoke's console check. A
  // dev-link build (VITE_DEV_LINK=1, F09) may also open a WebSocket to a loopback Core.
  preview: {
    headers: { "Content-Security-Policy": browserCsp(tauriSecurity().csp, { devLink: process.env.VITE_DEV_LINK === "1" }) },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    // WebView2 on Windows is Chromium; WebKitGTK and Android System WebView cover the rest.
    target: tauriPlatform === "windows" ? "chrome105" : "safari15",
    sourcemap: tauriDebug,
  },
  test: {
    projects,
    // vanilla-extract .css.ts files are compiled by evaluating their imports (tokens.ts), but the
    // fs module cache keys on the .css.ts alone, so it served stale vars after a token change.
    fsModuleCache: false,
    // PLAN §2 DoD floor. `test:unit` (and the CI app-unit job) runs with --coverage.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/main.tsx", "src/**/*.test.{ts,tsx}"],
      reporter: ["text-summary", "html"],
      thresholds: {
        lines: 80,
        "src/{protocol,store,cards}/**": { lines: 90 },
      },
    },
  },
});
