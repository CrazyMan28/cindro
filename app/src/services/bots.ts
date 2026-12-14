/**
 * Team's data (S03): the bots, the pins and the live subagents, each a Core query; the bots'
 * chats watched while Team is shown, with their first history page loaded (the same windowed
 * page S04's chat opens with); pin changes shown at once, saved one at a time (the latest intent
 * wins) and rolled back to Core's own pins on a refusal (DESIGN §8.1 low-risk changes); prefetch
 * of a bot's panel and chat on a deliberate hover, a focus or a press; Hire a bot opens the
 * executive's chat.
 */
import { useQueryClient } from "@tanstack/react-query";
import { animate } from "motion/react";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { errors, pages } from "../copy/strings";
import { motion, wait } from "../design/motion";
import { tokens } from "../design/tokens";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import {
  botRows,
  pinnedFaces,
  samePins,
  subagentTree,
  type BotRow,
  type SeenSession,
  type SubagentTree,
} from "../screens/bots/model";
import { sharedClock } from "../store/clock";
import type { AppStore, Message, SessionView } from "../store/ingest";
import { EXEC_BOT, formatActivity, makeActivitySelector, type ActivityKind } from "../store/selectors/activity";
import { detailLevel, type DetailLevel } from "../store/view";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useReadiness, useServices, useToasts } from "./services";
import type { StoreApi } from "zustand/vanilla";

type Prefs = Record<string, unknown> & { pins?: string[] | undefined; detail?: unknown; screens?: unknown };

export interface BotsQuery {
  /** The bots, one row each, by Core's order rules; undefined until Core has said. */
  rows: BotRow[] | undefined;
  failed: boolean;
  retry: () => void;
  /** When Core last said (this app's clock); 0 before it has. */
  updatedAt: number;
}

/** `bots.list`, fed to the store too (it maps chats to their bots). */
export function useBotRows(): BotsQuery {
  const { app } = useServices();
  const q = useCoreQuery(qk.bots(), async (link) => {
    const r = await link.call("bots.list", {});
    app.getState().applyResult("bots.list", {}, r);
    return r;
  });
  const rows = useMemo(() => (q.data ? botRows(q.data.bots) : undefined), [q.data]);
  const { refetch } = q;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { rows, failed: q.isError, retry, updatedAt: q.dataUpdatedAt };
}

function usePrefsQuery() {
  return useCoreQuery(qk.prefs(), (link) => link.call("ui.prefs.get", {}));
}

const LEVELS: ReadonlySet<string> = new Set(["simple", "detailed"]);
const level = (v: unknown): DetailLevel | undefined => (typeof v === "string" && LEVELS.has(v) ? (v as DetailLevel) : undefined);

/** Team's detail level: `screens.team`, else the global `detail`, else Simple (`ui.prefs`). */
export function useTeamDetail(): DetailLevel {
  const prefs = usePrefsQuery().data as Prefs | undefined;
  const screens: Record<string, DetailLevel> = {};
  if (prefs?.screens && typeof prefs.screens === "object") {
    for (const [k, v] of Object.entries(prefs.screens as Record<string, unknown>)) {
      const l = level(v);
      if (l) screens[k] = l;
    }
  }
  const global = level(prefs?.detail);
  return detailLevel(global ? { level: global, screens } : { screens }, "team");
}

/** A change to the pins: the next list from the shown one. */
export type PinOp = (pins: readonly string[]) => string[];

export interface PinFailure {
  /** The pin (a bot id) or "faces" (a reorder) the change came from. */
  origin: string;
  /** Core's plain reason. */
  reason: string;
  /** When it was refused (this app's clock); a fresh value for each refusal. */
  at: number;
}

export interface Pins {
  /** The pins as shown (Core's, with the changes still being saved); undefined until Core has said. */
  pins: string[] | undefined;
  /** `ui.prefs.get` failed: nothing is known about the pins. */
  loadFailed: boolean;
  reload: () => void;
  /** Applies `op` at once and saves it; a change that changes nothing is not sent. */
  save: (op: PinOp, origin: string) => void;
  /** The last refusal, until it is redone or Core's pins change. */
  failure: PinFailure | undefined;
  /** Redoes every change the refusal rolled back, on top of the pins as they are now. */
  retry: () => void;
}

