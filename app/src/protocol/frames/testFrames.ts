/**
 * Builds the bytes of a binary-frame vector case (tests/vectors/binary-frames.json). Test-only:
 * the Rust twin (src-tauri/tests/binary_frames.rs) builds the same bytes the same way.
 */
export interface FrameCase {
  name: string;
  hex?: string;
  header?: Record<string, unknown>;
  headerText?: string;
  headerLen?: number;
  padHeaderTo?: number;
  imageLen?: number;
  want: { ok: true; t: string; watch_id?: string; desk_id?: string; session_id?: string; image_len: number } | { ok: false; error: string };
}

const utf8 = new TextEncoder();

/** A JPEG-looking image: starts ff d8 and ends ff d9 once it is long enough. */
export function fakeJpeg(n: number): Uint8Array {
  const img = new Uint8Array(n).fill(0x11);
  if (n >= 4) {
    img.set([0xff, 0xd8], 0);
    img.set([0xff, 0xd9], n - 2);
  }
  return img;
}

export function headerText(c: FrameCase): string {
  if (c.headerText !== undefined) return c.headerText;
  const base = JSON.stringify(c.header ?? {});
  if (c.padHeaderTo === undefined) return base;
  // `{…,"pad":"xxx"}`: the comma, key, colon and quotes are 9 bytes.
  const fill = c.padHeaderTo - base.length - 9;
  return JSON.stringify({ ...c.header, pad: "x".repeat(fill) });
}

export function caseBytes(c: FrameCase): Uint8Array {
  if (c.hex !== undefined) return Uint8Array.from(c.hex.match(/../g) ?? [], (h) => parseInt(h, 16));
  const head = utf8.encode(headerText(c));
  const img = fakeJpeg(c.imageLen ?? 0);
  const out = new Uint8Array(4 + head.length + img.length);
  new DataView(out.buffer).setUint32(0, c.headerLen ?? head.length, false);
  out.set(head, 4);
  out.set(img, 4 + head.length);
  return out;
}
