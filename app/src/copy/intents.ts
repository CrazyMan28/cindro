/**
 * Cross-window UI intents (ARCHITECTURE: one Tauri event channel, `ui-intent`). The main
 * window handles them; Settings is a sheet, not a window.
 */
import { z } from "zod";

export const UI_INTENT_EVENT = "ui-intent";

const uiIntent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("open-chat"), botId: z.string().min(1).optional() }),
  z.object({ type: z.literal("open-settings"), section: z.string().min(1).optional() }),
  z.object({ type: z.literal("focus-card"), cardId: z.string().min(1) }),
  z.object({ type: z.literal("summon-expand") }),
]);

export type UiIntent = z.infer<typeof uiIntent>;

/** A valid intent, or null for anything else (never throws: the payload comes from IPC). */
export function parseIntent(raw: unknown): UiIntent | null {
  const r = uiIntent.safeParse(raw);
  return r.success ? r.data : null;
}
