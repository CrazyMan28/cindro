/** Request ids for idempotent calls (FEATURES X4): UUIDv7, time-ordered. */
let lastMs = -1;
let seq = 0;

/** A UUIDv7. `now` is injectable for tests. Ids made in the same millisecond still sort in order. */
export function newRequestId(now: () => number = Date.now): string {
  const ms = Math.max(0, Math.floor(now()));
  seq = ms === lastMs ? (seq + 1) & 0xfff : 0;
  lastMs = ms;
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = 0x70 | ((seq >> 8) & 0x0f);
  b[7] = seq & 0xff;
  b[8] = 0x80 | ((b[8] ?? 0) & 0x3f);
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
