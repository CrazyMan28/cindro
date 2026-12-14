/** Redaction for every log line and cassette (ARCHITECTURE 4.7). */
export const REDACTED = "‹redacted›";

const SECRET_KEYS = new Set(["token", "b64", "audio_b64", "data_b64", "sig", "proof", "recovery_pin", "pin", "current_pin", "api_key", "api_keys"]);

export interface RedactOpts {
  /** A secure call: every param is masked. */
  secure?: boolean;
}

function walk(v: unknown, maskAll: boolean): unknown {
  if (Array.isArray(v)) return v.map((x) => walk(x, maskAll));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = maskAll || SECRET_KEYS.has(k) ? REDACTED : walk(x, false);
    return out;
  }
  if (typeof v === "string") return v.replace(/([?&]token=)[^&#\s]*/g, `$1${REDACTED}`);
  return v;
}

/** A copy of `value` with secrets masked; the input is never changed. */
export function redact<T>(value: T, opts: RedactOpts = {}): T {
  return walk(value, Boolean(opts.secure)) as T;
}
