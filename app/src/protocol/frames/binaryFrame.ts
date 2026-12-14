/**
 * Binary frames (FEATURES X7, ARCHITECTURE 4.5): `[u32 BE header length][JSON header][JPEG]`,
 * header 4096 bytes or less, image 2 MiB or less. `t` is `desktop.frame` (a desktop.watch) or
 * `mirror.frame` (the phone's legacy mirror). Vectors: tests/vectors/binary-frames.json, shared
 * with Rust `link::frames::split_binary`.
 */
export const MAX_HEADER = 4096;
export const MAX_IMAGE = 2 * 1024 * 1024;

export interface DesktopFrame {
  t: "desktop.frame";
  watchId: string;
  deskId: string;
  /** A view into the received bytes, not a copy. */
  image: Uint8Array;
}

export interface MirrorFrame {
  t: "mirror.frame";
  sessionId: string;
  ts?: number;
  image: Uint8Array;
}

export type BinaryFrame = DesktopFrame | MirrorFrame;

export type FrameError = "short" | "header_size" | "truncated" | "header_json" | "kind" | "length" | "image_size" | "fields";

export type SplitResult = { ok: true; frame: BinaryFrame } | { ok: false; error: FrameError };

/** Fatal, as Rust's serde_json is: a header that is not UTF-8 is `header_json`, not repaired. */
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const fail = (error: FrameError): SplitResult => ({ ok: false, error });
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Splits one binary message. Never throws: a bad frame is an error the caller counts. */
export function splitFrame(data: ArrayBuffer | Uint8Array): SplitResult {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 5) return fail("short");
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  if (headerLen === 0 || headerLen > MAX_HEADER) return fail("header_size");
  if (bytes.length <= 4 + headerLen) return fail("truncated");
  let header: unknown;
  try {
    header = JSON.parse(decoder.decode(bytes.subarray(4, 4 + headerLen)));
  } catch {
    return fail("header_json");
  }
  if (typeof header !== "object" || header === null || Array.isArray(header)) return fail("header_json");
  const h = header as Record<string, unknown>;
  if (h.t !== "desktop.frame" && h.t !== "mirror.frame") return fail("kind");
  const image = bytes.subarray(4 + headerLen);
  if (image.length > MAX_IMAGE) return fail("image_size");
  if (h.len !== image.length) return fail("length");
  if (h.t === "desktop.frame") {
    if (!nonEmpty(h.watch_id) || !nonEmpty(h.desk_id)) return fail("fields");
    return { ok: true, frame: { t: "desktop.frame", watchId: h.watch_id, deskId: h.desk_id, image } };
  }
  if (!nonEmpty(h.session_id)) return fail("fields");
  const frame: MirrorFrame = { t: "mirror.frame", sessionId: h.session_id, image };
  if (typeof h.ts === "number") frame.ts = h.ts;
  return { ok: true, frame };
}

/** Writes a frame as Core does (DesktopFrame::encodeImage): `len` is set from the image. */
export function encodeFrame(header: Record<string, unknown>, image: Uint8Array): Uint8Array {
  const head = encoder.encode(JSON.stringify({ ...header, len: image.length }));
  const out = new Uint8Array(4 + head.length + image.length);
  new DataView(out.buffer).setUint32(0, head.length, false);
  out.set(head, 4);
  out.set(image, 4 + head.length);
  return out;
}

export type BitmapFactory = (blob: Blob) => Promise<ImageBitmap>;

/** A decoded frame: a VideoFrame from ImageDecoder, or an ImageBitmap. Both must be closed. */
export type DecodedFrame = ImageBitmap | VideoFrame;

/** The webview's ImageDecoder, if it has one (Chromium does; WebKitGTK may not). */
const nativeDecoder: typeof ImageDecoder | null = "ImageDecoder" in globalThis ? ImageDecoder : null;

/**
 * Decodes the frame's JPEG off the main thread. ImageDecoder is about twice as fast as
 * createImageBitmap for a 1920 px frame; where it is missing, cannot be made or fails,
 * createImageBitmap does it. `Decoder: null` goes straight to createImageBitmap.
 */
export async function decodeFrame(
  frame: BinaryFrame,
  create: BitmapFactory = (b) => createImageBitmap(b),
  Decoder: typeof ImageDecoder | null = nativeDecoder,
): Promise<DecodedFrame> {
  // Copies into a plain ArrayBuffer: neither a Blob part nor a decoder's data may be a view into
  // a SharedArrayBuffer, and the decoder may detach what it is given.
  if (Decoder) {
    let d: ImageDecoder | undefined;
    try {
      d = new Decoder({ data: frame.image.slice(), type: "image/jpeg" });
      return (await d.decode()).image;
    } catch {
      // Falls through to createImageBitmap.
    } finally {
      d?.close();
    }
  }
  return create(new Blob([frame.image.slice()], { type: "image/jpeg" }));
}

/** Canvases a frame has been drawn into. */
const drawn = new WeakSet<HTMLCanvasElement>();

/** Whether a frame has been drawn into the canvas (L01: the Stage opens over a thumbnail without saying "Waking"). */
export function hasPicture(canvas: HTMLCanvasElement): boolean {
  return drawn.has(canvas);
}

/** Sizes the canvas to the frame, draws it, and closes the frame whatever happens. */
export function drawFrame(canvas: HTMLCanvasElement, image: DecodedFrame): void {
  try {
    const [w, h] = "displayWidth" in image ? [image.displayWidth, image.displayHeight] : [image.width, image.height];
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    canvas.getContext("2d")?.drawImage(image, 0, 0);
    drawn.add(canvas);
  } finally {
    image.close();
  }
}
