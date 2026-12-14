import { defineConfig, devices } from "@playwright/test";
import { e2ePort } from "./tools/e2e-port.ts";

// Not the `bun run preview` port, and distinct per worktree (tools/e2e-port.ts).
const PORT = String(e2ePort(process.env, process.cwd()));
const BASE_URL = `http://127.0.0.1:${PORT}`;

/**
 * Playwright layers:
 * - e2e:    the built app (vite preview); `@live` and `@record` excluded. Specs need no Core: no
 *           link, a dev link to a closed port, or F07's cassette daemon playing a recording of
 *           the app's own connect (tests/fake-daemon/server.ts; S04's chat.cassette.spec.ts).
 * - live:   the same specs tagged `@live`, against a real jarvisd. F07 built the harness
 *           (tests/contract/harness); F09 wires it here with its first `@live` spec.
 * - visual: screenshot specs (`*.visual.spec.ts`, from F02).
 * - record: `@record` specs that drive the app against a live jarvisd through F07's recorder and
 *           save a cassette for the e2e layer (S04: `bun run cassettes:record-app`). Never in CI.
 *
 * The webServer builds the app and serves it with `vite preview`, so the smoke covers the
 * production bundle (under the production CSP, see vite.config.ts), not the dev server.
 */
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "e2e",
      testMatch: /.*\.spec\.ts$/,
      testIgnore: /.*\.visual\.spec\.ts$/,
      grepInvert: /@live|@record/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "live",
      testMatch: /.*\.spec\.ts$/,
      testIgnore: /.*\.visual\.spec\.ts$/,
      grep: /@live/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "record",
      testMatch: /.*\.spec\.ts$/,
      testIgnore: /.*\.visual\.spec\.ts$/,
      grep: /@record/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "visual",
      testMatch: /.*\.visual\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    // Always build and serve the code under test. A busy port fails loudly (--strictPort)
    // instead of silently testing a stale preview or another worktree's app. --bypass-lock:
    // Vite refuses a second preview of one project, but a `bun run preview` left running on
    // 4173 must not block verify; this server is separate and serves the fresh build.
    command: `VITE_GALLERY=1 VITE_DEV_LINK=1 bun run build && VITE_DEV_LINK=1 node_modules/.bin/vite preview --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
