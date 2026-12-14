/**
 * The Connected tile (P03): Accounts and Tools & add-ons. Core sends no event when these lists
 * change (PLAN Core gaps), so each change reads its list again. A change Core holds waits for an
 * OK — the host-security hold, or an install ask Core replays itself on Allow — and `useHeldCall`
 * follows it to the end: applied, said no, couldn't apply, or a second ask. Keys are taken from
 * their SecureField once, at send, and are never kept here. Core's own words (add-on names and
 * descriptions, refusals, test errors) pass through `plainText` before they show.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { connected as copy, ui } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { Connection, Grants } from "../protocol/contractA/methods/connected";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import type { CallOpts } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useChatSession } from "./chat";
import { setDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { coreWords } from "./onboarding";
import { useServices, useToasts } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * The methods Core doesn't route to a phone (DeviceServer has no branch for them; checked live by
 * tests/contract/connected.contract.test.ts). The tile never asks a phone for them. The key and
 * mail-watch methods are `connector.*`, which a phone does get.
 */
export const PHONE_UNROUTED = [
  "mcp.pins.list",
  "mcp.pins.approve",
  "mcp.gateway.status",
  "mcp.cli_list",
  "mcp.cli_set_enabled",
  "connectors.list",
  "connectors.remove",
] as const;

export function useIsPhone(): boolean {
  return useServices().link?.role === "phone";
}

// ------------------------------------------------------------------ Core's words, in plain words

const PLAIN: [RegExp, string][] = [
  [/\ban MCP server\b/gi, "a tool connection"],
  [/\bMCP servers\b/gi, "tool connections"],
  [/\bMCP server\b/gi, "tool connection"],
  [/\ban MCP\b/gi, "a"],
  [/\bMCP tools\b/gi, "tools"],
  [/\bMCP tool\b/gi, "tool"],
  [/\bMCP\b/gi, "tool"],
  [/\ba plugin\b/gi, "an add-on"],
  [/\bplugins\b/gi, "add-ons"],
  [/\bplugin\b/gi, "add-on"],
  [/\bconnectors\b/gi, "accounts"],
  [/\bconnector\b/gi, "account"],
  [/\bproviders\b/gi, "services"],
  [/\bprovider\b/gi, "service"],
];

/** Core's text without the words the app never shows (glossary: tool connection, add-on). */
export function plainText(text: string): string {
  return PLAIN.reduce((t, [re, to]) => t.replace(re, to), text);
}

/** Core's refusal in plain words: never `unknown method: …`, never jargon. */
export function plainRefusal(e: unknown): string {
  if (e instanceof CoreError) {
    if (e.code === "not_confirmed") return copy.notConfirmed;
    if (e.code === "unknown_method") return copy.onComputer;
    if (e.code === "independent_authorization_required") return copy.needsPin;
    if (e.code === "too_many_pending") return copy.tooMany;
  }
  return plainWords(coreWords(e));
}

function plainWords(words: string): string {
  if (/must (use|be) https/i.test(words)) return copy.httpsOnly;
  if (/\bprivate\b|link-local/i.test(words)) return copy.privateAddress;
  if (/^unknown method/i.test(words)) return copy.onComputer;
  return plainText(words.replace(/^refused:\s*/i, ""));
}

// ------------------------------------------------------------------ a call Core may hold

/** The held answer's approval id and Core's reason, when Core held the call. */
export function heldAsk(r: unknown): { id: string; reason: string } | undefined {
  const o = (r ?? {}) as Obj;
  if (o.needs_approval !== true && o.state !== "needs_approval" && o.state !== "awaiting_authorization") return undefined;
  return { id: str(o.approval_id), reason: str(o.reason) };
}

/** Why Core asks before an install, in plain words. */
export function askWhy(reason: string): string {
  if (/malware|advisory/i.test(reason)) return copy.tools.askWhy.malware;
  if (/computer-use|computer use/i.test(reason)) return copy.tools.askWhy.computer;
  if (/sign|trusted|verif/i.test(reason)) return copy.tools.askWhy.unchecked;
  return reason ? plainText(reason) : "";
}

/** Who a held change waits for: the phone's own fingerprint, or (on a computer) the phone. */
export function useWaitingWords(): string {
  return useIsPhone() ? ui.waitingForFingerprint : ui.waitingForPhone;
}

export interface HeldCall {
  run: <M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts) => Promise<ResultOf<M> | undefined>;
  /** The call is on its way. */
  busy: boolean;
  /** Core holds it for an OK: these words say who it waits for. */
  waiting: string | undefined;
  /** Why Core asks (an install ask's reason, in plain words). */
  why: string;
  /** Core refused it, or couldn't apply it after the OK. */
  error: string | undefined;
  /** The refusal's code (`independent_authorization_required` offers a fix). */
  code: string | undefined;
  /** You said no on the phone. */
  saidNo: boolean;
  clear: () => void;
}

