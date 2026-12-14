/**
 * A bot's How it works tab (P02): its look, Brain, what it may do alone, routines, Chief of staff
 * and the rare options under More. Each change goes to Core through a named hook here and shows
 * Core's answer: a change Core holds for your OK says so (with Open and Cancel) and is never shown
 * as done; a reversible one gives Undo that puts back exactly what was there.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createStore, useStore } from "zustand";
import { howItWorks as copy } from "../copy/strings";
import { ms, wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { Architecture, BotIdentity, BrainProfile, OpenLoop, ProactiveSettings, Stage, StandingOrder } from "../protocol/contractA/methods/howitworks";
import type { ScheduleRow } from "../protocol/contractA/methods/home";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import type { CallOpts, CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useChatSession } from "./chat";
import { setDraft } from "./composer";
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

// ------------------------------------------------------------------ one change and its outcome

/** A change Core holds for your OK: what it waits for, in words, and the choice it would make. */
export interface HeldAsk {
  approvalId: string;
  what: string;
  value?: string;
}

/** What a part shows about its last change: busy, Core's refusal, or an ask waiting for your OK. */
export interface Outcome {
  busy: boolean;
  error: string | undefined;
  /** The refusal's code (`unsupported` offers Use anyway; `schedule_error` gets plain words). */
  code: string | undefined;
  held: HeldAsk | undefined;
  /** Withdraws the waiting ask (`approval.cancel`). */
  cancelAsk: () => void;
  clear: () => void;
}

interface Caller extends Outcome {
  run: <M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts, ask?: Omit<HeldAsk, "approvalId">) => Promise<ResultOf<M> | undefined>;
  setError: (why: string, code?: string) => void;
}

/**
 * Kept inside services (ARCHITECTURE 5.1): parts call the named hooks below, never a method.
 * Exported for services/devices.ts (P04), whose Devices and Coding hooks hold changes the same way.
 */
export function useCaller(): Caller {
  const { link } = useServices();
  const [busy, setBusy] = useState(false);
  const [error, setErr] = useState<{ why: string; code: string } | undefined>(undefined);
  const [held, setHeld] = useState<HeldAsk | undefined>(undefined);
  const waitingFor = held?.approvalId ?? "";
  // A denied, expired or answered ask stops waiting (`approval.resolved`).
  useEffect(() => {
    if (!link || !waitingFor) return;
    return link.onEvent((e) => {
      if (e.event !== "approval.resolved") return;
      if ((e.data as Obj | undefined)?.approval_id === waitingFor) setHeld(undefined);
    });
  }, [link, waitingFor]);
  const clear = useCallback(() => {
    setHeld(undefined);
    setErr(undefined);
  }, []);
  const setError = useCallback((why: string, code = "") => { setErr({ why, code }); }, []);
  const run = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts, ask?: Omit<HeldAsk, "approvalId">): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      setBusy(true);
      setErr(undefined);
      setHeld(undefined);
      try {
        const r = await link.call(method, params, opts);
        if (isHeld(r)) setHeld({ approvalId: str((r as Obj).approval_id), what: ask?.what ?? "", ...(ask?.value !== undefined ? { value: ask.value } : {}) });
        return r;
      } catch (e) {
        setErr({ why: refusal(e), code: e instanceof CoreError ? e.code : "" });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [link],
  );
  const cancelAsk = useCallback(() => {
    const id = held?.approvalId;
    setHeld(undefined);
    if (!link || !id) return;
    link.call("approval.cancel", { approval_id: id }).catch((e: unknown) => { setErr({ why: refusal(e), code: "" }); });
  }, [link, held?.approvalId]);
  return { run, busy, error: error?.why, code: error?.code, held, cancelAsk, clear, setError };
}

const outcome = (c: Caller): Outcome => ({ busy: c.busy, error: c.error, code: c.code, held: c.held, cancelAsk: c.cancelAsk, clear: c.clear });

/** A toast with Undo that runs `undo`; a failed Undo says so (P06: Safety's House rules too). */
export function useUndo(): (text: string, undo: (link: CoreLink) => Promise<unknown>, after?: () => void) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback(
    (text: string, undo: (link: CoreLink) => Promise<unknown>, after?: () => void) => {
      show(text, {
        label: copy.undo,
        run: () => {
          if (!link) return;
          undo(link).then(
            () => after?.(),
            (e: unknown) => { show(copy.undoFailed(refusal(e))); },
          );
        },
      });
    },
    [link, show],
  );
}