interface Pending {
  ops: PinOp[];
  origins: string[];
  /** How many of `ops` the save in flight carries; 0 when none is in flight. */
  sent: number;
  failed: { ops: PinOp[]; origins: string[] };
}

const reasonOf = (e: unknown): string => {
  const code = typeof e === "object" && e !== null && "code" in e ? String(e.code) : "";
  return code in errors ? errors[code as keyof typeof errors].what : "";
};

/**
 * The pins (`ui.prefs.pins`). The query cache holds only what Core said; changes waiting to be
 * saved sit on top of it here, so a refusal rolls back to Core's latest pins (another device's
 * change included) and never touches the rest of the prefs. One `ui.prefs.set` at a time: what
 * changes meanwhile goes next as one list. Ids that are no longer bots (`known`) are dropped
 * from what is saved.
 */
export function usePins(known: readonly BotRow[] | undefined): Pins {
  const { link } = useServices();
  const client = useQueryClient();
  const q = usePrefsQuery();
  const server = (q.data as Prefs | undefined)?.pins;
  const loaded = q.data !== undefined;
  // The save engine works on this ref (its callbacks outlive renders); `ops` mirrors it for render.
  const pending = useRef<Pending>({ ops: [], origins: [], sent: 0, failed: { ops: [], origins: [] } });
  const [ops, setOps] = useState<readonly PinOp[]>([]);
  const [failure, setFailure] = useState<PinFailure | undefined>(undefined);
  const knownIds = useMemo(() => (known ? new Set(known.map((r) => r.id)) : undefined), [known]);
  const prune = useCallback((p: readonly string[]) => (knownIds ? p.filter((id) => knownIds.has(id)) : [...p]), [knownIds]);
  const apply = useCallback(
    (list: readonly PinOp[], base: readonly string[]) => list.reduce<string[]>((p, op) => op(prune(p)), [...base]),
    [prune],
  );
  const shown = useCallback(() => apply(pending.current.ops, client.getQueryData<Prefs>(qk.prefs())?.pins ?? []), [apply, client]);
  const mirror = useCallback(() => { setOps([...pending.current.ops]); }, []);

  const send = useCallback(() => {
    const st = pending.current;
    const next = (): void => {
      if (!link || st.sent > 0 || st.ops.length === 0) return;
      st.sent = st.ops.length;
      const pins = shown();
      link.call("ui.prefs.set", { pins }).then(
        (prefs) => {
          st.ops.splice(0, st.sent);
          st.origins.splice(0, st.sent);
          st.sent = 0;
          client.setQueryData<Prefs>(qk.prefs(), (p) => ({ ...p, ...prefs }));
          if (st.ops.length > 0) next();
          else setFailure(undefined);
          mirror();
        },
        (e: unknown) => {
          st.failed = { ops: [...st.ops], origins: [...st.origins] };
          const origin = st.origins.at(-1) ?? "faces";
          st.ops = [];
          st.origins = [];
          st.sent = 0;
          setFailure({ origin, reason: reasonOf(e), at: sharedClock().now() });
          mirror();
        },
      );
    };
    next();
  }, [link, shown, client, mirror]);

  const save = useCallback((op: PinOp, origin: string) => {
    if (client.getQueryData(qk.prefs()) === undefined) return;
    const before = prune(shown());
    if (samePins(op(before), before)) return;
    pending.current.ops.push(op);
    pending.current.origins.push(origin);
    mirror();
    send();
  }, [client, prune, shown, mirror, send]);

  const retry = useCallback(() => {
    const { ops: again, origins } = pending.current.failed;
    pending.current.failed = { ops: [], origins: [] };
    setFailure(undefined);
    pending.current.ops.push(...again);
    pending.current.origins.push(...origins);
    mirror();
    send();
  }, [mirror, send]);

  // Core's pins changed (another device, a reload) after a refusal, with nothing waiting: the
  // refusal is old news.
  const stale = failure !== undefined && ops.length === 0 && failure.at < q.dataUpdatedAt;

  const { refetch } = q;
  const reload = useCallback(() => { void refetch(); }, [refetch]);
  const pins = useMemo(() => (loaded ? apply(ops, server ?? []) : undefined), [loaded, apply, ops, server]);
  return { pins, loadFailed: q.isError && !loaded, reload, save, failure: stale ? undefined : failure, retry };
}

