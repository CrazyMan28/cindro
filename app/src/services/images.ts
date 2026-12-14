/**
 * Images for `session.send` (S05, N.clipboard-image-paste): each is fitted to 1600 px on its
 * longest side and re-encoded as JPEG q82; one already small enough is sent as it is.
 */
export const IMAGE_MAX_PX = 1600;
export const IMAGE_QUALITY = 0.82;
export const MAX_IMAGES = 4;

export interface PreparedImage {
  name: string;
  mime: string;
  b64: string;
}

/** The size to draw at: the longest side at most IMAGE_MAX_PX, no side under 1. */
export function fitSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= IMAGE_MAX_PX) return { width, height };
  const k = IMAGE_MAX_PX / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

async function toB64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, fail) => {
    canvas.toBlob((b) => { if (b) ok(b); else fail(new Error("the image could not be encoded")); }, "image/jpeg", IMAGE_QUALITY);
  });
}

/** What prepareImage needs from the browser (a test hands in fakes). */
export interface ImageDeps {
  decode(file: File): Promise<{ width: number; height: number; close(): void }>;
  /** Draws the bitmap at `size`, on `background` first when given. */
  draw(bitmap: unknown, size: { width: number; height: number }, background?: string): { encode(mime: string, quality: number): Promise<Blob> };
}

/** Reads, downscales and base64-encodes one picked or pasted image. */
export async function prepareImage(file: File, _deps?: ImageDeps): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file);
  const size = fitSize(bitmap.width, bitmap.height);
  if (size.width === bitmap.width && size.height === bitmap.height) {
    bitmap.close();
    return { name: file.name, mime: file.type || "image/png", b64: await toB64(file) };
  }
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("no 2d canvas");
  g.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return { name: file.name, mime: "image/jpeg", b64: await toB64(await encode(canvas)) };
}