// ------------------------------------------------------------------ the bot's own row

export interface BotFacts {
  id: string;
  name: string;
  exec: boolean;
  /** What Core has, as it has it: Undo writes back exactly this. */
  identity: BotIdentity;
  /** What the face shows when Core left the shape or colour empty. */
  body: string;
  colour: string;
  stage: Stage;
  voiceId: string;
}

const STAGE_OF: Readonly<Record<string, Stage>> = { observe: "observe", supervised: "supervised", trusted: "inherit", inherit: "inherit" };

/** The bot as `bots.list` has it (the same query Team reads); `gone` once the list has no such bot. */
export function useBotFacts(botId: string): { bot: BotFacts | undefined; gone: boolean } {
  const q = useCoreQuery(qk.bots(), (link) => link.call("bots.list", {}));
  return useMemo(() => {
    if (!q.data) return { bot: undefined, gone: false };
    const raw: Obj | undefined = q.data.bots.find((b) => b.id === botId);
    if (!raw) return { bot: undefined, gone: true };
    const id = (raw.identity ?? {}) as Obj;
    const face = (raw.face ?? {}) as Obj;
    const name = str(id.name) || str(raw.name) || botId;
    return {
      gone: false,
      bot: {
        id: botId,
        name,
        exec: raw.kind === "executive",
        identity: { name: str(id.name, name), body: str(id.body), colour: str(id.colour), personality: str(id.personality) },
        body: str(id.body) || str(face.body) || "blob",
        colour: str(id.colour) || str(face.colour),
        stage: STAGE_OF[str(raw.stage)] ?? "inherit",
        voiceId: str(raw.voice_id),
      },
    };
  }, [q.data, botId]);
}

export function useRefetchBots(): () => void {
  const client = useQueryClient();
  return useCallback(() => { void client.invalidateQueries({ queryKey: qk.bots() }); }, [client]);
}

/** Back to the team (the bot is gone). */
export function useBackToTeam(): () => void {
  const navigate = useNavigate();
  return useCallback(() => { void navigate({ to: "/team" }); }, [navigate]);
}

/** Opens Needs you, where a held change waits for its OK. */
export function useOpenNeedsYou(): () => void {
  const navigate = useNavigate();
  return useCallback(() => { void navigate({ to: "/inbox/$segment", params: { segment: "needs-you" } }); }, [navigate]);
}

// ------------------------------------------------------------------ Look

export interface LookDraft {
  identity: BotIdentity;
  voiceId: string;
}

/** Saves the look and the voice together, only what changed, with one Undo for both. */
export function useSaveLook(bot: BotFacts): Outcome & { save: (next: LookDraft) => Promise<boolean> } {
  const call = useCaller();
  const refetch = useRefetchBots();
  const undo = useUndo();
  const { run, setError } = call;
  const save = useCallback(
    async (next: LookDraft) => {
      const before = bot.identity;
      const identityChanged = (Object.keys(before) as (keyof BotIdentity)[]).some((k) => before[k] !== next.identity[k]);
      const voiceChanged = next.voiceId !== bot.voiceId;
      const reason = copy.look.reason(bot.name);
      if (identityChanged) {
        const r = await run("bots.identity.set", { id: bot.id, identity: next.identity }, { reason }, { what: copy.look.heldWhat(bot.name) });
        if (!r) return false;
        refetch();
        if (isHeld(r)) return false;
      }
      if (voiceChanged) {
        const r = await run("bots.voice.set", { id: bot.id, voice_id: next.voiceId });
        if (!r) {
          if (identityChanged) setError(copy.look.voiceNotSaved);
          return false;
        }
        refetch();
      }
      if (identityChanged || voiceChanged) {
        undo(
          copy.look.saved(next.identity.name),
          async (link) => {
            if (identityChanged) await link.call("bots.identity.set", { id: bot.id, identity: before }, { reason: copy.look.reason(next.identity.name) });
            if (voiceChanged) await link.call("bots.voice.set", { id: bot.id, voice_id: bot.voiceId });
          },
          refetch,
        );
      }
      return true;
    },
    [bot, run, setError, refetch, undo],
  );
  return { ...outcome(call), save };
}

// ------------------------------------------------------------------ Brain

export interface Brains {
  profiles: BrainProfile[];
  providers: string[];
  efforts: Record<string, string[]>;
}

export function useBrains(): Brains | undefined {
  return useCoreQuery(qk.profileList(), (link) => link.call("profile.list", {})).data;
}

