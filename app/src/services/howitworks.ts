/**
 * A bot's How it works tab (P02): its look, Brain, what it may do alone, routines, Chief of staff
 * and the rare options under More. Each change goes to Core and shows Core's answer: a change
 * Core holds for your OK says so and is never shown as done; a reversible one gives Undo.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { howItWorks as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { BotIdentity, BrainProfile, ProactiveSettings, Stage } from "../protocol/contractA/methods/howitworks";
import type { ScheduleRow } from "../protocol/contractA/methods/home";
import type { CallOpts } from "../protocol/link/CoreLink";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { coreWords } from "./onboarding";
import { useServices, useToasts } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

/** Whether Core held the change for an OK (the host-security hold or a bound ask). */
export function isHeld(r: unknown): boolean {
  const o = (r ?? {}) as Obj;
  return o.needs_approval === true || o.state === "needs_approval";
}

/** Core's words for a refusal; the phone's fingerprint refusal in plain words. */
export function refusal(e: unknown): string {
  if (e instanceof CoreError && e.code === "not_confirmed") return copy.notConfirmed;
  return coreWords(e);
}

/** One call with its outcome kept for the part that made it: busy, held, Core's error. */
export interface Caller {
  run: <M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts) => Promise<ResultOf<M> | undefined>;
  busy: boolean;
  held: boolean;
  error: string | undefined;
  /** The refusal's code (`unsupported` offers Use anyway). */
  code: string | undefined;
  clear: () => void;
}

export function useCaller(): Caller {
  const { link } = useServices();
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState(false);
  const [error, setError] = useState<{ why: string; code: string } | undefined>(undefined);
  const clear = useCallback(() => {
    setHeld(false);
    setError(undefined);
  }, []);
  const run = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      setBusy(true);
      setError(undefined);
      setHeld(false);
      try {
        const r = await link.call(method, params, opts);
        if (isHeld(r)) setHeld(true);
        return r;
      } catch (e) {
        setError({ why: refusal(e), code: e instanceof CoreError ? e.code : "" });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [link],
  );
  return { run, busy, held, error: error?.why, code: error?.code, clear };
}

// ------------------------------------------------------------------ the bot's own row

export interface BotFacts {
  id: string;
  name: string;
  exec: boolean;
  identity: BotIdentity;
  stage: Stage;
  voiceId: string;
}

const STAGE_OF: Readonly<Record<string, Stage>> = { observe: "observe", supervised: "supervised", trusted: "inherit", inherit: "inherit" };

/** The bot as `bots.list` has it (the same query Team reads). */
export function useBotFacts(botId: string): BotFacts | undefined {
  const q = useCoreQuery(qk.bots(), (link) => link.call("bots.list", {}));
  return useMemo(() => {
    const raw: Obj | undefined = q.data?.bots.find((b) => b.id === botId);
    if (!raw) return undefined;
    const id = (raw.identity ?? {}) as Obj;
    const face = (raw.face ?? {}) as Obj;
    const name = str(id.name) || str(raw.name) || botId;
    return {
      id: botId,
      name,
      exec: raw.kind === "executive",
      identity: { name, body: str(id.body) || str(face.body) || "blob", colour: str(id.colour) || str(face.colour), personality: str(id.personality) },
      stage: STAGE_OF[str(raw.stage)] ?? "inherit",
      voiceId: str(raw.voice_id),
    };
  }, [q.data, botId]);
}

export function useRefetchBots(): () => void {
  const client = useQueryClient();
  return useCallback(() => { void client.invalidateQueries({ queryKey: qk.bots() }); }, [client]);
}

// ------------------------------------------------------------------ Brain

export interface Brains {
  profiles: BrainProfile[];
  providers: string[];
  efforts: Record<string, string[]>;
}

export function useBrains(): Brains | undefined {
  const q = useCoreQuery(qk.profileList(), (link) => link.call("profile.list", {}));
  return q.data;
}

