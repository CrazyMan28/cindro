/**
 * Bytes to and from base64, and a browser download, shared by the chat's file offers (S04) and
 * the panel's Files (S08). Both directions work in 32 KiB chunks, so a 16 MiB file never builds
 * millions of one-character strings on the main thread.
 */
import { wait } from "../design/motion";

const CHUNK = 0x8000;

export function bytesToB64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  return btoa(parts.join(""));
}

export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Saves bytes as a browser download. The object URL is let go a while later, not at once, so
 * WebKit and Firefox finish the download first. (A07 adds the native save dialog; an Android
 * WebView does not save a blob download until then.)
 */
export function saveBytes(bytes: Uint8Array<ArrayBuffer>, name: string, mime = "application/octet-stream"): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  // In the document while clicked, and the URL kept a while: some engines start the download
  // only after the click returns, and drop it when the URL is already gone (S04).
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { URL.revokeObjectURL(url); }, wait("downloadRevoke"));
}