export function useRefetchBrains(): () => void {
  const client = useQueryClient();
  return useCallback(() => { void client.invalidateQueries({ queryKey: qk.profileList() }); }, [client]);
}

/** What a bot's chat thinks with: its own Brain, or the default Core resolves to. */
export function useBrainLine(botId: string): { own: BrainProfile | undefined; provider: string; model: string } {
  const brains = useBrains();
  const panel = useCoreQuery(qk.botPanel(botId), (link) => link.call("bots.panel", { id: botId })).data;
  const own = brains?.profiles.find((p) => p.role_key === `agent:${botId}`);
  if (own) return { own, provider: own.provider, model: own.model };
  return { own: undefined, provider: panel?.voice_brain.provider ?? "", model: panel?.voice_brain.model ?? "" };
}

/** The brain `model.list` knows a service by. */
export function brainOf(provider: string): string | undefined {
  if (provider === "codex" || provider === "chatgpt") return "codex";
  if (provider === "claude" || provider === "server_claude") return "claude";
  if (provider.startsWith("api:")) return "api";
  return undefined;
}

/** The service's own models, offered under Model (any words still go). */
export function useModels(provider: string): string[] {
  const brain = brainOf(provider);
  const q = useCoreQuery(qk.modelsFor(brain ?? ""), (link) => link.call("model.list", { brain: brain ?? "" }), { when: brain !== undefined });
  return useMemo(() => {
    const d = (q.data ?? {}) as Obj;
    const list = Array.isArray(d.models) ? d.models : [];
    return list.map((m) => (typeof m === "string" ? m : str((m as Obj | null)?.id))).filter(Boolean);
  }, [q.data]);
}

/** What Core keeps on a profile that the app doesn't own: sent back whole, so a save widens nothing. */
const PROFILE_SERVER_KEYS: ReadonlySet<string> = new Set(["unsupported", "brain", "updated"]);
export type ProfileBody = ParamsOf<"profile.set">["profile"];
export function keptProfile(p: BrainProfile): ProfileBody {
  return Object.fromEntries(Object.entries(p).filter(([k]) => !PROFILE_SERVER_KEYS.has(k))) as ProfileBody;
}

/** The profile's words for the line and the toast: "sonnet · Claude". */
export const serviceWords = (id: string) => copy.brain.services[id] ?? id;

/** Saves one Brain (`profile.set` with the rest of the profile kept) or takes it away, with Undo. */
export function useSaveBrain(roleName: string): Outcome & {
  save: (role: string, edit: { provider: string; model: string; effort: string }, before: BrainProfile | undefined, force: boolean) => Promise<boolean>;
  toDefault: (before: BrainProfile) => Promise<boolean>;
} {
  const call = useCaller();
  const refetch = useRefetchBrains();
  const undo = useUndo();
  const reason = copy.brain.reason(roleName);
  const { run } = call;
  const putBack = useCallback(
    (role: string, before: BrainProfile | undefined) => (link: CoreLink) =>
      before
        ? link.call("profile.set", { profile: keptProfile(before) }, { reason })
        : link.call("profile.remove", { role_key: role }, { reason }),
    [reason],
  );
  const save = useCallback(
    async (role: string, edit: { provider: string; model: string; effort: string }, before: BrainProfile | undefined, force: boolean) => {
      const profile: ProfileBody = { ...(before ? keptProfile(before) : {}), role_key: role, ...edit };
      const r = await run("profile.set", force ? { profile, force: true } : { profile }, { reason }, { what: copy.brain.heldWhat(roleName, serviceWords(edit.provider), edit.model) });
      if (!r) return false;
      refetch();
      if (isHeld(r)) return false;
      undo(copy.brain.nowIs(roleName, serviceWords(edit.provider), edit.model), putBack(role, before), refetch);
      return true;
    },
    [run, reason, roleName, refetch, undo, putBack],
  );
  const toDefault = useCallback(
    async (before: BrainProfile) => {
      const r = await run("profile.remove", { role_key: before.role_key }, { reason }, { what: copy.brain.heldDefault(roleName) });
      if (!r) return false;
      refetch();
      if (isHeld(r)) return false;
      undo(copy.brain.backToDefault(roleName), putBack(before.role_key, before), refetch);
      return true;
    },
    [run, reason, roleName, refetch, undo, putBack],
  );
  return { ...outcome(call), save, toDefault };
}

export interface TestResult {
  ok: boolean;
  detail: string;
}

