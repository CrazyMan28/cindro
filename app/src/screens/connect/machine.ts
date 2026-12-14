/**
 * Connect's state machine (S01, FEATURES A.connection-status, N.remote-core-pairing,
 * N.tailnet-discovery, N.lend-settings). Pure; Connect.tsx draws it and runs the native calls.
 * DoD: every error phase has at least one action (`actionsFor`), so there is no dead end.
 */
import type { Lend, Server } from "../../native/connect";

export type Platform = "linux" | "windows" | "android";
export type CodeError = "bad_code" | "unreachable" | "refused";
export type ActionId = "retry" | "open_tailscale" | "type_address" | "pair_again" | "use_local";

type Base = { platform: Platform };
export type ConnectState = Base &
  (
    | { phase: "probing" }
    | { phase: "choose" }
    | { phase: "finding" }
    | { phase: "found"; servers: Server[] }
    | { phase: "none" }
    | { phase: "tailscale_missing" }
    | { phase: "tailscale_signed_out" }
    | { phase: "manual"; error?: "bad_address" | undefined }
    | { phase: "code"; host: string; error?: CodeError | undefined; /** Kept so Retry resends it. */ code?: string | undefined }
    | { phase: "pairing"; host: string; code: string }
    | { phase: "identity_changed"; host: string }
    | { phase: "lend"; host: string; lend: Lend }
    | { phase: "failed"; code: string; host?: string | undefined }
    | { phase: "done"; target: "local" | "remote" }
  );

export type ConnectEvent =
  | { type: "local_ok" }
  | { type: "local_none" }
  | { type: "pick"; target: "local" | "remote" }
  | { type: "found"; servers: Server[] }
  | { type: "discover_failed"; reason: "missing" | "signed_out" | "unsupported" | "error" }
  | { type: "select"; host: string }
  | { type: "type_address" }
  | { type: "address"; host: string }
  | { type: "submit_code"; code: string }
  | { type: "pair_ok"; lend: Lend }
  | { type: "pair_failed"; code: string }
  | { type: "lend_saved" }
  | { type: "identity_changed"; host: string }
  | { type: "retry" }
  | { type: "pair_again" }
  | { type: "use_local" };

export function initial(platform: Platform): ConnectState {
  return platform === "android" ? { phase: "finding", platform } : { phase: "probing", platform };
}

/** host:port, a hostname or an IP with an optional port; never a URL. */
const ADDRESS = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i;
const UNREACHABLE = new Set(["offline", "timeout", "unreachable", "closed"]);
const REFUSED = new Set(["bad_code", "invalid_code", "expired", "code_expired", "refused", "unauthorized", "forbidden"]);

export function connect(s: ConnectState, e: ConnectEvent): ConnectState {
  const { platform } = s;
  // A changed identity blocks everything but its two ways out (N.remote-core-pairing).
  if (e.type === "identity_changed") return { phase: "identity_changed", platform, host: e.host };
  if (s.phase === "identity_changed") {
    if (e.type === "pair_again") return { phase: "code", platform, host: s.host };
    if (e.type === "use_local") return { phase: "probing", platform };
    return s;
  }
  switch (e.type) {
    case "local_ok":
      return s.phase === "probing" ? { phase: "done", platform, target: "local" } : s;
    case "local_none":
      return s.phase === "probing" ? { phase: "choose", platform } : s;
    case "pick":
      return e.target === "local" ? { phase: "probing", platform } : { phase: "finding", platform };
    case "use_local":
      return { phase: "probing", platform };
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
      const host = e.host.trim();
      if (!ADDRESS.test(host)) return { phase: "manual", platform, error: "bad_address" };
      return { phase: "code", platform, host };
    }
    case "submit_code": {
      if (s.phase !== "code") return s;
      const code = e.code.replace(/\s+/g, "");
      if (!/^\d{6}$/.test(code)) return { ...s, error: "bad_code" };
      return { phase: "pairing", platform, host: s.host, code };
    }
    case "pair_ok":
      return s.phase === "pairing" ? { phase: "lend", platform, host: s.host, lend: e.lend } : s;
    case "pair_failed": {
      if (s.phase !== "pairing") return s;
      if (e.code === "fp_mismatch") return { phase: "identity_changed", platform, host: s.host };
      if (UNREACHABLE.has(e.code)) return { phase: "code", platform, host: s.host, error: "unreachable", code: s.code };
      if (REFUSED.has(e.code)) return { phase: "code", platform, host: s.host, error: "refused" };
      return { phase: "failed", platform, code: e.code, host: s.host };
    }
    case "lend_saved":
      return s.phase === "lend" ? { phase: "done", platform, target: "remote" } : s;
    case "pair_again":
      return "host" in s && s.host ? { phase: "code", platform, host: s.host } : { phase: "finding", platform };
    case "retry":
      if (s.phase === "failed") return s.host ? { phase: "code", platform, host: s.host } : { phase: "probing", platform };
      if (s.phase === "code") {
        return s.error === "unreachable" && s.code ? { phase: "pairing", platform, host: s.host, code: s.code } : { ...s, error: undefined };
      }
      return { phase: "finding", platform };
  }
}

const ERROR_PHASES = new Set(["none", "tailscale_missing", "tailscale_signed_out", "identity_changed", "failed"]);

export function isError(s: ConnectState): boolean {
  if (ERROR_PHASES.has(s.phase)) return true;
  return (s.phase === "manual" || s.phase === "code") && s.error !== undefined;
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
    case "tailscale_signed_out":
      return list(["open_tailscale", "retry", "type_address"]);
    case "identity_changed":
      return list(["pair_again", "use_local"]);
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
