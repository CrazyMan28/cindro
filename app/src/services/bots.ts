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
import { errors, pages, shell as shellCopy } from "../copy/strings";
import { motion, wait } from "../design/motion";
import { tokens } from "../design/tokens";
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
import type { AppState, Message, SessionView } from "../store/ingest";
import { type Activity, type ActivityKind, EXEC_BOT, formatActivity, makeActivitySelector, splitTimed } from "../store/selectors/activity";
import { detailLevel, type DetailLevel } from "../store/view";
import { fetchHistoryPage, useLiveNow } from "./chat";
import { useCoreQuery } from "./coreQuery";
import { takePrefsAnswer } from "./prefsPatch";
import { useAppData, useReadiness, useServices, useToasts } from "./services";

type Prefs = Record<string, unknown> & { pins?: string[] | undefined; detail?: unknown; screens?: unknown };

export interface BotsQuery {
  /** The bots, one row each, by Core's order rules; undefined until Core has said. */
  rows: BotRow[] | undefined;
  failed: boolean;
  retry: () => void;
  /** When Core last said (this app's clock); 0 before it has. */
  updatedAt: number;
}

/** `bots.list`, fed to the store too (it maps chats to their bots): one query for every reader. */
function useBotsQuery() {
  const { app } = useServices();
  return useCoreQuery(qk.bots(), async (link) => {
    const r = await link.call("bots.list", {});
    app.getState().applyResult("bots.list", {}, r);
    return r;
  });
}

/** `bots.list` as Team's rows (no workers, no archived bots). */
export function useBotRows(): BotsQuery {
  const q = useBotsQuery();
  const rows = useMemo(() => (q.data ? botRows(q.data.bots) : undefined), [q.data]);
  const { refetch } = q;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { rows, failed: q.isError, retry, updatedAt: q.dataUpdatedAt };
}

/**
 * Every bot by id and name, helpers included (P07: usage and browser profiles name them all);
 * undefined until Core has said.
 */
export function useAllBots(): { id: string; name: string }[] | undefined {
  const q = useBotsQuery();
  return useMemo(() => {
    if (!q.data) return undefined;
    const out: { id: string; name: string }[] = [];
    for (const b of q.data.bots as readonly unknown[]) {
      if (!b || typeof b !== "object") continue;
      const o = b as { id?: unknown; name?: unknown; archived?: unknown };
      if (typeof o.id !== "string" || !o.id || o.archived === true) continue;
      out.push({ id: o.id, name: typeof o.name === "string" && o.name ? o.name : o.id });
    }
    return out;
  }, [q.data]);
}

/** Names seen on this connection's cache: a bot that just left keeps its name on screen, never its id. */
const seenNames = new WeakMap<object, Map<string, string>>();

/** A bot's name; "" until Core has said (a header waits for it rather than show the id). */
export function useBotName(botId: string): string {
  const client = useQueryClient();
  const name = useBotRows().rows?.find((r) => r.id === botId)?.name;
  useEffect(() => {
    if (!name) return;
    const seen = seenNames.get(client) ?? new Map<string, string>();
    seen.set(botId, name);
    seenNames.set(client, seen);
  }, [client, botId, name]);
  return name ?? seenNames.get(client)?.get(botId) ?? "";
}

function usePrefsQuery() {
  return useCoreQuery(qk.prefs(), (link) => link.call("ui.prefs.get", {}));
}