/**
 * `profile.test`: Core answers `testing`, then `profile.test.result` with its words. Only the
 * answer for this service and model counts, and a lost answer ends as "No reply received."
 */
export function useBrainTest(): { test: (provider: string, model: string) => void; reset: () => void; testing: boolean; result: TestResult | undefined } {
  const { link } = useServices();
  const [want, setWant] = useState<{ provider: string; model: string } | undefined>(undefined);
  const [result, setResult] = useState<TestResult | undefined>(undefined);
  useEffect(() => {
    if (!link || !want) return;
    const late = setTimeout(() => {
      setWant(undefined);
      setResult({ ok: false, detail: copy.brain.noReply });
    }, wait("stillWorking"));
    const off = link.onEvent((e) => {
      if (e.event !== "profile.test.result") return;
      const d = (e.data ?? {}) as Obj;
      if (d.provider !== want.provider) return;
      if (typeof d.model === "string" && d.model !== want.model) return;
      setResult({ ok: d.ok === true, detail: str(d.detail) || (d.ok === true ? copy.brain.replied : copy.brain.noReply) });
      setWant(undefined);
    });
    return () => {
      clearTimeout(late);
      off();
    };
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
  const reset = useCallback(() => {
    setWant(undefined);
    setResult(undefined);
  }, []);
  return { test, reset, testing: want !== undefined, result };
}

// ------------------------------------------------------------------ On its own

/** Sets the stage: a lowered one applies at once with Undo; a raised one may wait for your OK. */
export function useSetStage(bot: BotFacts): Outcome & { choose: (stage: Stage) => Promise<void> } {
  const call = useCaller();
  const refetch = useRefetchBots();
  const undo = useUndo();
  const { run } = call;
  const choose = useCallback(
    async (stage: Stage) => {
      const before = bot.stage;
      const reason = copy.stage.reason(bot.name);
      const r = await run("bots.stage.set", { id: bot.id, stage }, { reason }, { what: copy.stage.heldWhat(bot.name, copy.stage.options[stage]), value: stage });
      if (!r) return;
      refetch();
      if (isHeld(r)) return;
      undo(copy.stage.now(bot.name, copy.stage.options[stage]), (link) => link.call("bots.stage.set", { id: bot.id, stage: before }, { reason }), refetch);
    },
    [bot, run, refetch, undo],
  );
  return { ...outcome(call), choose };
}

// ------------------------------------------------------------------ Routines

/** The built-in rows Chief of staff owns; a bot's routines list leaves them out. */
const BUILT_IN: ReadonlySet<string> = new Set(["briefing", "recap", "prep", "checkin", "native_checkin"]);

/**
 * Routines on their way out: hidden at once, removed from Core when the Undo runs out. Core can't
 * make a routine for another bot (no `bot_id` on `schedule.create`), so an Undo that re-created
 * it would lose its bot, kind and catch-up: the row is simply kept.
 */
const leaving = createStore<{ ids: ReadonlySet<string> }>()(() => ({ ids: new Set<string>() }));
const leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const hide = (id: string, on: boolean) => {
  const ids = new Set(leaving.getState().ids);
  if (on) ids.add(id);
  else ids.delete(id);
  leaving.setState({ ids });
};

export function useRoutines(botId: string, exec: boolean): ScheduleRow[] | undefined {
  const q = useCoreQuery(qk.schedules(), (link) => link.call("schedule.list", {}));
  const gone = useStore(leaving, (st) => st.ids);
  return useMemo(
    () => q.data?.schedules.filter((r) => !BUILT_IN.has(r.kind ?? "job") && !gone.has(r.id) && ((r.bot_id ?? "") === botId || (exec && !r.bot_id))),
    [q.data, botId, exec, gone],
  );
}

/** Core sends no `schedule.*` event: the app reads the list again after its own calls. */
export function useRefetchRoutines(): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: qk.schedules() }), [client]);
}

export const routineField = (r: ScheduleRow, k: string) => str((r as Obj)[k]);
export const isLinkRoutine = (r: ScheduleRow) => routineField(r, "cron").trim().toLowerCase() === "webhook";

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

const pad = (n: string) => n.padStart(2, "0");

