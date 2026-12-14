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
import { EXEC_BOT, makeActivitySelector } from "../store/selectors/activity";
import { sharedClock } from "../store/clock";
import { fetchHistoryPage } from "./chat";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";
import { pages } from "../copy/strings";

type Prefs = Record<string, unknown> & { pins?: string[] };

/** The bots, one row each, executive first; undefined until Core has said. */
export function useBotRows(): BotRow[] | undefined {
  const q = useCoreQuery(qk.bots(), (link) => link.call("bots.list", {}));
  return useMemo(() => (q.data ? botRows(q.data.bots) : undefined), [q.data]);
}

/** The pinned bot ids, in order (`ui.prefs.pins`). */
export function usePins(): string[] {
  const q = useCoreQuery(qk.prefs(), (link) => link.call("ui.prefs.get", {}));
  return useMemo(() => q.data?.pins ?? [], [q.data]);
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

/** Saves the pins: shown at once, put back if Core refuses. */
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
  const preview = useCallback((pins: string[]) => {
    client.setQueryData<Prefs>(qk.prefs(), (before) => ({ ...before, pins }));
  }, [client]);
  const commit = useCallback(() => {
    const pins = client.getQueryData<Prefs>(qk.prefs())?.pins;
    if (pins) mutate(pins);
  }, [client, mutate]);
  return { save: mutate, preview, commit, failed: m.isError, retry };
}

const activityOf = makeActivitySelector();

/** The bot's activity line and whether it needs you (the one selector, ARCHITECTURE 5.1). */
export function useBotActivity(botId: string, sessionId: string | undefined): { text: string; needsYou: boolean; last: string } {
  const text = useAppData((d) => activityOf(d, botId, sharedClock().now()).text);
  const needsYou = useAppData((d) => activityOf(d, botId, sharedClock().now()).kind === "needs_ok");
  const last = useAppData((d) => (sessionId ? (d.sessions[sessionId]?.messages.at(-1)?.text ?? "") : ""));
  return { text, needsYou, last };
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
  const { link, app } = useServices();
  const client = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const warm = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!link) return;
    client.query({ queryKey: qk.botPanel(row.id), queryFn: () => link.call("bots.panel", { id: row.id }) }).catch(() => undefined);
    const sid = row.sessionId;
    // The chat's own windowed page, through the chat's one fetcher (S04), so it lands in the store.
    if (sid) client.query({ queryKey: qk.history(sid), queryFn: () => fetchHistoryPage(link, app, sid) }).catch(() => undefined);
  }, [client, link, app, row.id, row.sessionId]);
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
