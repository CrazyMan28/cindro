/** S05 haptics hook (C.chat-sessions): a no-op until the A units wire Android's vibrator. */
export type Haptic = "send" | "stop";

export function haptic(kind: Haptic): void {
  void kind;
}
