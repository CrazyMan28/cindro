/**
 * Cassettes (F07): the Contract A frames of a recorded session, both ways, redacted. The
 * recorder writes them; the cassette daemon replays them; e2e runs the real protocol on them.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface Frame {
  /** `send`: client → Core. `recv`: Core → client. */
  dir: "send" | "recv";
  text: string;
}

export interface Cassette {
  version: 1;
  name: string;
  frames: Frame[];
}

export const CASSETTE_DIR = resolve(import.meta.dirname, "cassettes");

export const listCassettes = (): string[] =>
  existsSync(CASSETTE_DIR) ? readdirSync(CASSETTE_DIR).filter((f) => f.endsWith(".json")).sort() : [];

export function readCassette(name: string): Cassette {
  const c = JSON.parse(readFileSync(resolve(CASSETTE_DIR, name), "utf8")) as Partial<Cassette> | null;
  if (c?.version !== 1 || !Array.isArray(c.frames)) throw new Error(`${name} is not a version 1 cassette`);
  return c as Cassette;
}

/** Keys whose values never go into a cassette. (`code` stays: it is the error code.) */
const SECRET_KEY =
  /^(token|auth|authorization|cookie|password|passwd|secret|pin|recovery_pin|proof|signature|sig|nonce|seed|otp|mnemonic|bearer)$|token$|secret$|password$|_key$|^api_?key$|^private_?key$|^b64$|_b64$|^image_?data$/i;
/** A base64 run long enough to be a blob (an image, a key), not an id. */
const B64_RUN = /[A-Za-z0-9+/_-]{120,}={0,2}/g;
/** Model ids from Core's own config (a default brain's name in a handoff note, say). */
const MODEL_ID = /\b(?:claude-(?:opus|sonnet|haiku|fable)|gpt-\d|gemini-\d)[A-Za-z0-9.-]*/g;
const REDACTED = "<redacted>";

function scrubString(s: string, secrets: readonly string[]): string {
  let out = s;
  for (const secret of secrets) if (secret) out = out.split(secret).join(REDACTED);
  return out.replace(B64_RUN, (m) => `<b64:${String(m.length)}>`).replace(MODEL_ID, "<model>");
}

function scrub(v: unknown, secrets: readonly string[]): unknown {
  if (typeof v === "string") return scrubString(v, secrets);
  if (Array.isArray(v)) return v.map((x) => scrub(x, secrets));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = SECRET_KEY.test(k) && x !== null && x !== "" && typeof x !== "boolean" ? REDACTED : scrub(x, secrets);
    }
    return out;
  }
  return v;
}

/**
 * A frame as it may be saved: secret keys and the given secret values become "<redacted>",
 * base64 blobs become "<b64:N>", model ids "<model>". A frame with nothing to hide comes back byte-identical.
 */
export function redactFrame(text: string, secrets: readonly string[]): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return scrubString(text, secrets);
  }
  const out = JSON.stringify(scrub(parsed, secrets));
  return out === JSON.stringify(parsed) ? text : out;
}

/** A whole cassette as it may be saved: each frame redacted, in order. */
export function redactCassette(c: Cassette, secrets: readonly string[] = []): Cassette {
  return { ...c, frames: c.frames.map((f) => ({ ...f, text: redactFrame(f.text, secrets) })) };
}
