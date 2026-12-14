/**
 * Team's data (S03): the bots, the pins and the live subagents, each a Core query; pin changes
 * apply at once and roll back if Core refuses (DESIGN §8.1 low-risk changes); prefetch warms a
 * bot's panel and chat on a deliberate hover or a press; Hire a bot opens Cindro's chat.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { wait } from "../design/motion";
import { qk } from "../query/keys";
import { botRows, subagentTree, type BotRow, type SubagentTree } from "../screens/bots/model";
import { type Activity, type ActivityKind, EXEC_BOT, formatActivity, makeActivitySelector } from "../store/selectors/activity";
import { useLiveNow } from "./chat";
import { sharedClock } from "../store/clock";
import type { AppState } from "../store/ingest";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";
import { pages } from "../copy/strings";
import { splitPins, withBotPins } from "./widgets";

type Prefs = Record<string, unknown> & { pins?: string[] };

/** The bots, one row each, executive first; undefined until Core has said. */
export function useBotRows(): BotRow[] | undefined {
  const q = useCoreQuery(qk.bots(), (link) => link.call("bots.list", {}));
  return useMemo(() => (q.data ? botRows(q.data.bots) : undefined), [q.data]);
}

/**
 * Every bot by id and name, helpers included (P07: usage and browser profiles name them all);
 * undefined until Core has said.
 */
