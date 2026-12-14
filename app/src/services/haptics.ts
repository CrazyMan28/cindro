/**
 * S05 haptics hook (C.chat-sessions): a short buzz where the webview can vibrate (Android); a
 * no-op on desktop. The A units may swap this for the native haptics plugin.
 */
export type Haptic = "send" | "stop" | "error";

/** Pulse length per kind, in milliseconds (vibration, not motion). */
const PULSE: Readonly<Record<Haptic, number>> = { send: 8, stop: 16, error: 24 };

export function haptic(kind: Haptic): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  navigator.vibrate(PULSE[kind]);
}
