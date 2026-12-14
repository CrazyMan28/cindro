/**
 * L02 the Browser stage (PLAN L02 build notes): the bot's browser on its computer, read through
 * `desktop.browser` (status and a screenshot every 2 s, tabs every 10 s, only while shown), and,
 * while you hold the controls, each change as one operation, in the order you made them.
 * `desktop.browser` is never queued and carries no request id: a change that didn't reach Core
 * is said, never replayed.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { stageWords } from "../copy/strings";
import { wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { BrowserOperation } from "../protocol/contractA/methods/desktop";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useServices } from "./services";

const t = stageWords.browser;
type Obj = Record<string, unknown>;

// ── Pure parts ─────────────────────────────────────────────────────────────────────────

/** An address you typed as one the browser may open (http or https, no credentials), else null. */
export function addressFor(typed: string): string | null {
  const raw = typed.trim();
  if (!raw) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  if (hasScheme && !/^https?:\/\//i.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || !u.hostname) return null;
  return u.href;
}

/** The largest screenshot shown, as base64 characters (8 MB of PNG). */
const MAX_B64 = Math.ceil((8 * 1024 * 1024 * 4) / 3);
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** A screenshot as a data URL, only when it is base64 and under 8 MB. */
export function pngSrc(b64: string | undefined): string | undefined {
  if (!b64 || b64.length > MAX_B64 || !B64.test(b64)) return undefined;
  return `data:image/png;base64,${b64}`;
}

export interface BrowserTab {
  id: number;
  title: string;
  url: string;
  active: boolean;
}

/** A tab as shown: its id, title, address and whether it is the one in front (never the host's window). */
export function browserTab(tab: Obj): BrowserTab {
  return {
    id: typeof tab.id === "number" ? tab.id : -1,
    title: typeof tab.title === "string" ? tab.title : "",
    url: typeof tab.url === "string" ? tab.url : "",
    active: tab.active === true,
  };
}

export interface PageNode {
  ref: string;
  role: string;
  name: string;
  kind: "click" | "type";
}

const CLICKS: ReadonlySet<string> = new Set(["link", "button", "checkbox", "radio", "tab", "menuitem", "option", "switch"]);
const TYPES: ReadonlySet<string> = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

/** What on the page can be clicked or typed into, with a name. */
export function pageNodes(nodes: readonly Obj[]): PageNode[] {
  const out: PageNode[] = [];
  for (const n of nodes) {
    const ref = typeof n.ref === "string" ? n.ref : "";
    const role = typeof n.role === "string" ? n.role : "";
    const name = typeof n.name === "string" ? n.name.trim() : "";
    if (!ref || !name) continue;
    if (CLICKS.has(role)) out.push({ ref, role, name, kind: "click" });
    else if (TYPES.has(role)) out.push({ ref, role, name, kind: "type" });
  }
  return out;
}

/** A refusal in the app's words, by code (Core's words are never shown). */
export function browserRefusal(e: unknown, bot: string): string {
  const code = e instanceof CoreError ? e.code : "";
  const r = t.refused;
  switch (code) {
    case "user_control":
      return r.user_control;
    case "network_denied":
      return r.network_denied(bot);
    case "desktop_starting":
      return r.desktop_starting;
    case "desktop_unavailable":
      return r.desktop_unavailable;
    case "no_agent_desktop":
      return r.no_agent_desktop(bot);
    case "emergency_stop":
      return r.emergency_stop;
    case "bad_request":
      return r.bad_request;
    case "user_control_required":
      return r.user_control_required;
    case "offline":
    case "closed":
      return r.offline;
    default:
      return stageWords.refused.other ?? "";
  }
}

// ── Hooks ──────────────────────────────────────────────────────────────────────────────

export interface BrowserPage {
  tabId: number | undefined;
  title: string;
  url: string;
  canBack: boolean;
  canForward: boolean;
  src: string | undefined;
}

const browse = (link: CoreLink, botId: string, operation: BrowserOperation, args: Obj = {}) => link.call("desktop.browser", { bot_id: botId, operation, arguments: args });

/** The page in front: its status, then its screenshot, read every 2 s while shown. */
export function useBrowserPage(botId: string) {
  return useCoreQuery(
    qk.browserView(botId),
    async (link): Promise<BrowserPage> => {
      const st = await browse(link, botId, "status");
      const tabId = st.id;
      const shot = await browse(link, botId, "screenshot", tabId === undefined ? {} : { tab_id: tabId });
      return { tabId, title: st.title ?? "", url: st.url ?? "", canBack: st.can_back === true, canForward: st.can_forward === true, src: pngSrc(shot.image_b64) };
    },
    { refetchInterval: wait("browserPoll") },
  );
}

/** The browser's tabs, read every 10 s while shown. */
export function useBrowserTabs(botId: string) {
  return useCoreQuery(qk.browserTabs(botId), async (link) => (await browse(link, botId, "tabs")).tabs?.map(browserTab) ?? [], { refetchInterval: wait("browserTabsPoll") });
}

/** What on the page can be clicked or typed into, read while the Page drawer is open. */
export function useBrowserNodes(botId: string, open: boolean) {
  return useCoreQuery(qk.browserPage(botId), async (link) => pageNodes((await browse(link, botId, "snapshot")).nodes ?? []), { when: open });
}

/**
 * Changes to the bot's browser, sent one after another in the order made; the page, its tabs and
 * (when asked) its snapshot are read again after each. The first refusal is said.
 */
export function useBrowserChanges(botId: string, name: string) {
  const { link } = useServices();
  const client = useQueryClient();
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(0);

  const change = useCallback(
    (operation: BrowserOperation, args: Obj, { reread = [] as (readonly unknown[])[] } = {}): Promise<boolean> => {
      if (!link) return Promise.resolve(false);
      setError(undefined);
      setBusy((n) => n + 1);
      const run = chain.current.then(async () => {
        try {
          await browse(link, botId, operation, args);
          return true;
        } catch (e) {
          setError(browserRefusal(e, name));
          return false;
        } finally {
          setBusy((n) => n - 1);
          for (const key of [qk.browserView(botId), qk.browserTabs(botId), ...reread]) void client.invalidateQueries({ queryKey: key });
        }
      });
      chain.current = run;
      return run;
    },
    [link, botId, name, client],
  );

  const refuse = useCallback((words: string | undefined) => { setError(words); }, []);
  return { change, refuse, error, busy: busy > 0 };
}
