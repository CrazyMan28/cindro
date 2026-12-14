/**
 * cindro:// deep links (ARCHITECTURE 5.3, PLAN F09). Only the known shapes map to a place; ids
 * are checked; anything else is refused (null), so a crafted link can't reach a hidden route.
 *
 * On Android, a launch from another app is ignored. The Intent referrer is spoofable, so native
 * (A-units) must pass an origin it can prove: `Activity.getLaunchedFromPackage()` on API 34+, or
 * a nonce it put in its own PendingIntents. With no proven origin (null or "") a link may still
 * navigate, but `unlock` and `voice` carry `confirm`, so their owners ask for an in-app OK.
 */
import { INBOX_SEGMENTS, isId, type InboxSegment } from "../routes/search";

export const OWN_PACKAGE = "com.cindro.app";
const CHALLENGE = /^[A-Za-z0-9_-]{1,512}$/;

export interface DeepLinkCtx {
  platform: "desktop" | "android";
  /** Who a session belongs to, from the stores (bots.list / session.history). */
  session(sid: string): { botId: string; standing: boolean } | undefined;
  /**
   * Android: who launched the link (`android-app://pkg` or a package name), proven by native as
   * above; null or "" when it can't be proven.
   */
  referrer?: string | null | undefined;
}

export type DeepTarget =
  | { to: "/team/$botId"; params: { botId: string } }
  | { to: "/team/$botId/s/$sessionId"; params: { botId: string; sessionId: string } }
  | { to: "/home"; search: { unlock: string; confirm?: true } | { voice: true; confirm?: true } | { preview: string } }
  /** S09: an Inbox segment; a notification's link also names its row, which then pulses (#10). */
  | { to: "/inbox/$segment"; params: { segment: InboxSegment }; search?: { row: string } };

const isSegment = (v: string): v is InboxSegment => (INBOX_SEGMENTS as readonly string[]).includes(v);

type Origin = "own" | "other" | "unknown";

function originOf(referrer: string | null | undefined): Origin {
  if (referrer === undefined || referrer === null || referrer === "") return "unknown";
  const pkg = referrer.startsWith("android-app://") ? referrer.slice("android-app://".length).split("/")[0] : referrer;
  return pkg === OWN_PACKAGE ? "own" : "other";
}

export function mapDeepLink(url: string, ctx: DeepLinkCtx): DeepTarget | null {
  const origin: Origin = ctx.platform === "android" ? originOf(ctx.referrer) : "own";
  if (origin === "other") return null;
  const confirm = origin === "unknown" ? ({ confirm: true } as const) : {};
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
      return arg !== undefined && CHALLENGE.test(arg) ? { to: "/home", search: { unlock: arg, ...confirm } } : null;
    case "voice":
      return arg === undefined ? { to: "/home", search: { voice: true, ...confirm } } : null;
    case "preview":
      return arg !== undefined && isId(arg) ? { to: "/home", search: { preview: arg } } : null;
    case "notify":
      return arg !== undefined && isId(arg)
        ? { to: "/inbox/$segment", params: { segment: "updates" }, search: { row: `notify:${arg}` } }
        : null;
    case "inbox":
      return arg !== undefined && isSegment(arg) ? { to: "/inbox/$segment", params: { segment: arg } } : null;
    default:
      return null;
  }
}
