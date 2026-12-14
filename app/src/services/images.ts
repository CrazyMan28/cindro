/**
 * Images for `session.send` (S05, N.clipboard-image-paste): each is fitted to 1600 px on its
 * longest side and re-encoded as JPEG q82; a PNG, JPEG, WebP or GIF already small enough is sent
 * as it is.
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

/** Types Core names right (`decodeSendImages`: jpeg, webp, gif; anything else is written as .png). */
const AS_IS: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
/** Drawn under a re-encoded picture, so transparency never turns black in the JPEG. */
const BACKGROUND = "white";

/** What prepareImage needs from the browser (a test hands in fakes). */
export interface ImageDeps {
  decode(file: File): Promise<{ width: number; height: number; close(): void }>;
  /** Draws the bitmap at `size`, on `background` first when given. */
  draw(bitmap: unknown, size: { width: number; height: number }, background?: string): { encode(mime: string, quality: number): Promise<Blob> };
}

const browser: ImageDeps = {
  decode: (file) => createImageBitmap(file),
  draw: (bitmap, size, background) => {
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("no 2d canvas");
    if (background) {
      g.fillStyle = background;
      g.fillRect(0, 0, size.width, size.height);
    }
    g.drawImage(bitmap as CanvasImageSource, 0, 0, size.width, size.height);
    return {
      encode: (mime, quality) => new Promise((ok, fail) => {
        canvas.toBlob((b) => { if (b) ok(b); else fail(new Error("the image could not be encoded")); }, mime, quality);
      }),
    };
  },
};

/**
 * Reads, downscales and base64-encodes one picked or pasted image: a PNG, JPEG, WebP or GIF that
 * already fits goes as it is; anything bigger or of another type is drawn on white and sent as JPEG q82.
 */
export async function prepareImage(file: File, deps: ImageDeps = browser): Promise<PreparedImage> {
  const bitmap = await deps.decode(file);
  const size = fitSize(bitmap.width, bitmap.height);
  if (size.width === bitmap.width && size.height === bitmap.height && AS_IS.has(file.type)) {
    bitmap.close();
    return { name: file.name, mime: file.type, b64: await toB64(file) };
  }
  const drawn = deps.draw(bitmap, size, BACKGROUND);
  bitmap.close();
  return { name: file.name, mime: "image/jpeg", b64: await toB64(await drawn.encode("image/jpeg", IMAGE_QUALITY)) };
}
