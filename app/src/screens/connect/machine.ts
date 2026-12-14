/**
 * Connect's state machine (S01, FEATURES A.connection-status, N.remote-core-pairing,
 * N.tailnet-discovery, N.lend-settings). Pure; Connect.tsx draws it and services/connect.ts runs
 * the native calls. DoD: every error phase has at least one action (`actionsFor`), so there is no
 * dead end. The pill opens it with why it was sent (`initial(platform, why)`).
 */
import type { Lend, Server } from "../../native/connect";

export type Platform = "linux" | "windows" | "android";
export type CodeError = "bad_code" | "unreachable" | "refused";
export type ActionId =
  | "retry"
  | "open_tailscale"
  | "get_tailscale"
  | "type_address"
  | "pair_again"
  | "use_local"
  | "another"
  | "set_up_here";
/** Why the pill opened Connect: a changed identity, a device to pair again, or a refused key. */
export type Why = "identity" | "pair" | "key";

/** Core's device port (DeviceServer), added when an address has none. */
export const DEFAULT_PORT = 8796;

type Base = { platform: Platform };
export type ConnectState = Base &
  (
    | { phase: "probing"; /** The user picked "On this PC": no answer is an error, not the tiles. */ explicit?: boolean | undefined }
    | { phase: "choose" }
    | { phase: "no_local" }
    | { phase: "recall" }
    | { phase: "key_refused" }
    | { phase: "finding" }
    | { phase: "found"; servers: Server[] }
    | { phase: "none" }
    | { phase: "tailscale_missing" }
    | { phase: "tailscale_signed_out" }
    | { phase: "manual"; error?: "bad_address" | undefined }
    | { phase: "code"; host: string; error?: CodeError | undefined; /** Kept so Retry resends it. */ code?: string | undefined }
    | { phase: "pairing"; host: string; code: string }
    | { phase: "identity_changed"; host: string }
    | { phase: "lend"; host: string; lend: Lend; deviceId: string; sameCore: boolean }
    | { phase: "failed"; code: string; host?: string | undefined }
    | { phase: "done"; target: "local" | "remote"; sameCore?: boolean | undefined }
  );

export type ConnectEvent =
  | { type: "local_ok" }
  | { type: "local_none" }
  | { type: "pick"; target: "local" | "remote" }
  | { type: "another" }
  | { type: "saved"; host: string }
  | { type: "no_saved" }
  | { type: "found"; servers: Server[] }
  | { type: "discover_failed"; reason: "missing" | "signed_out" | "unsupported" | "error" }
  | { type: "select"; host: string }
  | { type: "type_address" }
  | { type: "address"; host: string }
  | { type: "submit_code"; code: string }
  | { type: "pair_ok"; lend: Lend; deviceId: string; sameCore: boolean }
  | { type: "pair_failed"; code: string }
  | { type: "lend_saved" }
  | { type: "identity_changed"; host: string }
  | { type: "retry" }
  | { type: "pair_again" }
  | { type: "use_local" }
  | { type: "back" };

export function initial(platform: Platform, why?: Why): ConnectState {
  if (why === "identity") return { phase: "identity_changed", platform, host: "" };
  if (why === "pair") return { phase: "recall", platform };
  if (why === "key") return { phase: "key_refused", platform };
  return platform === "android" ? { phase: "finding", platform } : { phase: "probing", platform };
}

/** A hostname or an IP with an optional port; never a URL. */
const ADDRESS = /^([a-z0-9]([a-z0-9.-]*[a-z0-9])?)(:(\d{1,5}))?$/i;
const UNREACHABLE = new Set(["offline", "timeout", "unreachable", "closed"]);
/** Core refused the code or the device: get a new code (DeviceServer: bad_pair_code). */
const REFUSED = new Set(["bad_pair_code", "not_paired", "bad_code", "invalid_code", "expired", "code_expired", "refused", "unauthorized", "forbidden"]);
/** Failures on this computer, not Core's: no key store, no pairing in this build, a protocol bug, a file. */
const LOCAL = new Set(["keychain", "unsupported", "bad_request", "io"]);

export const isLocalFailure = (code: string): boolean => LOCAL.has(code);

/** The address with Core's device port when none was typed, or undefined when it isn't one. */
function withPort(typed: string): string | undefined {
  const m = ADDRESS.exec(typed.trim());
  if (!m) return undefined;
  const port = m[4];
  if (port === undefined) return `${m[1] ?? ""}:${String(DEFAULT_PORT)}`;
  const n = Number(port);
  return n >= 1 && n <= 65535 ? `${m[1] ?? ""}:${port}` : undefined;
}