/** The form's When for what Core has (the inverse of whenToCron); other words stay as words. */
export function cronToWhen(cron: string): When {
  const c = cron.trim();
  let m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(c);
  if (m) return { kind: "daily", at: `${pad(m[2] ?? "0")}:${pad(m[1] ?? "0")}` };
  m = /^(\d{1,2}) (\d{1,2}) \* \* 1-5$/.exec(c);
  if (m) return { kind: "weekdays", at: `${pad(m[2] ?? "0")}:${pad(m[1] ?? "0")}` };
  m = /^every (\d+)m$/.exec(c);
  if (m) return { kind: "every", minutes: Number(m[1]) };
  m = /^once (\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2})$/.exec(c);
  if (m) return { kind: "once", date: m[1] ?? "", at: `${pad(m[2] ?? "0")}:${m[3] ?? "00"}` };
  return { kind: "exact", words: c };
}

/** This device's time zone first ("Here (…)"), then every other zone the platform knows, once each. */
export function zoneOptions(keep = ""): { value: string; here: boolean }[] {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  const rest = [...(keep && keep !== here && !all.includes(keep) ? [keep] : []), ...all.filter((z) => z !== here)];
  return [{ value: here, here: true }, ...rest.map((value) => ({ value, here: false }))];
}
export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** No secret to copy: nothing goes on the clipboard and nothing is called copied. */
class NoSecret extends Error {}

/** One routine's switch, Run now, Edit, Remove and (host only) its link's secret. */
export function useRoutine(row: ScheduleRow): Outcome & {
  toggle: () => void;
  runNow: () => Promise<void>;
  remove: () => void;
  update: (params: Omit<ParamsOf<"schedule.update">, "id">) => Promise<boolean>;
  copySecret: () => void;
} {
  const { link } = useServices();
  const { show } = useToasts();
  const call = useCaller();
  const refetch = useRefetchRoutines();
  const { run } = call;
  const name = row.name ?? copy.routines.unnamed;
  const toggle = useCallback(() => {
    void run("schedule.set_enabled", { id: row.id, enabled: row.enabled === false }).then(() => refetch());
  }, [run, row.id, row.enabled, refetch]);
  const runNow = useCallback(async () => {
    const r = await run("schedule.run_now", { id: row.id });
    if (!r) return;
    if (r.ok) {
      show(copy.routines.started(name));
      return;
    }
    const stop = await link?.call("emergency.status", {}).catch(() => undefined);
    show(stop && (stop.schedules_paused === true || stop.engaged === true) ? copy.routines.notStartedStop(name) : copy.routines.notStarted(name));
  }, [run, link, row.id, name, show]);
  const remove = useCallback(() => {
    if (!link) return;
    if (isLinkRoutine(row)) {
      // A link routine is removed at once: its link stops working, so it was asked first.
      void run("schedule.remove", { id: row.id }).then(() => refetch());
      return;
    }
    const id = row.id;
    hide(id, true);
    const timer = setTimeout(() => {
      leaveTimers.delete(id);
      link.call("schedule.remove", { id }).then(
        () => refetch().finally(() => { hide(id, false); }),
        (e: unknown) => {
          hide(id, false);
          show(copy.routines.notRemoved(name, refusal(e)));
        },
      );
    }, ms("undoHold"));
    leaveTimers.set(id, timer);
    show(copy.routines.removed(name), {
      label: copy.undo,
      run: () => {
        clearTimeout(timer);
        leaveTimers.delete(id);
        hide(id, false);
      },
    });
  }, [link, run, row, name, refetch, show]);
  const update = useCallback(
    async (params: Omit<ParamsOf<"schedule.update">, "id">) => {
      const r = await run("schedule.update", { id: row.id, ...params }, { reason: copy.routines.reason(name) });
      if (!r) return false;
      void refetch();
      return true;
    },
    [run, row.id, name, refetch],
  );
  const copySecret = useCallback(() => {
    if (!link) return;
    // The clipboard write starts inside the click (WebKit allows it only in the gesture); the
    // secret arrives into it from Core, never on screen and never kept.
    const token = link.call("schedule.webhook_token", { id: row.id }).then((r) => {
      if (!r.token) throw new NoSecret();
      return r.token;
    });
    const blob = token.then((t) => new Blob([t], { type: "text/plain" }));
    blob.catch(() => undefined);
    const clip = navigator.clipboard as Clipboard | undefined;
    const writing =
      typeof ClipboardItem === "function" && clip?.write
        ? clip.write([new ClipboardItem({ "text/plain": blob })])
        : token.then((t) => clip?.writeText(t));
    Promise.all([token, writing]).then(
      () => { show(copy.routines.copied); },
      (e: unknown) => { show(e instanceof NoSecret ? copy.routines.noSecret : copy.routines.notCopied(refusal(e))); },
    );
  }, [link, row.id, show]);
  return { ...outcome(call), toggle, runNow, remove, update, copySecret };
}

