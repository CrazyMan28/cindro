/**
 * The app's Content-Security-Policy, shared by Tauri (tauri.conf.json) and the browser test
 * layers. `vite preview` sends the production policy as a header, so the Playwright smoke sees
 * the same CSP violations the Tauri webview would report.
 */
import { readFileSync } from "node:fs";

/** CSP directives as tauri.conf.json writes them: directive name -> space-separated sources. */
export type CspDirectives = Readonly<Record<string, string>>;

export interface TauriSecurity {
  csp: CspDirectives;
  devCsp: CspDirectives;
}

/** Sources that only exist inside Tauri (its IPC channel); meaningless in a browser. */
const TAURI_ONLY_SOURCES = new Set(["ipc:", "http://ipc.localhost"]);

/** What a dev-link browser build (VITE_DEV_LINK=1, never release) may connect to: loopback Core. */
const DEV_LINK_SOURCES = ["'self'", "ws://127.0.0.1:*", "ws://localhost:*"];

/**
 * The header value for a browser: Tauri-only sources dropped, then empty directives dropped.
 * `devLink` (F09) lets the dev and e2e build open a WebSocket to a loopback Core.
 */
export function browserCsp(input: CspDirectives, opts: { devLink?: boolean } = {}): string {
  let directives = input;
  if (opts.devLink) {
    const kept = (input["connect-src"] ?? "").split(/\s+/).filter((s) => s !== "" && !TAURI_ONLY_SOURCES.has(s));
    directives = { ...input, "connect-src": [...kept, ...DEV_LINK_SOURCES.filter((s) => !kept.includes(s))].join(" ") };
  }
  return Object.entries(directives)
    .map(([name, sources]) => {
      const kept = sources.split(/\s+/).filter((s) => s !== "" && !TAURI_ONLY_SOURCES.has(s));
      return kept.length > 0 ? `${name} ${kept.join(" ")}` : undefined;
    })
    .filter((d): d is string => d !== undefined)
    .join("; ");
}

function directives(value: unknown, field: string): CspDirectives {
  if (typeof value !== "object" || value === null) {
    throw new Error(`tauri.conf.json: app.security.${field} must be an object of directives`);
  }
  const out: Record<string, string> = {};
  for (const [name, sources] of Object.entries(value)) {
    if (typeof sources !== "string") {
      throw new Error(`tauri.conf.json: app.security.${field}.${name} must be a string`);
    }
    out[name] = sources;
  }
  return out;
}

/** Reads `app.security.{csp,devCsp}` from src-tauri/tauri.conf.json. */
export function tauriSecurity(
  path: URL = new URL("../src-tauri/tauri.conf.json", import.meta.url),
): TauriSecurity {
  const config = JSON.parse(readFileSync(path, "utf8")) as {
    app?: { security?: { csp?: unknown; devCsp?: unknown } };
  };
  const security = config.app?.security;
  return {
    csp: directives(security?.csp, "csp"),
    devCsp: directives(security?.devCsp, "devCsp"),
  };
}
