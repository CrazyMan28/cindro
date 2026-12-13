/**
 * Cross-window UI intents (ARCHITECTURE §6.4: one Tauri event channel, `ui-intent`). The main
 * window handles them; Settings is a sheet, not a window. The composer's intent table (IntentChip,
 * DESIGN §5) is a different thing and lives in `copy/intents.ts` (PLAN S05).
 */
import { z } from "zod";

export const UI_INTENT_EVENT = "ui-intent";

/** The six Settings sections of DESIGN.md §6.12, by id (the `src/screens/settings/<id>` folders). */
export const SETTINGS_SECTIONS = ["you", "bots", "connections", "permissions", "vault", "usage"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

const uiIntent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("open-chat"), botId: z.string().min(1).optional() }),
  z.object({ type: z.literal("open-settings"), section: z.enum(SETTINGS_SECTIONS).optional() }),
  z.object({ type: z.literal("focus-card"), cardId: z.string().min(1) }),
  z.object({ type: z.literal("summon-expand") }),
]);

export type UiIntent = z.infer<typeof uiIntent>;

/** A valid intent, or null for anything else (never throws: the payload comes from IPC). */
export function parseIntent(raw: unknown): UiIntent | null {
  const r = uiIntent.safeParse(raw);
  return r.success ? r.data : null;
}
