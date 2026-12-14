/**
 * Settings › About (P07): usage (no event, so read every 30 s while its section is open), how much
 * runs at once, Core's updates and hooks (PLAN P07 build notes).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { about as copy } from "../copy/strings";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useChange } from "./safety";
import { useServices } from "./services";

export const USAGE_POLL_MS = 30_000;
export const DAY_HOURS = 24;
export const WEEK_HOURS = 168;

/** One usage read; `poll` reads it again every 30 s (only while its section is open). */
export function useUsage(by: "agent" | "task", hours: number, when = true, poll = false) {
  return useCoreQuery(qk.usage(by, hours), (l) => l.call("usage.summary", { by, hours }), poll ? { when, refetchInterval: USAGE_POLL_MS } : { when });
}

/** "20,200": a whole number for people. */
export const count = (n: number): string => Math.round(n).toLocaleString("en-US");

export function useCapacity() {
  return useCoreQuery(qk.capacity(), (l) => l.call("capacity.get", {}));
}
export function useCapacityChange() {
  return useChange("capacity.set", [qk.capacity()]);
}

/** Core's keys for AI services, read Core's way: "api:openai" is OpenAI's API. Never an id. */
export const API_NAMES: Readonly<Record<string, string>> = { openai: "OpenAI", anthropic: "Anthropic", gemini: "Gemini", mistral: "Mistral", xai: "xAI", deepseek: "DeepSeek", ollama: "Ollama" };
export const serviceLabel = (id: string): string => {
  const known = copy.capacity.services[id];
  if (known) return known;
  const api = /^api:(.+)$/.exec(id)?.[1];
  const name = api ? API_NAMES[api] : undefined;
  return name ? copy.capacity.api(name) : copy.capacity.another;
};

// ------------------------------------------------------------------ updates

export type UpdatePhase =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ready"; version: string }
  | { kind: "upToDate" }
  | { kind: "cant" }
  | { kind: "error" }
  | { kind: "applying" }
  | { kind: "applied" }
  | { kind: "notApplied" }
  | { kind: "restarting" }
  | { kind: "updated"; version: string };

/** What About shows: the phase, or how a held update is going. */
export type UpdateView = UpdatePhase | { kind: "held" };

/** Core's reasons that mean it can't update itself at all, rather than "not now". */
const CANT_HERE = /not a git checkout|installer|script not found/i;
/** A release tag ("v0.12.99"); a git commit is no version to name. */
const RELEASE = /^v?(\d+\.\d+[\w.+-]*)$/;

/**
 * Check now and Update now, kept by About so a fold switch doesn't lose them. Core's `behind` is
 * the answer (on a release `current` and `latest` differ in form). Applying can take minutes and,
 * on a git checkout, Core restarts before it answers: a dropped link while applying means
 * "restarting", and once Core is back the app checks again. A held update shows its ask; once
 * OK'd it is applying; a No, a refusal or an ask that ran out puts Update now back.
 */
export function useUpdates() {
  const { link } = useServices();
  const [phase, setPhase] = useState<UpdatePhase>({ kind: "idle" });
  const [held, setHeld] = useState(false);
  const apply = useChange("update.apply", [qk.update()]);
  const { run: runApply, outcome } = apply;

  let view: UpdateView = phase;
  if (held && phase.kind !== "restarting" && phase.kind !== "updated" && phase.kind !== "checking") {
    if (outcome.kind === "waiting") view = { kind: "held" };
    else if (outcome.kind === "saved") view = { kind: "applying" };
  }
  const applying = useRef(false);
  const afterRestart = useRef(false);
  useEffect(() => {
    applying.current = view.kind === "applying";
  }, [view.kind]);

  const check = useCallback(async () => {
    if (!link) return;
    const restarted = afterRestart.current;
    afterRestart.current = false;
    setHeld(false);
    setPhase({ kind: "checking" });
    try {
      const r = await link.call("update.check", {});
      if (!r.ok) {
        setPhase(CANT_HERE.test(r.reason) ? { kind: "cant" } : { kind: "error" });
        return;
      }
      const behind = r.behind === true || (typeof r.behind === "number" && r.behind > 0);
      if (behind) setPhase({ kind: "ready", version: RELEASE.exec(r.latest)?.[1] ?? "" });
      else setPhase(restarted && r.version ? { kind: "updated", version: r.version } : { kind: "upToDate" });
    } catch {
      setPhase({ kind: "error" });
    }
  }, [link]);

  const update = useCallback(async () => {
    const was = phase;
    setHeld(false);
    setPhase({ kind: "applying" });
    const r = await runApply({});
    if (r?.needs_approval === true || r?.state === "awaiting_authorization") {
      setHeld(true);
      setPhase((p) => (p.kind === "applying" ? was : p));
      return;
    }
    if (r?.updated) setPhase((p) => (p.kind === "applying" ? { kind: "applied" } : p));
    else if (r) setPhase((p) => (p.kind === "applying" ? { kind: "notApplied" } : p));
    // Refused or failed: Update now comes back and the outcome says why (unless Core is restarting).
    else setPhase((p) => (p.kind === "applying" ? was : p));
  }, [runApply, phase]);

  // A link that drops while applying is Core restarting; when it is back, check again.
  useEffect(() => {
    if (!link) return undefined;
    return link.onState((s) => {
      if (s !== "connected" && applying.current) {
        applying.current = false;
        afterRestart.current = true;
        setPhase({ kind: "restarting" });
      } else if (s === "connected" && afterRestart.current) {
        void check();
      }
    });
  }, [link, check]);

  return { view, check, update, outcome, again: apply.again, held };
}

export type Updates = ReturnType<typeof useUpdates>;

/** Core's own update switches (plain settings, never held). */
export function useAutoUpdateChange() {
  // Scoped: the Safety switches and the Vault's keys are settings.set too, and wait apart.
  return useChange("settings.set", [qk.coreSettings()], undefined, { scope: "updates" });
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

/**
 * A tool name the matcher matches, to test with: "^(Bash|Edit)$" → "Bash". Core tests every hook
 * for the moment whose matcher matches the name it is given, so a regex is no name.
 */
export function sampleFor(matcher: string): string {
  const first = matcher.replace(/^\^/, "").replace(/\$$/, "").replace(/[()]/g, "").split("|")[0] ?? "";
  return first.replace(/\.\*|\\.|[.*+?[\]{}]/g, "").trim();
}

export const eventLabel = (event: string): string => copy.hooks.events[event] ?? event;

// ------------------------------------------------------------------ a bot's daily limit

export function useDailyLimit(botId: string) {
  const cap = useCapacity();
  const change = useCapacityChange();
  const budget = cap.data?.agent_budgets[botId];
  return { budget: cap.data ? (budget ?? 0) : undefined, change, botId };
}