/** What a bot's chat thinks with: its own Brain, or the default Core resolves to. */
export function useBrainLine(botId: string): { own: BrainProfile | undefined; provider: string; model: string } {
  const brains = useBrains();
  const panel = useCoreQuery(qk.botPanel(botId), (link) => link.call("bots.panel", { id: botId })).data;
  const own = brains?.profiles.find((p) => p.role_key === `agent:${botId}`);
  if (own) return { own, provider: own.provider, model: own.model };
  return { own: undefined, provider: panel?.voice_brain.provider ?? "", model: panel?.voice_brain.model ?? "" };
}

export interface TestResult {
  ok: boolean;
  detail: string;
}

/** `profile.test`: Core answers `testing`, then `profile.test.result` with its words. */
export function useBrainTest(): { test: (provider: string, model: string) => void; testing: boolean; result: TestResult | undefined } {
  const { link } = useServices();
  const [want, setWant] = useState<{ provider: string; model: string } | undefined>(undefined);
  const [result, setResult] = useState<TestResult | undefined>(undefined);
  useEffect(() => {
    if (!link || !want) return;
    return link.onEvent((e) => {
      if (e.event !== "profile.test.result") return;
      const d = (e.data ?? {}) as Obj;
      if (d.provider !== want.provider) return;
      setResult({ ok: d.ok === true, detail: str(d.detail) || (d.ok === true ? copy.brain.replied : copy.brain.noReply) });
      setWant(undefined);
    });
  }, [link, want]);
  const test = useCallback(
    (provider: string, model: string) => {
      if (!link) return;
      setResult(undefined);
      setWant({ provider, model });
      link.call("profile.test", model ? { provider, model } : { provider }).catch((e: unknown) => {
        setWant(undefined);
        setResult({ ok: false, detail: refusal(e) });
      });
    },
    [link],
  );
  return { test, testing: want !== undefined, result };
}

// ------------------------------------------------------------------ Routines

/** The built-in rows Chief of staff owns; a bot's routines list leaves them out. */
const BUILT_IN: ReadonlySet<string> = new Set(["briefing", "recap", "prep", "checkin", "native_checkin"]);

export function useRoutines(botId: string, exec: boolean): ScheduleRow[] | undefined {
  const q = useCoreQuery(qk.schedules(), (link) => link.call("schedule.list", {}));
  return useMemo(
    () => q.data?.schedules.filter((r) => !BUILT_IN.has(r.kind ?? "job") && ((r.bot_id ?? "") === botId || (exec && !r.bot_id))),
    [q.data, botId, exec],
  );
}

/** Core sends no `schedule.*` event: the app reads the list again after its own calls. */
export function useRefetchRoutines(): () => void {
  const client = useQueryClient();
  return useCallback(() => { void client.invalidateQueries({ queryKey: qk.schedules() }); }, [client]);
}

export const isLinkRoutine = (r: ScheduleRow) => str((r as Obj).cron).trim().toLowerCase() === "webhook";

/** When a routine runs, as the app's form holds it. */
export type When =
  | { kind: "daily"; at: string }
  | { kind: "weekdays"; at: string }
  | { kind: "every"; minutes: number }
  | { kind: "once"; date: string; at: string }
  | { kind: "exact"; words: string };

/** The words Core's scheduler reads (core/src/Scheduler.cpp CronSpec): cron, `every Nm`, `once …`. */
export function whenToCron(w: When): string {
  const hm = (at: string) => {
    const [h = "0", m = "0"] = at.split(":");
    return { h: String(Number(h)), m: String(Number(m)) };
  };
  switch (w.kind) {
    case "daily": {
      const { h, m } = hm(w.at);
      return `${m} ${h} * * *`;
    }
    case "weekdays": {
      const { h, m } = hm(w.at);
      return `${m} ${h} * * 1-5`;
    }
    case "every":
      return `every ${String(w.minutes)}m`;
    case "once":
      return `once ${w.date} ${w.at}`;
    case "exact":
      return w.words.trim();
  }
}

/** This device's time zone, and every zone the platform knows. */
export function timeZones(): { here: string; all: string[] } {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [here];
  return { here, all: all.includes(here) ? all : [here, ...all] };
}

// ------------------------------------------------------------------ Chief of staff