interface Wait {
  id: string;
  /** A second ask Core raised while replaying the first (an install ask after the security OK). */
  next: string | undefined;
}

/**
 * One change and its whole outcome. A held change waits until Core says how it ended:
 * `security.configuration_applied` (computers only) and `approval.resolved` (every device) for its
 * id. An install ask Core raises while replaying it (`approval.requested`, kind `install`) is
 * followed. `onLanded` runs once the change is in place; the tile's lists are read again then.
 */
export function useHeldCall(onLanded?: (r: unknown) => void): HeldCall {
  const { link } = useServices();
  const client = useQueryClient();
  const words = useWaitingWords();
  const landed = useRef(onLanded);
  useEffect(() => {
    landed.current = onLanded;
  }, [onLanded]);
  const [busy, setBusy] = useState(false);
  const [wait, setWaitState] = useState<Wait | undefined>(undefined);
  const waitRef = useRef<Wait | undefined>(undefined);
  const setWait = useCallback((w: Wait | undefined) => {
    waitRef.current = w;
    setWaitState(w);
  }, []);
  const [why, setWhy] = useState("");
  const [error, setError] = useState<{ why: string; code: string } | undefined>(undefined);
  const [saidNo, setSaidNo] = useState(false);
  const result = useRef<unknown>(undefined);

  const reread = useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.connected() });
  }, [client]);

  const land = useCallback(() => {
    setWait(undefined);
    setWhy("");
    reread();
    // An install Core replays after it announces the OK: read again once it has had a moment.
    setTimeout(reread, 1500);
    landed.current?.(result.current);
  }, [reread, setWait]);

  const waiting = wait !== undefined;
  useEffect(() => {
    if (!link || !waiting) return;
    return link.onEvent((e) => {
      const w = waitRef.current;
      if (!w) return;
      const d = (e.data ?? {}) as Obj;
      if (e.event === "approval.requested") {
        if (str(d.kind) === "install" && !w.next) waitRef.current = { ...w, next: str(d.approval_id) };
        return;
      }
      if (e.event !== "security.configuration_applied" && e.event !== "approval.resolved") return;
      if (str(d.approval_id) !== w.id) return;
      if (e.event === "security.configuration_applied") {
        if (d.ok === false) {
          setWait(undefined);
          setError({ why: plainWords(str(d.error)), code: "apply_error" });
        } else if (w.next) {
          setWait({ id: w.next, next: undefined });
        } else {
          land();
        }
        return;
      }
      const decision = str(d.decision).toLowerCase();
      if (decision.startsWith("deny") || decision.startsWith("reject")) {
        setWait(undefined);
        setSaidNo(true);
        return;
      }
      const applyError = str(d.apply_error);
      if (applyError) {
        setWait(undefined);
        setError({ why: plainWords(applyError), code: "apply_error" });
        return;
      }
      if (w.next) setWait({ id: w.next, next: undefined });
      else land();
    });
  }, [link, waiting, land, setWait]);

  const clear = useCallback(() => {
    setWait(undefined);
    setError(undefined);
    setSaidNo(false);
    setWhy("");
  }, [setWait]);

  const run = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      setBusy(true);
      setError(undefined);
      setSaidNo(false);
      setWhy("");
      setWait(undefined);
      try {
        const r = await link.call(method, params, opts);
        result.current = r;
        const held = heldAsk(r);
        if (held) {
          setWhy(askWhy(held.reason));
          setWait({ id: held.id, next: undefined });
        }
        return r;
      } catch (e) {
        setError({ why: plainRefusal(e), code: e instanceof CoreError ? e.code : "" });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [link, setWait],
  );

  return { run, busy, waiting: wait ? words : undefined, why, error: error?.why, code: error?.code, saidNo, clear };
}

/** A toast with Undo; an Undo Core holds says who it waits for, one Core refuses says why. */
export function useUndoToast(): <M extends MethodName>(text: string, method: M, params: ParamsOf<M>, opts?: CallOpts) => void {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const words = useWaitingWords();
  return useCallback(
    <M extends MethodName>(text: string, method: M, params: ParamsOf<M>, opts?: CallOpts) => {
      show(text, {
        label: copy.undo,
        run: () => {
          if (!link) return;
          link.call(method, params, opts).then(
            (r) => {
              if (heldAsk(r)) show(words);
              void client.invalidateQueries({ queryKey: qk.connected() });
            },
            (e: unknown) => { show(copy.undoFailed(plainRefusal(e))); },
          );
        },
      });
    },
    [link, show, client, words],
  );
}

