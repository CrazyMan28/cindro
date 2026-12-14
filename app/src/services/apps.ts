/**
 * A bot's app (L03, P.bot-apps). Core has no bot apps yet (gap: `apps.*`, the `cindro-app`
 * scheme), so nothing loads one; when it does, the frame is opaque-origin and the only words
 * between it and Cindro are these: the app says ready or resize, Cindro says the theme.
 */
import { z } from "zod";

/** Scripts and forms only: never same-origin, top navigation, popups, modals or downloads. */
export const APP_SANDBOX = "allow-scripts allow-forms";

const BOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Where a bot's app loads from (ARCHITECTURE §475), or undefined for an odd bot id. */
export const appFrameUrl = (botId: string): string | undefined => (BOT_ID.test(botId) ? `cindro-app://${botId}/` : undefined);

const AppMessage = z.discriminatedUnion("type", [
  z.object({ v: z.literal(1), type: z.literal("ready") }).strict(),
  z.object({ v: z.literal(1), type: z.literal("resize"), height: z.number().int().min(1).max(4000) }).strict(),
]);
export type AppMessage = z.infer<typeof AppMessage>;

/** One message from the app, or undefined for anything else. */
export function parseAppMessage(data: unknown): AppMessage | undefined {
  const r = AppMessage.safeParse(data);
  return r.success ? r.data : undefined;
}

/** The only thing Cindro ever tells an app. */
export const themeMessage = (theme: "dark" | "light") => ({ v: 1 as const, type: "theme" as const, theme });
