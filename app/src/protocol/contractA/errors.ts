/** Contract A errors in plain words (FEATURES X3). The words live in copy/strings.ts. */
import { errors as words } from "../../copy/strings";

export type FixAction =
  | "retry"
  | "repair_admin_key"
  | "update_core"
  | "refresh"
  | "confirm"
  | "recovery_pin.set"
  | "emergency.resume";

export interface ErrorCopy {
  title: string;
  fix?: { label: string; action: FixAction };
}

/** Every code Core sends (FEATURES X3). */
export const KNOWN_CODES = [
  "forbidden", "bad_request", "unknown_method", "not_found", "unavailable", "no_session", "stale",
  "in_progress", "proof_required", "bad_proof", "bad_pin", "locked_out",
  "independent_authorization_required", "channel_not_allowed", "emergency_stop",
] as const;
export type KnownCode = (typeof KNOWN_CODES)[number];

const ACTIONS: Partial<Record<keyof typeof words, FixAction>> = {
  forbidden: "repair_admin_key",
  unknown_method: "update_core",
  unavailable: "retry",
  stale: "refresh",
  proof_required: "confirm",
  bad_proof: "confirm",
  bad_pin: "confirm",
  not_confirmed: "confirm",
  independent_authorization_required: "recovery_pin.set",
  emergency_stop: "emergency.resume",
  timeout: "retry",
  offline: "retry",
  unknown: "retry",
};

const isWord = (code: string): code is keyof typeof words => Object.hasOwn(words, code);

export function errorCopy(code: string): ErrorCopy {
  const key = isWord(code) ? code : "unknown";
  const w: { title: string; fix?: string } = words[key];
  const action = ACTIONS[key];
  return w.fix && action ? { title: w.title, fix: { label: w.fix, action } } : { title: w.title };
}

/** An error reply from Core: `{code, message}` plus the plain words to show. */
export class CoreError extends Error {
  override name = "CoreError";
  readonly copy: ErrorCopy;
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.copy = errorCopy(code);
  }
}

export function toCoreError(e: { code: string; message: string }): CoreError {
  return new CoreError(e.code, e.message);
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
