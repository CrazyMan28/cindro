import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { projects } from "./vitest.workspace.ts";

// Set by the Tauri CLI when it runs `beforeDevCommand` for a mobile target.
const tauriDevHost = process.env.TAURI_DEV_HOST;
// Set by the Tauri CLI during `tauri build` / `tauri dev`.
const tauriPlatform = process.env.TAURI_ENV_PLATFORM;
const tauriDebug = Boolean(process.env.TAURI_ENV_DEBUG);

export default defineConfig({
  plugins: [react()],
  // Keep Tauri CLI output visible next to Vite's.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: tauriDevHost ?? "127.0.0.1",
    ...(tauriDevHost ? { ws: { protocol: "ws", host: tauriDevHost, port: 1421 } } : {}),
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    // WebView2 on Windows is Chromium; WebKitGTK and Android System WebView cover the rest.
    target: tauriPlatform === "windows" ? "chrome105" : "safari15",
    sourcemap: tauriDebug,
  },
  test: {
    projects,
  },
});