/** Team's detail level: `screens.team`, else the global `detail`, else Simple (`ui.prefs`, through F08's one lookup on Core's keys). */
export function useTeamDetail(): DetailLevel {
  const prefs = usePrefsQuery().data as Prefs | undefined;
  return detailLevel(prefs ?? {}, "team");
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
          takePrefsAnswer(client, prefs, ["pins"]);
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

/**
 * Rungs whose words change with time: a timer, "Still working", the Done/Stopped hold running out,
 * or an approval running out (needs_ok holds only while the approval is live, S06).
 */
const TICKS: ReadonlySet<ActivityKind> = new Set(["needs_ok", "starting", "step", "coding", "thinking", "still_working", "done", "stopped"]);

/**
 * The bot's activity as one line (S07): `formatActivity` of the one selector, re-read once a
 * second on the shared clock while it can change by itself, so the header, the Team row, the
 * rail, the status line and the Now pill all read the same words.
 */
export function useActivityLine(botId: string): { activity: Activity; line: string } {
  const first = useAppData((d) => activityOf(d, botId, sharedClock().now()));
  const now = useLiveNow(TICKS.has(first.kind));
  const activity = useAppData((d) => activityOf(d, botId, now || sharedClock().now()));
  // A rung with no words (a job with no title or status yet) has no line, not a bare timer.
  return { activity, line: activity.text ? formatActivity(activity, now || sharedClock().now()) : "" };
}

/** Every bot Core has a chat for, the executive included (asks with no chat are its). */
function knownBots(d: AppState): string[] {
  return [...new Set([EXEC_BOT, ...Object.values(d.sessionBots)])];
}

/**
 * The bots with something on their line now (working, needing an OK, on a call, or holding Done),
 * in a stable order, which of them need an OK, and whether any does (S07: the Now pill and the rail).
 */
export function useBusyBots(): { ids: string[]; needs: string[]; needsYou: boolean } {
  // A string, so the store hook compares by value and a second's tick re-renders only on change.
  const key = useAppData((d) => {
    const now = sharedClock().now();
    // A bot whose line has no words yet (a job with no title or status) is not listed.
    const busy = knownBots(d).map((b) => [b, activityOf(d, b, now)] as const).filter(([, a]) => a.kind !== "idle" && a.text !== "");
    return busy.map(([b, a]) => `${a.kind === "needs_ok" ? "!" : ""}${b}`).join("\n");
  });
  const settling = key !== "";
  useLiveNow(settling);
  return useMemo(() => {
    const all = key === "" ? [] : key.split("\n");
    const needs = all.filter((b) => b.startsWith("!")).map((b) => b.slice(1));
    return { ids: all.map((b) => b.replace(/^!/, "")), needs, needsYou: needs.length > 0 };
  }, [key]);
}

/** Tasks running or queued, everywhere (the Now pill). */
function useTaskCount(): number {
  return useAppData((d) => Object.values(d.jobs).filter((j) => j.state === "running" || j.state === "queued").length);
}

export interface NowPillWords {
  /** Nothing is happening: the pill is away. */
  show: boolean;
  words: string;
  /** The timer, drawn apart so it is never cut. */
  time: string | undefined;
  tone: "live" | "needs" | "done";
}

/**
 * The Now pill's words (S07, DESIGN 3.2 and 10.4): a bot that needs you says who and what; several
 * that need you, how many (S09); more than one task, how many; one busy bot, its line (with its name away from its own page); several
 * bots, how many. Green while a bot holds Done or Stopped; amber when a bot needs you.
 */
export function useNowPill(here: string | undefined): NowPillWords {
  const { ids, needs } = useBusyBots();
  const tasks = useTaskCount();
  const focus = needs[0] ?? (ids.length === 1 ? ids[0] : undefined);
  const { activity, line } = useActivityLine(focus ?? "");
  const name = useAppData((d) => (focus === undefined ? "" : d.botNames[focus] || (focus === EXEC_BOT ? shellCopy.cindro : shellCopy.aBot)));
  let text = "";
  // Several bots waiting on you: how many, never "0 tasks running" (S09 m14).
  if (needs.length > 1) text = shellCopy.waitingOnYou(needs.length);
  else if (needs.length > 0) text = focus === here ? line : shellCopy.nowNeeds(name, line);
  else if (tasks > 1) text = shellCopy.working(tasks);
  else if (focus !== undefined) text = focus === here ? line : shellCopy.nowOne(name, line);
  else if (ids.length > 1) text = shellCopy.botsWorking(ids.length);
  else if (tasks > 0) text = shellCopy.working(tasks);
  const held = activity.kind === "done" || activity.kind === "stopped";
  const tone = needs.length > 0 ? "needs" : focus !== undefined && held && tasks <= 1 ? "done" : "live";
  return { show: text !== "", ...splitTimed(text), tone };
}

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

/** The bot's activity line (the one selector, ARCHITECTURE 5.1), live on the shared clock: the same words as `useActivityLine`. */
export function useBotActivity(botId: string, sessionId: string | undefined): BotActivity {
  const { activity: a, line } = useActivityLine(botId);
  const reply = useAppData((d) => (sessionId ? lastReply(d.sessions[sessionId]) : undefined));
  return {
    text: line,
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
      client.query({ queryKey: qk.history(sid), queryFn: () => fetchHistoryPage(link, app, sid) }).catch(() => undefined);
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
    // The chat's own windowed page, through the chat's one fetcher (S04), so it lands in the store.
    if (sid) client.query({ queryKey: qk.history(sid), queryFn: () => fetchHistoryPage(link, app, sid) }).catch(() => undefined);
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
        // The chat it opens reads the same answer (S04 useChatSession), so it isn't asked twice.
        client.setQueryData(qk.standing(EXEC_BOT), r);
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