export function useAllBots(): { id: string; name: string }[] | undefined {
  const q = useCoreQuery(qk.bots(), (link) => link.call("bots.list", {}));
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

/** The pinned bot ids, in order (`ui.prefs.pins`, less L03's `card:` pins, which Home shows). */
export function usePins(): string[] {
  const q = useCoreQuery(qk.prefs(), (link) => link.call("ui.prefs.get", {}));
  return useMemo(() => splitPins(q.data?.pins ?? []).bots, [q.data]);
}

export interface PinSaver {
  save: (pins: string[]) => void;
  /** Shows `pins` without saving (a drag in progress). */
  preview: (pins: string[]) => void;
  /** Saves what is shown (a drag let go). */
  commit: () => void;
  /** Whether the last save was refused (the pins went back). */
  failed: boolean;
  retry: () => void;
}

/** Saves the bot pins (the card pins kept after them): shown at once, put back if Core refuses. */
export function usePinSaver(): PinSaver {
  const { link } = useServices();
  const client = useQueryClient();
  const m = useMutation({
    mutationFn: (pins: string[]) => {
      if (!link) throw new Error("no link");
      return link.call("ui.prefs.set", { pins });
    },
    onMutate: async (pins: string[]) => {
      await client.cancelQueries({ queryKey: qk.prefs() });
      const before = client.getQueryData<Prefs>(qk.prefs());
      client.setQueryData<Prefs>(qk.prefs(), { ...before, pins });
      return { before };
    },
    onError: (_e, _pins, ctx) => {
      client.setQueryData(qk.prefs(), ctx?.before);
    },
    onSuccess: (prefs) => {
      client.setQueryData(qk.prefs(), prefs);
    },
  });
  const { mutate, variables } = m;
  const retry = useCallback(() => {
    if (variables) mutate(variables);
  }, [mutate, variables]);
  const all = useCallback(() => client.getQueryData<Prefs>(qk.prefs())?.pins ?? [], [client]);
  const save = useCallback((bots: string[]) => { mutate(withBotPins(all(), bots)); }, [all, mutate]);
  const preview = useCallback((bots: string[]) => {
    client.setQueryData<Prefs>(qk.prefs(), (before) => ({ ...before, pins: withBotPins(before?.pins ?? [], bots) }));
  }, [client]);
  const commit = useCallback(() => {
    const pins = client.getQueryData<Prefs>(qk.prefs())?.pins;
    if (pins) mutate(pins);
  }, [client, mutate]);
  return { save, preview, commit, failed: m.isError, retry };
}

const activityOf = makeActivitySelector();

/** Rungs whose words change with time: a timer, "Still working", or the Done/Stopped hold running out. */
const TICKS: ReadonlySet<ActivityKind> = new Set(["starting", "step", "coding", "thinking", "still_working", "done", "stopped"]);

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
 * in a stable order, and whether any needs an OK (S07: the Now pill and the rail).
 */
export function useBusyBots(): { ids: string[]; needsYou: boolean } {
  // A string, so the store hook compares by value and a second's tick re-renders only on change.
  const key = useAppData((d) => {
    const now = sharedClock().now();
    const busy = knownBots(d).map((b) => [b, activityOf(d, b, now).kind] as const).filter(([, k]) => k !== "idle");
    return `${busy.some(([, k]) => k === "needs_ok") ? "!" : ""}${busy.map(([b]) => b).join("\n")}`;
  });
  const settling = key !== "" && key !== "!";
  useLiveNow(settling);
  return useMemo(() => {
    const needsYou = key.startsWith("!");
    const list = needsYou ? key.slice(1) : key;
    return { ids: list === "" ? [] : list.split("\n"), needsYou };
  }, [key]);
}

/** The bot's activity line and whether it needs you (the one selector, ARCHITECTURE 5.1). */
export function useBotActivity(botId: string, sessionId: string | undefined): { text: string; needsYou: boolean; last: string } {
  const { activity, line } = useActivityLine(botId);
  const last = useAppData((d) => (sessionId ? (d.sessions[sessionId]?.messages.at(-1)?.text ?? "") : ""));
  return { text: line, needsYou: activity.kind === "needs_ok", last };
}

/** The live subagents as a tree over `rows`; empty until Core has said. */
export function useSubagentTree(rows: readonly BotRow[]): SubagentTree {
  // Core announces no subagent starting or ending (session.opened skips child sessions), so the
  // list is re-read while Team is shown; react-query pauses it while the window is hidden.
  const q = useCoreQuery(qk.agents(), (link) => link.call("agents.running", {}), { refetchInterval: wait("agentsPoll") });
  const sessions = useStore(useServices().app, (s) => s.data.sessions);
  return useMemo(() => subagentTree(q.data?.agents ?? [], rows, sessions), [q.data, rows, sessions]);
}

export interface PrefetchHandlers {
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
}

/** Warms a bot's panel and chat after a deliberate hover (prefetchHover), or at once on a press. */
export function usePrefetchBot(row: BotRow): PrefetchHandlers {
  const { link } = useServices();
  const client = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const warm = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!link) return;
    client.query({ queryKey: qk.botPanel(row.id), queryFn: () => link.call("bots.panel", { id: row.id }) }).catch(() => undefined);
    const sid = row.sessionId;
    if (sid) client.query({ queryKey: qk.history(sid), queryFn: () => link.call("session.history", { session_id: sid }) }).catch(() => undefined);
  }, [client, link, row.id, row.sessionId]);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  return {
    onPointerEnter: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(warm, wait("prefetchHover"));
    },
    onPointerLeave: () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    onPointerDown: warm,
  };
}

/** Opens Cindro's chat to propose a new bot (S04 reads `intent=hire` and starts `bots.propose`). */
export function useHireBot(): () => void {
  const { link } = useServices();
  const navigate = useNavigate();
  const { show } = useToasts();
  const client = useQueryClient();
  return useCallback(() => {
    if (!link) return;
    link.call("bots.standing", { id: EXEC_BOT }).then(
      (r) => {
        // The chat it opens reads the same answer (S04 useChatSession), so it isn't asked twice.
        client.setQueryData(qk.standing(EXEC_BOT), r);
        void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: EXEC_BOT, sessionId: r.session_id }, search: { intent: "hire" } });
      },
      () => { show(pages.team.hireFailed); },
    );
  }, [link, navigate, show, client]);
}
