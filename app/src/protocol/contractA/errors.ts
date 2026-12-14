/** Contract A errors in plain words (FEATURES X3). The words live in copy/strings.ts. */
import { errors as words } from "../../copy/strings";

export type FixAction =
  | "retry"
  | "repair_admin_key"
  | "update_core"
  | "refresh"
  | "confirm"
  | "recovery_pin.set"
  | "emergency.resume"
  | "go_back"
  | "open_settings"
  | "pair_again";

/** What happened, why, and the one fix (DESIGN §5; `ErrorState` takes these). */
export interface ErrorCopy {
  what: string;
  why: string;
  fix: { label: string; action: FixAction };
}

/** Every code Core sends (FEATURES X3). */
export const KNOWN_CODES = [
  "forbidden", "bad_request", "unknown_method", "not_found", "unavailable", "no_session", "stale",
  "in_progress", "proof_required", "bad_proof", "bad_pin", "locked_out",
  "independent_authorization_required", "channel_not_allowed", "emergency_stop",
  // Desktop viewing (F12, desktop.watch).
  "no_agent_desktop", "desktop_busy", "closed",
] as const;
export type KnownCode = (typeof KNOWN_CODES)[number];

const ACTIONS: Record<keyof typeof words, FixAction> = {
  forbidden: "repair_admin_key",
  forbidden_client: "go_back",
  bad_request: "go_back",
  not_found: "go_back",
  no_session: "go_back",
  in_progress: "retry",
  locked_out: "retry",
  channel_not_allowed: "open_settings",
  no_token: "repair_admin_key",
  no_admin_key: "repair_admin_key",
  unknown_method: "update_core",
  unavailable: "retry",
  stale: "refresh",
  proof_required: "confirm",
  bad_proof: "confirm",
  bad_pin: "confirm",
  not_confirmed: "confirm",
  fp_mismatch: "pair_again",
  bad_server_sig: "pair_again",
  no_server_proof: "pair_again",
  not_paired: "pair_again",
  bad_signature: "pair_again",
  independent_authorization_required: "recovery_pin.set",
  emergency_stop: "emergency.resume",
  timeout: "retry",
  offline: "retry",
  offline_secure: "retry",
  no_agent_desktop: "retry",
  desktop_busy: "retry",
  closed: "retry",
  unknown: "retry",
};

const isWord = (code: string): code is keyof typeof words => Object.hasOwn(words, code);

/** Who a link speaks as: the admin app (Contract A) or a paired device (Contract C). */
export type LinkRole = "admin" | "client" | "phone";

export interface CopyOpts {
  /** Who is asking: `forbidden` means a missing admin key only for the admin app. */
  role?: LinkRole;
}

export function errorCopy(code: string, opts: CopyOpts = {}): ErrorCopy {
  const remote = opts.role === "client" || opts.role === "phone";
  const named = code === "forbidden" && remote ? "forbidden_client" : code;
  const key = isWord(named) ? named : "unknown";
  const w: { what: string; why: string; fix: string } = words[key];
  return { what: w.what, why: w.why, fix: { label: w.fix, action: ACTIONS[key] } };
}

/** An error reply from Core: `{code, message}` plus the plain words to show. */
export class CoreError extends Error {
  override name = "CoreError";
  readonly copy: ErrorCopy;
  constructor(
    readonly code: string,
    message: string,
    opts: CopyOpts = {},
  ) {
    super(message);
    this.copy = errorCopy(code, opts);
  }
}

export function toCoreError(e: { code: string; message: string }, opts: CopyOpts = {}): CoreError {
  return new CoreError(e.code, e.message, opts);
}

/** Core did not answer in time. A late answer still reaches the diagnostics log. */
export class TimeoutError extends CoreError {
  override name = "TimeoutError";
  constructor(
    readonly method: string,
    readonly timeoutMs: number,
  ) {
    super("timeout", `${method} got no answer in ${String(timeoutMs)} ms`);
  }
}

/** Not connected: the call was not sent. */
export class OfflineError extends CoreError {
  override name = "OfflineError";
  constructor() {
    super("offline", "not connected to Cindro Core");
  }
}

/** A result did not match the app's schema (dev and test builds only). */
export class ShapeError extends Error {
  override name = "ShapeError";
}
