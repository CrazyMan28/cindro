/**
 * Keyboard helpers every field shares (the composer's `/` menu, the Ask dialog).
 */

/**
 * An Enter that belongs to an IME (it picks a candidate, it doesn't send): composing now, or the
 * key event WebKit and Android keyboards send as code 229 right after composition ends. keyCode is
 * deprecated but it is the only signal for that last case, so it is read by name. Arrow keys
 * during composition move between candidates, so callers leave those alone too.
 */
export const isImeEnter = (e: KeyboardEvent): boolean => e.isComposing || e.key === "Process" || Reflect.get(e, "keyCode") === 229;

/** A DOM id built from data (session ids, names): only characters an IDREF can carry. */
export const domId = (prefix: string, key: string): string => `${prefix}-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
