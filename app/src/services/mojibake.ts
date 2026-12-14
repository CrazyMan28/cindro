/**
 * Repairs text that was UTF-8 but read as Latin-1 (Core's stock voice labels use
 * QString::fromLatin1 on UTF-8 literals). Only text whose every character fits in one byte and
 * whose bytes are valid UTF-8 with at least one multi-byte sequence is changed.
 */
const decoder = new TextDecoder("utf-8", { fatal: true });

export function unMojibake(s: string): string {
  if (!/[Â-ô][\u0080-¿]/.test(s)) return s;
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xff) return s;
    bytes[i] = c;
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return s;
  }
}
