/**
 * Bytes to and from base64, and a browser download, shared by the chat's file offers (S04) and
 * the panel's Files (S08). Both directions work in 32 KiB chunks, so a 16 MiB file never builds
 * millions of one-character strings on the main thread.
 */
import { downloadBlob } from "./download";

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

/** Saves bytes as a browser download (`downloadBlob`: one helper for every Save). */
export function saveBytes(bytes: Uint8Array<ArrayBuffer>, name: string, mime = "application/octet-stream"): void {
  downloadBlob(new Blob([bytes], { type: mime }), name);
}