/** Closes the sheet and puts these words, ready to send, in Cindro's chat. */
export function useAskWords(): (words: string) => void {
  const navigate = useNavigate();
  const sid = useChatSession("exec", undefined).sid;
  return useCallback(
    (words: string) => {
      setDraft(sid ?? "bot:exec", words);
      void navigate({ to: "/team/$botId", params: { botId: "exec" }, replace: true });
    },
    [navigate, sid],
  );
}

// ------------------------------------------------------------------ Accounts

export const SERVICES = ["google", "github", "canvas"] as const;
export type Service = (typeof SERVICES)[number];

/** Which account a scope belongs to (`gmail.read` is Google's). */
export function serviceOf(scope: string): Service | undefined {
  const head = scope.split(".")[0] ?? "";
  if (head === "gmail" || head === "calendar" || head === "drive") return "google";
  if (head === "github" || head === "canvas") return head;
  return undefined;
}

/** Core's account states: `connected`, `revoked` (signed out, the row kept) and `error`. */
export type AccountState = "connected" | "needs" | "off";

export function accountState(conn: Connection | undefined): AccountState {
  if (!conn) return "off";
  if (conn.status === "connected") return "connected";
  if (conn.status === "error") return "needs";
  return "off";
}

/** Google's services at sign-in (Core keeps them as the connection's `scopes`) → the scopes they allow. */
const GOOGLE_SCOPES: Readonly<Record<string, readonly string[]>> = {
  gmail: ["gmail.read"],
  gmail_compose: ["gmail.write"],
  calendar: ["calendar.read", "calendar.write"],
  drive: ["drive.read"],
};

/** Which of the account's scopes its sign-in allows, and which it doesn't. */
export function allowedScopes(service: Service, conn: Connection | undefined, all: readonly string[]): { allowed: string[]; missing: string[] } {
  const mine = all.filter((x) => serviceOf(x) === service);
  if (service !== "google") return { allowed: mine, missing: [] };
  const signed = new Set((conn?.scopes ?? []).flatMap((s) => GOOGLE_SCOPES[s] ?? [s]));
  return { allowed: mine.filter((x) => signed.has(x)), missing: mine.filter((x) => !signed.has(x)) };
}

export function useAccounts(on = true) {
  return useCoreQuery(qk.accounts(), (link) => link.call("connector.list", {}), { when: on }).data;
}

/** Puts Core's answer to a grant or an ungrant in place, so a switch shows what Core holds. */
export function useSetGrants(): (grants: Grants) => void {
  const client = useQueryClient();
  return useCallback(
    (grants) => {
      client.setQueryData(qk.accounts(), (old: unknown) => (old && typeof old === "object" ? { ...old, grants } : old));
    },
    [client],
  );
}

export function useMailWatch(on: boolean) {
  return useCoreQuery(qk.mailWatch(), (link) => link.call("connector.google.watch.status", {}), { when: on }).data;
}

export type Part = "accounts" | "mail" | "tools" | "pins" | "addons" | "brainTools" | "oldLinks";

/** Reads one part of the tile again: Core broadcasts nothing for these. */
export function useRefetchConnected(): (what?: Part) => void {
  const client = useQueryClient();
  return useCallback(
    (what) => {
      const key = what
        ? { accounts: qk.accounts(), mail: qk.mailWatch(), tools: qk.tools(), pins: qk.toolPins(), addons: qk.addOns(), brainTools: qk.brainTools(), oldLinks: qk.oldLinks() }[what]
        : qk.connected();
      void client.invalidateQueries({ queryKey: key });
    },
    [client],
  );
}