/** The pinned bots to show, in pin order. */
export function usePinnedRows(rows: readonly BotRow[], pins: readonly string[] | undefined): BotRow[] {
  return useMemo(() => (pins ? pinnedFaces(rows, pins) : []), [rows, pins]);
}

const activityOf = makeActivitySelector();

/** Now, to the second, re-rendering each second while `active` (the shared clock). */
export function useSecondNow(active: boolean): number {
  const subscribe = useCallback((changed: () => void) => (active ? sharedClock().subscribe(changed) : () => undefined), [active]);
  const sec = useSyncExternalStore(subscribe, () => Math.floor(sharedClock().now() / 1000), () => 0);
  return Math.max(sharedClock().now(), sec * 1000);
}

const WORKING: ReadonlySet<ActivityKind> = new Set(["thinking", "step", "coding", "starting", "still_working"]);

export interface BotActivity {
  /** The activity line as shown (timed rungs carry their m:ss). */
  text: string;
  kind: ActivityKind;
  needsYou: boolean;
  /** The bot's chat or work is running now. */
  working: boolean;
  /** The bot's last reply in its chat, once loaded ("" before). */
  last: string;
  /** When that reply was made (Core's clock), if known. */
  lastAt: number | undefined;
}

const lastReply = (s: SessionView | undefined): Message | undefined => {
  if (!s) return undefined;
  for (let i = s.messages.length - 1; i >= 0; i--) {
    const m = s.messages[i];
    if (m && m.role !== "user" && !m.aside) return m;
  }
  return undefined;
};

/** The bot's activity line (the one selector, ARCHITECTURE 5.1), live on the shared clock. */
export function useBotActivity(botId: string, sessionId: string | undefined): BotActivity {
  const probe = useAppData((d) => activityOf(d, botId, sharedClock().now()));
  // Only a line that can change by itself (Done fading, "Still working", a timer) needs the clock.
  const now = useSecondNow(probe.kind !== "idle");
  const a = useAppData((d) => activityOf(d, botId, now));
  const reply = useAppData((d) => (sessionId ? lastReply(d.sessions[sessionId]) : undefined));
  return {
    text: formatActivity(a, now),
    kind: a.kind,
    needsYou: a.kind === "needs_ok",
    working: WORKING.has(a.kind),
    last: reply?.text ?? "",
    lastAt: reply?.ts,
  };
}

/** The ids of the bots waiting on the user, in a stable array (sorts Team). */
export function useNeedsYouBots(rows: readonly BotRow[] | undefined): ReadonlySet<string> {
  const ids = useAppData(useShallow((d) => (rows ?? []).filter((r) => activityOf(d, r.id, sharedClock().now()).kind === "needs_ok").map((r) => r.id)));
  return useMemo(() => new Set(ids), [ids]);
}

/** The first page of a chat, the same windowed one S04's chat opens with (never the whole log). */
export const firstHistoryPage = (sid: string) => ({ session_id: sid, compact: true, limit: 60, max_field_chars: 16000 });

async function loadFirstPage(link: CoreLink, app: StoreApi<AppStore>, sid: string) {
  const params = firstHistoryPage(sid);
  const r = await link.call("session.history", params);
  app.getState().applyResult("session.history", params, r);
  return r;
}

/**
 * While Team is shown: every bot's chat is watched (so its line is live) and its first page is
 * loaded once (its last reply and time). Until Core's bots.list carries each chat's last line
 * (a Core gap), this is how the rows know them.
 */
export function useWatchBots(rows: readonly BotRow[] | undefined): void {
  const { link, app } = useServices();
  const client = useQueryClient();
  const ready = useReadiness() === "ready";
  const key = (rows ?? []).flatMap((r) => (r.sessionId ? [r.sessionId] : [])).join(" ");
  useEffect(() => {
    if (!link || key === "") return undefined;
    return link.watchSessions(key.split(" "));
  }, [link, key]);
  useEffect(() => {
    if (!link || !ready || key === "") return;
    for (const sid of key.split(" ")) {
      client.query({ queryKey: qk.history(sid), queryFn: () => loadFirstPage(link, app, sid) }).catch(() => undefined);
    }
  }, [link, app, client, ready, key]);
}

const ENDED = (s: SessionView | undefined): SeenSession | undefined =>
  s && !s.working && (s.finishedAt !== undefined || s.stoppedAt !== undefined || s.error !== undefined) ? s : undefined;

