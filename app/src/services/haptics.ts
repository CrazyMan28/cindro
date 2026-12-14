/**
 * S05 haptics hook (C.chat-sessions, DESIGN §8.4): a light tick on send and an error buzz when a
 * message didn't send, where the webview can vibrate (Android); a no-op on desktop. The chat's
 * Stop has none (STOP everything is L07's). A03 swaps in the native haptics plugin.
 */
export type Haptic = "send" | "error";

/** Pulse length per kind, in milliseconds (vibration, not motion). */
const PULSE: Readonly<Record<Haptic, number>> = { send: 8, error: 24 };

export function haptic(kind: Haptic): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  navigator.vibrate(PULSE[kind]);
}