/** Adds a routine (Cindro's page: Core can't give one to another bot yet). */
export function useAddRoutine(): Outcome & { add: (params: { name: string; cron: string; tz: string; prompt: string }) => Promise<boolean> } {
  const call = useCaller();
  const refetch = useRefetchRoutines();
  const { run } = call;
  const add = useCallback(
    async (params: { name: string; cron: string; tz: string; prompt: string }) => {
      const r = await run("schedule.create", { ...params, enabled: true }, { reason: copy.routines.reasonAdd(params.name) });
      if (!r) return false;
      void refetch();
      return true;
    },
    [run, refetch],
  );
  return { ...outcome(call), add };
}

/** Puts words in the bot's chat composer ("Tell Forge"). */
export function useTellBot(botId: string): (text: string) => void {
  const sid = useChatSession(botId, undefined).sid;
  return useCallback((text: string) => { setDraft(sid ?? `bot:${botId}`, text); }, [sid, botId]);
}

/** Whether this window is the host (only the host may read a link routine's secret). */
export function useIsHost(): boolean {
  return useServices().link?.role === "admin";
}

// ------------------------------------------------------------------ Chief of staff

export function useChief(on: boolean): ProactiveSettings | undefined {
  return useCoreQuery(qk.chief(), (link) => link.call("proactive.get", {}), { when: on }).data;
}

export function useLoops(on: boolean): OpenLoop[] | undefined {
  return useCoreQuery(qk.loops(), (link) => link.call("proactive.loops.list", {}), { when: on }).data?.loops;
}

export function useOrders(on: boolean): StandingOrder[] | undefined {
  return useCoreQuery(qk.orders(), (link) => link.call("proactive.orders.list", {}), { when: on }).data?.orders;
}

export function useRules(on: boolean) {
  return useCoreQuery(qk.rules(), (link) => link.call("proactive.rules.list", {}), { when: on }).data?.rules;
}

type ChiefWhat = "settings" | "loops" | "orders" | "rules";
/** Phones don't get `proactive.changed`: the app reads its own changes again. */
function useRefetchChief(): (what: ChiefWhat) => void {
  const client = useQueryClient();
  return useCallback(
    (what: ChiefWhat) => {
      const key = { settings: qk.chief(), loops: qk.loops(), orders: qk.orders(), rules: qk.rules() }[what];
      void client.invalidateQueries({ queryKey: key });
    },
    [client],
  );
}

/** "8:00 AM" or "08:00", as this device writes times. */
export function clockWords(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, h, m));
}

/** When the briefing really comes: with the end of quiet hours while it follows them (Core's default). */
export const briefingAt = (s: ProactiveSettings) => (s.briefing_follow_quiet === true ? (s.quiet_end ?? "") : (s.briefing_time ?? ""));

export type TimeKey = "briefing_time" | "briefing_days" | "quiet_start" | "quiet_end" | "tz" | "break_quiet";

