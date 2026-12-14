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
  /** Which client connection of the recording (0, 1, …); absent means 0. */
  conn?: number;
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

const REDACTED = "<redacted>";
/** A value shorter than this is never searched for in free text (it would hit ordinary words). */
const MIN_FREE_TEXT_SECRET = 8;

/**
 * Secret-looking key names, compared lower-case with `-` as `_` (so `X-Api-Key` is `x_api_key`).
 * Under one of these every string is redacted, however deep, and the shape is kept: objects,
 * arrays, numbers and booleans stay as they are. (`code` stays: it is the error code.)
 */
const SECRET_KEY = new RegExp(
  [
    "(?:^|_)(?:tokens?|secrets?|passwords?|passwd|passphrase|pins?|otp|seeds?|mnemonic|cookies?|bearer",
    "|signature|sig|nonce|proof|credentials?|headers|b64|image_data)$",
    "|(?:^|_)(?:api|private|secret|access|signing|session|encryption|master|license)_?keys?$",
  ].join(""),
);
/** `auth` holds a secret when it is a string; an object (sign-in status) is walked like any other. */
const AUTH_KEY = /(?:^|_)(?:auth|authorization)$/;
const keyName = (k: string) => k.toLowerCase().replace(/-/g, "_");

/** Provider keys, wherever they appear. */
const PROVIDER_KEY = /\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/g;
/** A base64 run long enough to be a blob (an image, a key), not an id. */
const B64_RUN = /[A-Za-z0-9+/_-]{120,}={0,2}/g;
/**
 * Real model ids (Core's config, handoff notes, model lists), and the bare family aliases a CLI
 * resolves itself (Core's capability list names them as ids). `mock-model` is not one.
 */
export const MODEL_ID =
  /\b(?:(?:opus|sonnet|haiku|fable)(?![\w.-])|claude-(?:opus|sonnet|haiku|fable|instant|\d)(?:[\w.:-]*\w)?|gpt-\d(?:[\w.:-]*\w)?|o\d(?:-mini|-pro)?(?![\w.-])|gemini-\d(?:[\w.:-]*\w)?|mistral-[a-z](?:[\w.:-]*\w)?|grok-\d(?:[\w.:-]*\w)?|deepseek-(?:[\w.:-]*\w)|qwen\d(?:[\w.:-]*\w)?)/gi;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/**
 * Redacts the frames of one recording, in order. It remembers what earlier frames revealed:
 * secret values (searched for in later free text), each real model id's stand-in (`model-1`,
 * `model-2`, … the same id always gets the same one, so ids stay distinct), and which request
 * each reply answers (a `devices.pair_start` reply's `code` and `payload` are secrets).
 */
export class Redactor {
  private readonly secrets = new Set<string>();
  private readonly models = new Map<string, string>();
  private readonly methods = new Map<string, string>();

  constructor(secrets: readonly string[] = []) {
    for (const s of secrets) this.addSecret(s);
  }

  private addSecret(s: string) {
    if (s.length >= MIN_FREE_TEXT_SECRET && s !== REDACTED) this.secrets.add(s);
  }

  private model(id: string): string {
    let fake = this.models.get(id);
    if (!fake) {
      fake = `model-${String(this.models.size + 1)}`;
      this.models.set(id, fake);
    }
    return fake;
  }

  /** Free text: known secret values, provider keys, base64 blobs, model ids. */
  text(s: string): string {
    let out = s;
    for (const secret of [...this.secrets].sort((a, b) => b.length - a.length)) out = out.split(secret).join(REDACTED);
    return out
      .replace(PROVIDER_KEY, REDACTED)
      .replace(B64_RUN, (m) => `<b64:${String(m.length)}>`)
      .replace(MODEL_ID, (m) => this.model(m));
  }

  /** Every string under a secret key, so later free text can be searched for it. */
  private collect(v: Json, secret: boolean) {
    if (typeof v === "string") {
      if (secret) this.addSecret(v);
    } else if (Array.isArray(v)) {
      for (const x of v) this.collect(x, secret);
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        const n = keyName(k);
        this.collect(x, secret || SECRET_KEY.test(n) || (AUTH_KEY.test(n) && typeof x === "string"));
      }
    }
  }

  private walk(v: Json, secret: boolean): Json {
    if (typeof v === "string") return secret && v !== "" ? REDACTED : this.text(v);
    if (Array.isArray(v)) return v.map((x) => this.walk(x, secret));
    if (v && typeof v === "object") {
      const out: Record<string, Json> = {};
      for (const [k, x] of Object.entries(v)) {
        const n = keyName(k);
        out[k] = this.walk(x, secret || SECRET_KEY.test(n) || (AUTH_KEY.test(n) && typeof x === "string"));
      }
      return out;
    }
    return v;
  }

  /** A frame as it may be saved. `conn` keeps request ids of different connections apart. */
  frame(text: string, conn = 0): string {
    let parsed: Json;
    try {
      parsed = JSON.parse(text) as Json;
    } catch {
      return this.text(text);
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const f = parsed;
      const key = `${String(conn)}:${JSON.stringify(f.id ?? null)}`;
      if (typeof f.method === "string" && f.id !== undefined) this.methods.set(key, f.method);
      const result = f.result;
      if (f.method === undefined && this.methods.get(key) === "devices.pair_start" && result && typeof result === "object" && !Array.isArray(result)) {
        for (const k of ["code", "payload"]) {
          const x = result[k];
          if (typeof x === "string" && x !== "") {
            this.addSecret(x);
            result[k] = REDACTED;
          }
        }
      }
    }
    this.collect(parsed, false);
    const out = JSON.stringify(this.walk(parsed, false));
    return out === JSON.stringify(JSON.parse(text)) ? text : out;
  }
}

/**
 * A frame as it may be saved, on its own: secret keys and the given secret values become
 * "<redacted>", base64 blobs "<b64:N>", real model ids a stand-in. A frame with nothing to hide
 * comes back byte-identical. (A recording uses one Redactor for all its frames.)
 */
export function redactFrame(text: string, secrets: readonly string[]): string {
  return new Redactor(secrets).frame(text);
}

/** A whole cassette as it may be saved: its frames redacted in order by one Redactor. */
export function redactCassette(c: Cassette, secrets: readonly string[] = []): Cassette {
  const r = new Redactor(secrets);
  return { ...c, frames: c.frames.map((f) => ({ ...f, text: r.frame(f.text, f.conn ?? 0) })) };
}
