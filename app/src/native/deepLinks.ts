/**
 * cindro:// deep links (ARCHITECTURE 5.3, PLAN F09). Only the known shapes map to a place; ids
 * are checked; anything else is refused (null), so a crafted link can't reach a hidden route.
 * On Android, a launch whose referrer is another app is ignored.
 */
import { isId } from "../routes/search";

export const OWN_PACKAGE = "com.cindro.app";
const CHALLENGE = /^[A-Za-z0-9_-]{1,512}$/;

export interface DeepLinkCtx {
  platform: "desktop" | "android";
  /** Who a session belongs to, from the stores (bots.list / session.history). */
  session(sid: string): { botId: string; standing: boolean } | undefined;
  /** Android: the launch referrer (`android-app://pkg` or a package name), if any. */
  referrer?: string | null;
}

export type DeepTarget =
  | { to: "/team/$botId"; params: { botId: string } }
  | { to: "/team/$botId/s/$sessionId"; params: { botId: string; sessionId: string } }
  | { to: "/home"; search: { unlock: string } | { voice: true } | { preview: string } };

function fromOtherApp(referrer: string | null | undefined): boolean {
  if (referrer === undefined || referrer === null || referrer === "") return false;
  const pkg = referrer.startsWith("android-app://") ? referrer.slice("android-app://".length).split("/")[0] : referrer;
  return pkg !== OWN_PACKAGE;
}

export function mapDeepLink(url: string, ctx: DeepLinkCtx): DeepTarget | null {
  if (ctx.platform === "android" && fromOtherApp(ctx.referrer)) return null;
  if (!url.startsWith("cindro://")) return null;
  const rest = url.slice("cindro://".length);
  if (/[%?#\\]/.test(rest)) return null;
  const parts = rest.split("/");
  const [kind, arg, ...extra] = parts;
  if (extra.length > 0) return null;
  switch (kind) {
    case "chat": {
      if (arg === undefined || !isId(arg)) return null;
      const s = ctx.session(arg);
      if (!s || !isId(s.botId)) return null;
      return s.standing
        ? { to: "/team/$botId", params: { botId: s.botId } }
        : { to: "/team/$botId/s/$sessionId", params: { botId: s.botId, sessionId: arg } };
    }
    case "bot":
      return arg !== undefined && isId(arg) ? { to: "/team/$botId", params: { botId: arg } } : null;
    case "unlock":
      return arg !== undefined && CHALLENGE.test(arg) ? { to: "/home", search: { unlock: arg } } : null;
    case "voice":
      return arg === undefined ? { to: "/home", search: { voice: true } } : null;
    case "preview":
      return arg !== undefined && isId(arg) ? { to: "/home", search: { preview: arg } } : null;
    default:
      return null;
  }
}
