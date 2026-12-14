/**
 * Settings › About (P07): usage (no event, so read every 30 s while shown), how much runs at once,
 * Core's updates and hooks (PLAN P07 build notes).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { about as copy } from "../copy/strings";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { refusal } from "./howitworks";
import { useChange } from "./safety";
import { useServices } from "./services";

export const USAGE_POLL_MS = 30_000;
export const DAY_HOURS = 24;
export const WEEK_HOURS = 168;

export function useUsage(by: "agent" | "task", hours: number, when = true) {
  return useCoreQuery(qk.usage(by, hours), (l) => l.call("usage.summary", { by, hours }), { when, refetchInterval: USAGE_POLL_MS });
}

/** "20,200": a whole number for people. */
export const count = (n: number): string => Math.round(n).toLocaleString("en-US");

export function useCapacity() {
  return useCoreQuery(qk.capacity(), (l) => l.call("capacity.get", {}));
}
export function useCapacityChange() {
  return useChange("capacity.set", [qk.capacity()]);
}

export const serviceLabel = (id: string): string => copy.capacity.services[id] ?? id;

// ------------------------------------------------------------------ updates

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ready" }
  | { kind: "upToDate" }
  | { kind: "cant"; words: string }
  | { kind: "applying" }
  | { kind: "applied" }
  | { kind: "restarting" }
  | { kind: "error"; words: string };

/** Core's reasons that mean it can't update itself at all, rather than "not now". */
const CANT_HERE = /not a git checkout|installer|script not found/i;

/**
 * Check now and Update now. Applying can take minutes and, on a git checkout, Core restarts before
 * it answers: a dropped link while applying means "restarting", and once Core is back the app
 * checks again.
 */
export function useUpdates() {
  const { link } = useServices();
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  const applying = useRef(false);
  const restarting = useRef(false);

  const check = useCallback(async () => {
    if (!link) return;
    setState({ kind: "checking" });
    try {
      const r = await link.call("update.check", {});
      if (!r.ok) setState({ kind: "cant", words: CANT_HERE.test(r.reason) ? copy.updates.cantHere : copy.updates.cantCheck });
      else setState(r.behind === true || (typeof r.behind === "number" && r.behind > 0) || (r.latest && r.current && r.latest !== r.current) ? { kind: "ready" } : { kind: "upToDate" });
    } catch (e) {
      setState({ kind: "error", words: refusal(e) });
    }
  }, [link]);

  const apply = useChange("update.apply", [qk.update()]);
  const { run: runApply } = apply;
  const update = useCallback(async () => {
    applying.current = true;
    setState({ kind: "applying" });
    const r = await runApply({});
    applying.current = false;
    if (restarting.current) return;
    if (r?.needs_approval) return;
    if (r?.updated) setState({ kind: "applied" });
    else if (r) setState({ kind: "error", words: copy.updates.notApplied });
  }, [runApply]);

  // A link that drops while applying is Core restarting; when it is back, check again.
  useEffect(() => {
    if (!link) return undefined;
    return link.onState((s) => {
      if (s !== "connected" && applying.current) {
        restarting.current = true;
        setState({ kind: "restarting" });
      } else if (s === "connected" && restarting.current) {
        restarting.current = false;
        applying.current = false;
        void check();
      }
    });
  }, [link, check]);

  return { state, check, update, outcome: apply.outcome, again: apply.again };
}

/** Core's own update switches (plain settings, never held). */
export function useAutoUpdateChange() {
  return useChange("settings.set", [qk.coreSettings()]);
}

// ------------------------------------------------------------------ hooks

export function useHooks(when: boolean) {
  return useCoreQuery(qk.hooks(), (l) => l.call("hooks.list", {}), { when });
}
export function useHookAdd() {
  return useChange("hooks.add", [qk.hooks()]);
}
export function useHookRemove() {
  return useChange("hooks.remove", [qk.hooks()]);
}
export function useHookTest() {
  return useChange("hooks.test", [qk.hooks()]);
}

export const eventLabel = (event: string): string => copy.hooks.events[event] ?? event;

// ------------------------------------------------------------------ a bot's daily limit

export function useDailyLimit(botId: string) {
  const cap = useCapacity();
  const change = useCapacityChange();
  const budget = cap.data?.agent_budgets[botId];
  return { budget: cap.data ? (budget ?? 0) : undefined, change, botId };
}
