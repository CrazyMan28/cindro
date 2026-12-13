import type { RawData } from "ws";

/** A `ws` message as UTF-8 text, whichever buffer shape it arrived in. */
export function rawText(raw: RawData): string {
  if (Array.isArray(raw)) return Buffer.concat(raw).toString("utf8");
  return Buffer.isBuffer(raw) ? raw.toString("utf8") : Buffer.from(new Uint8Array(raw)).toString("utf8");
}