/** Chief of staff's settings: times (only what changed), VIPs and alert levels, each with Undo. */
export function useSaveChief(): Outcome & {
  saveTimes: (settings: ProactiveSettings, edits: Partial<Record<TimeKey, string>>) => Promise<boolean>;
  setVips: (list: string[], before: string[], removed?: string) => Promise<boolean>;
  setAlert: (area: string, level: string, before: string) => Promise<boolean>;
} {
  const call = useCaller();
  const refetch = useRefetchChief();
  const undo = useUndo();
  const reason = copy.chief.reason;
  const { run } = call;
  const again = useCallback(() => { refetch("settings"); }, [refetch]);
  const saveTimes = useCallback(
    async (settings: ProactiveSettings, edits: Partial<Record<TimeKey, string>>) => {
      const patch: Obj = {};
      const back: Obj = {};
      for (const [k, v] of Object.entries(edits)) {
        const was = (settings as Obj)[k];
        if (v === (was ?? "")) continue;
        patch[k] = v;
        back[k] = was ?? "";
      }
      // Setting a briefing time stops it following quiet hours; Undo puts the link back too.
      if ("briefing_time" in patch && typeof settings.briefing_follow_quiet === "boolean") back.briefing_follow_quiet = settings.briefing_follow_quiet;
      if (Object.keys(patch).length === 0) return true;
      const r = await run("proactive.set", patch, { reason }, { what: copy.chief.heldTimes });
      if (!r) return false;
      again();
      if (isHeld(r)) return false;
      undo(copy.saved, (link) => link.call("proactive.set", back, { reason }), again);
      return true;
    },
    [run, reason, again, undo],
  );
  const setVips = useCallback(
    async (list: string[], before: string[], removed?: string) => {
      const r = await run("proactive.set", { vips: list }, { reason }, { what: copy.chief.heldVips });
      if (!r) return false;
      again();
      if (isHeld(r)) return false;
      if (removed) undo(copy.chief.removedVip(removed), (link) => link.call("proactive.set", { vips: before }, { reason }), again);
      return true;
    },
    [run, reason, again, undo],
  );
  const setAlert = useCallback(
    async (area: string, level: string, before: string) => {
      const r = await run("proactive.set", { alert_levels: { [area]: level } }, { reason }, { what: copy.chief.heldAlert(copy.chief.areaNames[area] ?? area, copy.chief.levels[level] ?? level) });
      if (!r) return false;
      again();
      if (isHeld(r)) return false;
      undo(copy.chief.alertSaved(copy.chief.areaNames[area] ?? area), (link) => link.call("proactive.set", { alert_levels: { [area]: before } }, { reason }), again);
      return true;
    },
    [run, reason, again, undo],
  );
  return { ...outcome(call), saveTimes, setVips, setAlert };
}

/** A due day's morning (9:00 here), as Core keeps it (ms). */
export const dueAt = (day: string): number | undefined => {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d, 9, 0).getTime();
};

/** Open loops: add (with a due day), mark done or drop, each with Undo. */
export function useLoopActions(): Outcome & { add: (title: string, day: string) => Promise<boolean>; close: (loop: OpenLoop, state: "done" | "dropped") => Promise<void> } {
  const call = useCaller();
  const refetch = useRefetchChief();
  const undo = useUndo();
  const { run } = call;
  const again = useCallback(() => { refetch("loops"); }, [refetch]);
  const add = useCallback(
    async (title: string, day: string) => {
      const due = dueAt(day);
      const r = await run("proactive.loops.add", due ? { title, due_at: due } : { title });
      if (!r) return false;
      again();
      return true;
    },
    [run, again],
  );
  const close = useCallback(
    async (loop: OpenLoop, state: "done" | "dropped") => {
      const r = await run("proactive.loops.close", { id: loop.id, state });
      if (!r) return;
      again();
      const back = loop.due_at ? { title: loop.title, due_at: loop.due_at } : { title: loop.title };
      undo(state === "done" ? copy.chief.markedDone(loop.title) : copy.chief.dropped(loop.title), (link) => link.call("proactive.loops.add", back), again);
    },
    [run, again, undo],
  );
  return { ...outcome(call), add, close };
}

/** What Core keeps on an order that is its own (state, the ask, the runs): never sent back. */
const ORDER_SERVER_KEYS: ReadonlySet<string> = new Set(["id", "state", "approval_id", "created", "last_run", "next_run", "last_note", "runs", "runs_today"]);
export type OrderBody = ParamsOf<"proactive.orders.put">;
export function keptOrder(o: StandingOrder): OrderBody {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !ORDER_SERVER_KEYS.has(k))) as OrderBody;
}

export const ORDER_MIN = 15;
export const ORDER_MAX = 10080;

export interface OrderEdit {
  title: string;
  kind: string;
  instructions: string;
  every_min: number;
  repo?: string;
}