export function useChief(on: boolean): ProactiveSettings | undefined {
  return useCoreQuery(qk.chief(), (link) => link.call("proactive.get", {}), { when: on }).data;
}

export function useLoops(on: boolean) {
  return useCoreQuery(qk.loops(), (link) => link.call("proactive.loops.list", {}), { when: on }).data?.loops;
}

export function useOrders(on: boolean) {
  return useCoreQuery(qk.orders(), (link) => link.call("proactive.orders.list", {}), { when: on }).data?.orders;
}

export function useRules(on: boolean) {
  return useCoreQuery(qk.rules(), (link) => link.call("proactive.rules.list", {}), { when: on }).data?.rules;
}

/** Phones don't get `proactive.changed`: the app reads its own changes again. */
export function useRefetchChief(): (what: "settings" | "loops" | "orders" | "rules") => void {
  const client = useQueryClient();
  return useCallback(
    (what) => {
      const key = { settings: qk.chief(), loops: qk.loops(), orders: qk.orders(), rules: qk.rules() }[what];
      void client.invalidateQueries({ queryKey: key });
    },
    [client],
  );
}

/** The keys of `next` whose value differs from `before`, with `before`'s values for Undo. */
export function changed<T extends Obj>(before: T, next: T): { patch: Partial<T>; undo: Partial<T> } {
  const patch: Partial<T> = {};
  const undo: Partial<T> = {};
  for (const k of Object.keys(next) as (keyof T)[]) {
    if (next[k] !== before[k]) {
      patch[k] = next[k];
      undo[k] = before[k];
    }
  }
  return { patch, undo };
}

// ------------------------------------------------------------------ More

export function useArchitecture(botId: string, on: boolean) {
  return useCoreQuery(qk.architecture(botId), (link) => link.call("bots.architecture.get", { id: botId }), { when: on }).data?.architecture;
}

/** The call an Undo makes. */
export interface UndoCall<M extends MethodName> {
  method: M;
  params: ParamsOf<M>;
  opts?: CallOpts;
}

/** A toast with Undo that makes `undo`'s call to Core; a failed Undo says so. */
export function useUndoToast(): <M extends MethodName>(text: string, undo: UndoCall<M>, after?: () => void) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback(
    <M extends MethodName>(text: string, undo: UndoCall<M>, after?: () => void) => {
      show(text, {
        label: copy.undo,
        run: () => {
          if (!link) return;
          link.call(undo.method, undo.params, undo.opts).then(
            () => after?.(),
            (e: unknown) => { show(copy.undoFailed(refusal(e))); },
          );
        },
      });
    },
    [link, show],
  );
}

// ------------------------------------------------------------------ link routines and voices

/** Whether this window is the host (only the host may read a link routine's secret). */
export function useIsHost(): boolean {
  return useServices().link?.role === "admin";
}

/** Copies a link routine's secret: from Core straight to the clipboard, never rendered or kept. */
export function useCopySecret(): (id: string) => Promise<void> {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback(
    async (id: string) => {
      if (!link) return;
      try {
        const r = await link.call("schedule.webhook_token", { id });
        await navigator.clipboard.writeText(r.token);
        show(copy.routines.copied);
      } catch (e) {
        show(refusal(e));
      }
    },
    [link, show],
  );
}

/** Sets the bot's voice at once ("" = Cindro's), rolling back with Core's words on a refusal. */
export function useBotVoice(bot: BotFacts): { chosen: string; error: string | undefined; pick: (id: string) => void } {
  const { link } = useServices();
  const refetch = useRefetchBots();
  const [chosen, setChosen] = useState(bot.voiceId);
  const [error, setError] = useState<string | undefined>(undefined);
  const pick = useCallback(
    (id: string) => {
      if (!link) return;
      const was = chosen;
      setChosen(id);
      setError(undefined);
      link.call("bots.voice.set", { id: bot.id, voice_id: id }).then(refetch, (e: unknown) => {
        setChosen(was);
        setError(refusal(e));
      });
    },
    [link, chosen, bot.id, refetch],
  );
  return { chosen, error, pick };
}