/** "until 3 Mar" for the instant-mail watch's end (Core sends seconds, or ms on newer builds). */
export function untilDate(expiry: number): string {
  if (!expiry) return "";
  const ms = expiry > 1e12 ? expiry : expiry * 1000;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// ------------------------------------------------------------------ Tools & add-ons

/** Rows other places own: an old Google link, a brain's own tool imported, an add-on's own row. */
function ownedElsewhere(t: { id: string; name: string }): boolean {
  return t.id.startsWith("plugin:") || t.name.startsWith("cli:") || t.name.startsWith("google-");
}

export function useTools(on = true) {
  const servers = useCoreQuery(qk.tools(), (link) => link.call("mcp.list", {}), { when: on }).data?.servers;
  return useMemo(() => servers?.filter((t) => !ownedElsewhere(t)), [servers]);
}

export interface ChangedTool {
  serverId: string;
  server: string;
  tool: string;
  /** The tool's name in plain words (`delete_all` → "Delete all"). */
  label: string;
  isNew: boolean;
}

/** `delete_all` → "Delete all". */
export function toolLabel(id: string): string {
  const words = id.replace(/[_\-.]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words ? (words[0] ?? "").toUpperCase() + words.slice(1) : id;
}

/**
 * The tools Core quarantined — new after the first listing, or changed since you allowed them —
 * for connections that still exist. Not on a phone: Core doesn't route `mcp.pins.*` there.
 */
export function useChangedTools(on = true): ChangedTool[] | undefined {
  const phone = useIsPhone();
  const servers = useCoreQuery(qk.tools(), (link) => link.call("mcp.list", {}), { when: on && !phone }).data?.servers;
  const pins = useCoreQuery(qk.toolPins(), (link) => link.call("mcp.pins.list", {}), { when: on && !phone }).data?.pins;
  return useMemo(() => {
    if (phone) return [];
    if (!pins || !servers) return undefined;
    const byId = new Map(servers.map((t) => [t.id, t]));
    return Object.entries(pins)
      .filter(([, p]) => p.state === "quarantined")
      .flatMap(([key, p]) => {
        const at = key.indexOf("/");
        const serverId = key.slice(0, at);
        const tool = key.slice(at + 1);
        const t = byId.get(serverId);
        if (!t) return [];
        return [{ serverId, server: plainText(t.name || serverId), tool, label: toolLabel(tool), isNew: p.reason !== "schema changed" }];
      });
  }, [phone, pins, servers]);
}

export function useAddOns(on = true) {
  return useCoreQuery(qk.addOns(), (link) => link.call("plugins.catalog", {}), { when: on }).data?.plugins;
}

/** Not on a phone: Core doesn't route `mcp.cli_*` there. */
export function useBrainTools(on: boolean) {
  const phone = useIsPhone();
  return useCoreQuery(qk.brainTools(), (l) => l.call("mcp.cli_list", {}), { when: on && !phone }).data?.servers;
}

/** Not on a phone: Core doesn't route `mcp.gateway.*` there. */
export function useGateway(on: boolean) {
  const phone = useIsPhone();
  return useCoreQuery(qk.gateway(), (link) => link.call("mcp.gateway.status", {}), { when: on && !phone }).data;
}

/** Not on a phone: Core doesn't route `connectors.*` there. */
export function useOldLinks(on: boolean) {
  const phone = useIsPhone();
  return useCoreQuery(qk.oldLinks(), (l) => l.call("connectors.list", {}), { when: on && !phone }).data?.connectors;
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?$/i;

/** "Built into Cindro", "On this computer" (a command or a loopback address), or the web host. */
export function whereItRuns(t: { transport: string; endpoint: string; builtin?: boolean }): string {
  if (t.builtin) return copy.tools.builtIn;
  if (t.transport === "stdio") return copy.tools.here;
  try {
    const host = new URL(t.endpoint).host;
    return LOOPBACK.test(host) ? copy.tools.here : host;
  } catch {
    return t.endpoint;
  }
}

/** Core takes https, or plain http only on this computer (McpRegistry::endpointAllowed). */
export function addressOk(address: string): boolean {
  try {
    const u = new URL(address.trim());
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && LOOPBACK.test(u.host);
  } catch {
    return false;
  }
}

const FILES = new Set(["fs", "filesystem", "files"]);

/** One add-on permission in plain words: `fs.read`, `network`, `filesystem:/tmp/x`, `network:host`. */
export function permissionWords(p: string): string {
  const t = copy.tools;
  const colon = p.indexOf(":");
  const kind = (colon >= 0 ? p.slice(0, colon) : p).split(".")[0] ?? "";
  const target = colon >= 0 ? p.slice(colon + 1) : "";
  const sub = colon >= 0 ? "" : p.split(".")[1] ?? "";
  const what = FILES.has(kind) && sub === "read" ? t.permissionReadOnly : t.permissionKinds[kind] ?? t.permissionOther;
  if (!target) return what;
  return FILES.has(kind) ? t.permissionIn(what, target) : t.permissionAt(what, target);
}

export function permissionsLine(ps: readonly string[]): string {
  return [...new Set(ps.map(permissionWords))].join(", ");
}

// ------------------------------------------------------------------ the tile's summary

/** What needs you on the Connected tile: accounts to sign in again, and tools to OK. */
export function useConnectedNeeds(): number | undefined {
  const accounts = useAccounts();
  const changed = useChangedTools();
  if (!accounts || !changed) return undefined;
  return accounts.connections.filter((c) => accountState(c) === "needs").length + changed.length;
}