/** One standing order (or a new one): put, allow, pause, resume, run now and remove. */
export function useOrder(order: StandingOrder | undefined): Outcome & {
  put: (edit: OrderEdit) => Promise<boolean>;
  allow: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  runNow: () => Promise<void>;
  remove: () => Promise<void>;
} {
  const call = useCaller();
  const refetch = useRefetchChief();
  const undo = useUndo();
  const { show } = useToasts();
  const { run, setError } = call;
  const reason = copy.chief.reason;
  const again = useCallback(() => { refetch("orders"); }, [refetch]);
  const id = order?.id ?? "";
  const title = order?.title ?? "";
  const put = useCallback(
    async (edit: OrderEdit) => {
      // The whole order with the edit: Core resets what it isn't sent, which could widen it.
      const body: ParamsOf<"proactive.orders.put"> = { ...(order ? keptOrder(order) : {}), ...edit, ...(order ? { id: order.id } : {}) };
      const r = await run("proactive.orders.put", body, { reason });
      if (!r) return false;
      again();
      return true;
    },
    [order, run, reason, again],
  );
  const allow = useCallback(async () => {
    const r = await run("proactive.orders.approve", { id }, { reason }, { what: copy.chief.heldAllow(title) });
    if (r) again();
  }, [run, id, title, reason, again]);
  const pause = useCallback(async () => {
    if (await run("proactive.orders.pause", { id })) again();
  }, [run, id, again]);
  const resume = useCallback(async () => {
    if (await run("proactive.orders.resume", { id }, { reason }, { what: copy.chief.heldAllow(title) })) again();
  }, [run, id, title, reason, again]);
  const runNow = useCallback(async () => {
    const r = await run("proactive.orders.run_now", { id }, { reason });
    if (r) show(r.ok === false ? copy.chief.notStarted(title) : copy.chief.started(title));
  }, [run, id, title, reason, show]);
  const remove = useCallback(async () => {
    if (!order) return;
    const r = await run("proactive.orders.remove", { id }, { reason });
    if (!r) return;
    again();
    if (r.ok === false) {
      setError(copy.chief.orderGone);
      return;
    }
    const back = keptOrder(order);
    undo(copy.chief.removed(title), (link) => link.call("proactive.orders.put", back, { reason }), again);
  }, [order, run, id, title, reason, again, setError, undo]);
  return { ...outcome(call), put, allow, pause, resume, runNow, remove };
}

/** Sorting rules: add one; remove one with Undo. */
export function useRuleActions(): Outcome & { add: (field: string, pattern: string, level: string) => Promise<boolean>; remove: (rule: { id: number; field: string; pattern: string; level: string }) => Promise<void> } {
  const call = useCaller();
  const refetch = useRefetchChief();
  const undo = useUndo();
  const { run, setError } = call;
  const reason = copy.chief.reason;
  const again = useCallback(() => { refetch("rules"); }, [refetch]);
  const add = useCallback(
    async (field: string, pattern: string, level: string) => {
      const r = await run("proactive.rules.set", { field, pattern, level }, { reason });
      if (!r) return false;
      again();
      return true;
    },
    [run, reason, again],
  );
  const remove = useCallback(
    async (rule: { id: number; field: string; pattern: string; level: string }) => {
      const r = await run("proactive.rules.remove", { id: rule.id }, { reason });
      if (!r) return;
      again();
      if (r.ok === false) {
        setError(copy.chief.ruleGone);
        return;
      }
      undo(copy.chief.removedRule, (link) => link.call("proactive.rules.set", { field: rule.field, pattern: rule.pattern, level: rule.level }, { reason }), again);
    },
    [run, reason, again, setError, undo],
  );
  return { ...outcome(call), add, remove };
}

// ------------------------------------------------------------------ More

export function useArchitecture(botId: string, on: boolean) {
  return useCoreQuery(qk.architecture(botId), (link) => link.call("bots.architecture.get", { id: botId }), { when: on }).data?.architecture;
}

/** How the bot answers (with Undo), and Archive: back to the team, where Undo brings it back. */
export function useMoreActions(bot: BotFacts): Outcome & { answer: (a: Architecture, before: Architecture | undefined) => Promise<void>; archive: () => Promise<void> } {
  const call = useCaller();
  const client = useQueryClient();
  const refetch = useRefetchBots();
  const undo = useUndo();
  const navigate = useNavigate();
  const { run } = call;
  const again = useCallback(() => { void client.invalidateQueries({ queryKey: qk.architecture(bot.id) }); }, [client, bot.id]);
  const answer = useCallback(
    async (a: Architecture, before: Architecture | undefined) => {
      if (!(await run("bots.architecture.set", { id: bot.id, architecture: a }))) return;
      again();
      if (before) undo(copy.more.changed(bot.name), (link) => link.call("bots.architecture.set", { id: bot.id, architecture: before }), again);
    },
    [run, bot.id, bot.name, again, undo],
  );
  const archive = useCallback(async () => {
    if (!(await run("bots.archive", { id: bot.id }))) return;
    refetch();
    void navigate({ to: "/team" });
    undo(copy.more.archived(bot.name), (link) => link.call("bots.restore", { id: bot.id }), () => {
      refetch();
      void navigate({ to: "/team/$botId", params: { botId: bot.id } });
    });
  }, [run, bot.id, bot.name, refetch, navigate, undo]);
  return { ...outcome(call), answer, archive };
}
