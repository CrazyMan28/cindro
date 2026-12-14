/** Contract A frames (FEATURES X1; vectors in tests/vectors/frames.json, shared with Rust). */
export type Frame =
  | { kind: "response"; id: number; ok: true; result: unknown }
  | { kind: "response"; id: number; ok: false; error: { code: string; message: string } }
  | { kind: "event"; event: string; data: unknown }
  | { kind: "bad" };

const BAD: Frame = { kind: "bad" };

export function parseFrame(text: string): Frame {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return BAD;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return BAD;
  const f = o as Record<string, unknown>;
  if (f.v !== 1) return BAD;
  if (typeof f.event === "string") return { kind: "event", event: f.event, data: f.data ?? null };
  if (typeof f.id !== "number" || !Number.isInteger(f.id)) return BAD;
  if (f.ok === true) return { kind: "response", id: f.id, ok: true, result: f.result ?? null };
  const e = f.error && typeof f.error === "object" ? (f.error as Record<string, unknown>) : {};
  return {
    kind: "response",
    id: f.id,
    ok: false,
    error: {
      code: typeof e.code === "string" ? e.code : "unknown",
      message: typeof e.message === "string" ? e.message : "",
    },
  };
}

export function encodeRequest(id: number, method: string, params: unknown): string {
  return JSON.stringify({ v: 1, id, method, params });
}