export function connect(s: ConnectState, e: ConnectEvent): ConnectState {
  const { platform } = s;
  // A changed identity blocks everything but its two ways out (N.remote-core-pairing).
  if (e.type === "identity_changed") return { phase: "identity_changed", platform, host: e.host };
  if (s.phase === "identity_changed") {
    if (e.type === "pair_again") return s.host ? { phase: "code", platform, host: s.host } : { phase: "finding", platform };
    if (e.type === "use_local") return { phase: "probing", platform, explicit: true };
    return s;
  }
  switch (e.type) {
    case "local_ok":
      return s.phase === "probing" ? { phase: "done", platform, target: "local" } : s;
    case "local_none":
      if (s.phase !== "probing") return s;
      return s.explicit ? { phase: "no_local", platform } : { phase: "choose", platform };
    case "pick":
      return e.target === "local" ? { phase: "probing", platform, explicit: true } : { phase: "finding", platform };
    case "another":
      return { phase: "finding", platform };
    case "use_local":
      return { phase: "probing", platform, explicit: true };
    case "saved":
      return s.phase === "recall" ? { phase: "code", platform, host: e.host } : s;
    case "no_saved":
      return s.phase === "recall" ? { phase: "choose", platform } : s;
    case "found": {
      if (e.servers.length === 0) return { phase: "none", platform };
      const servers = [...e.servers].sort((a, b) => Number(b.reachable) - Number(a.reachable));
      return { phase: "found", platform, servers };
    }
    case "discover_failed":
      if (e.reason === "missing") return { phase: "tailscale_missing", platform };
      if (e.reason === "signed_out") return { phase: "tailscale_signed_out", platform };
      if (e.reason === "unsupported") return { phase: "manual", platform };
      return { phase: "none", platform };
    case "select":
      return { phase: "code", platform, host: e.host };
    case "type_address":
      return { phase: "manual", platform };
    case "address": {
      const host = withPort(e.host);
      if (host === undefined) return { phase: "manual", platform, error: "bad_address" };
      return { phase: "code", platform, host };
    }
    case "submit_code": {
      if (s.phase !== "code") return s;
      const code = e.code.replace(/\s+/g, "");
      if (!/^\d{6}$/.test(code)) return { ...s, error: "bad_code" };
      return { phase: "pairing", platform, host: s.host, code };
    }
    case "pair_ok":
      return s.phase === "pairing" ? { phase: "lend", platform, host: s.host, lend: e.lend, deviceId: e.deviceId, sameCore: e.sameCore } : s;
    case "pair_failed": {
      if (s.phase !== "pairing") return s;
      if (e.code === "fp_mismatch") return { phase: "identity_changed", platform, host: s.host };
      if (UNREACHABLE.has(e.code)) return { phase: "code", platform, host: s.host, error: "unreachable", code: s.code };
      if (REFUSED.has(e.code)) return { phase: "code", platform, host: s.host, error: "refused" };
      return { phase: "failed", platform, code: e.code, host: s.host };
    }
    case "lend_saved":
      return s.phase === "lend" ? { phase: "done", platform, target: "remote", sameCore: s.sameCore } : s;
    case "pair_again":
      return "host" in s && s.host ? { phase: "code", platform, host: s.host } : { phase: "finding", platform };
    case "back":
      return back(s);
    case "retry":
      if (s.phase === "failed") return s.host ? { phase: "code", platform, host: s.host } : { phase: "probing", platform, explicit: true };
      if (s.phase === "code") {
        return s.error === "unreachable" && s.code ? { phase: "pairing", platform, host: s.host, code: s.code } : { ...s, error: undefined };
      }
      if (s.phase === "no_local" || s.phase === "key_refused") return { phase: "probing", platform, explicit: true };
      return { phase: "finding", platform };
  }
}

/** One step back: the address or the list from the code, the tiles from finding or the address. */
function back(s: ConnectState): ConnectState {
  const { platform } = s;
  const start: ConnectState = platform === "android" ? { phase: "finding", platform } : { phase: "choose", platform };
  switch (s.phase) {
    case "code":
      return { phase: "manual", platform };
    case "manual":
    case "found":
    case "none":
    case "tailscale_missing":
    case "tailscale_signed_out":
    case "no_local":
      return start;
    default:
      return s;
  }
}

const ERROR_PHASES = new Set(["none", "tailscale_missing", "tailscale_signed_out", "identity_changed", "failed", "no_local", "key_refused"]);

export function isError(s: ConnectState): boolean {
  if (ERROR_PHASES.has(s.phase)) return true;
  return (s.phase === "manual" || s.phase === "code") && s.error !== undefined;
}

/** Whether Back means something in this phase (Connect shows it in the card's footer). */
export function canGoBack(s: ConnectState): boolean {
  return back(s) !== s;
}

export interface Action {
  id: ActionId;
  primary: boolean;
}

/** The actions an error offers, the first one primary. */
export function actionsFor(s: ConnectState): Action[] {
  const list = (ids: ActionId[]): Action[] => ids.map((id, i) => ({ id, primary: i === 0 }));
  switch (s.phase) {
    case "none":
      return list(["retry", "type_address"]);
    case "tailscale_missing":
      return list(["get_tailscale", "retry", "type_address"]);
    case "tailscale_signed_out":
      return list(["open_tailscale", "retry", "type_address"]);
    case "identity_changed":
      return list(["pair_again", "use_local"]);
    case "no_local":
      return list(s.platform === "windows" ? ["retry", "another", "set_up_here"] : ["retry", "another"]);
    case "key_refused":
      return list(s.platform === "android" ? ["another"] : ["retry", "another"]);
    case "failed":
      return list(["retry", "use_local"]);
    case "manual":
      return s.error ? list(["type_address"]) : [];
    case "code":
      if (s.error === "unreachable") return list(["retry", "pair_again"]);
      if (s.error === "refused") return list(["pair_again"]);
      if (s.error === "bad_code") return list(["pair_again"]);
      return [];
    default:
      return [];
  }
}

/** What to call a server in words: its first DNS label, or the IP as typed (no port). */
export function serverName(host: string): string {
  const bare = host.replace(/:\d+$/, "");
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(bare) ? bare : (bare.split(".")[0] ?? bare);
}