/**
 * The live subagents as a tree over `rows`; empty until Core has said. Core announces no
 * subagent starting or ending (session.opened skips child sessions), so `agents.running` is
 * re-read every `agentsPoll` while Team is shown (the one documented exception to F08's
 * no-polling rule; react-query stops it when Team unmounts). A subagent whose chat belongs to no
 * bot this app knows makes it read the bots again, once per such chat.
 */
export function useSubagentTree(rows: readonly BotRow[]): SubagentTree {
  const client = useQueryClient();
  const q = useCoreQuery(qk.agents(), (link) => link.call("agents.running", {}), { refetchInterval: wait("agentsPoll") });
  const agents = q.data?.agents;
  const ids = useMemo(() => (agents ?? []).map((a) => a.id), [agents]);
  const sessionBots = useAppData((d) => d.sessionBots);
  // Only which subagents the store saw end matters here, not every streamed token.
  const ended = useAppData(useShallow((d) => ids.filter((id) => ENDED(d.sessions[id]) !== undefined)));
  const tree = useMemo(() => {
    const seen: Record<string, SeenSession> = {};
    for (const id of ended) seen[id] = { working: false, finishedAt: 0 };
    return subagentTree(agents ?? [], rows, seen, sessionBots);
  }, [agents, rows, ended, sessionBots]);
  const tried = useRef(new Set<string>());
  const unknown = tree.unknownParents.join(" ");
  useEffect(() => {
    if (unknown === "") return;
    const fresh = unknown.split(" ").filter((p) => !tried.current.has(p));
    if (fresh.length === 0) return;
    for (const p of fresh) tried.current.add(p);
    void client.invalidateQueries({ queryKey: qk.bots(), exact: true });
  }, [client, unknown]);
  return tree;
}

export interface PrefetchHandlers {
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

/**
 * Warms a bot's panel and its chat's first page after a deliberate hover or focus
 * (prefetchHover), or at once on a press; only while connected.
 */
export function usePrefetchBot(row: BotRow): PrefetchHandlers {
  const { link, app } = useServices();
  const client = useQueryClient();
  const ready = useReadiness() === "ready";
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const warm = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!link || !ready) return;
    client.query({ queryKey: qk.botPanel(row.id), queryFn: () => link.call("bots.panel", { id: row.id }) }).catch(() => undefined);
    const sid = row.sessionId;
    if (sid) client.query({ queryKey: qk.history(sid), queryFn: () => loadFirstPage(link, app, sid) }).catch(() => undefined);
  }, [client, link, app, ready, row.id, row.sessionId]);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  const later = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(warm, wait("prefetchHover"));
  }, [warm]);
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  return useMemo(() => ({ onPointerEnter: later, onPointerLeave: cancel, onPointerDown: warm, onFocus: later, onBlur: cancel }), [later, cancel, warm]);
}

/**
 * Opens the executive's chat to propose a new bot (`intent=hire`; the bots.propose card is
 * S06's). One open at a time; the bots are read again after, as Core may have just made the chat
 * and sends no bots.changed for it.
 */
export function useHireBot(execName: string): { hire: () => void; busy: boolean } {
  const { link } = useServices();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { show } = useToasts();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const hire = useCallback(() => {
    if (inFlight.current) return;
    if (!link) {
      show(pages.team.hireFailed(execName));
      return;
    }
    inFlight.current = true;
    setBusy(true);
    const done = () => {
      inFlight.current = false;
      setBusy(false);
    };
    link.call("bots.standing", { id: EXEC_BOT }).then(
      (r) => {
        done();
        void client.invalidateQueries({ queryKey: qk.bots(), exact: true });
        void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: EXEC_BOT, sessionId: r.session_id }, search: { intent: "hire" } });
      },
      () => {
        done();
        show(pages.team.hireFailed(execName));
      },
    );
  }, [link, client, navigate, show, execName]);
  return { hire, busy };
}

/** A refused change nudges its control once (MOTION §3.11: 2 px, 120 ms; nothing under reduced motion). */
export function useNudge(el: { readonly current: HTMLElement | null }, at: number | undefined, still: boolean): void {
  useEffect(() => {
    if (at === undefined || still || !el.current) return;
    void animate(el.current, { x: [0, tokens.motion.nudge, -tokens.motion.nudge, 0] }, motion.tap);
  }, [el, at, still]);
}
