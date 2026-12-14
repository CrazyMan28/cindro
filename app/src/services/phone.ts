/**
 * Settings › Connected › Phone calls (P09): setting up calling, who answers, the Twilio number,
 * screening, texts, call voices and the phone permissions (PLAN P09 notes).
 *
 * Core's own words for phone refusals name files and tokens, so every refusal here is worded by
 * its code. `phone.http` reaches the phone server with admin rights, so only the paths below are
 * ever sent.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { phoneWords as copy } from "../copy/strings";
import { wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { CallLine, CallSettings, SetupStep } from "../protocol/contractA/methods/phone";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useChange } from "./safety";
import { useServices } from "./services";

export const SPEEDS = { slower: 0.85, normal: 1, faster: 1.15 } as const;
export type SpeedId = keyof typeof SPEEDS;

type Obj = Record<string, unknown>;
type HttpMethod = "GET" | "POST" | "PUT";

const ALLOWED: readonly { methods: readonly HttpMethod[]; path: RegExp }[] = [
  { methods: ["GET", "POST"], path: /^\/api\/screening$/ },
  { methods: ["GET", "POST"], path: /^\/api\/sms-agent$/ },
  { methods: ["GET"], path: /^\/api\/voices$/ },
  { methods: ["GET", "PUT"], path: /^\/api\/extensions\/\d+\/voice$/ },
];

/** Core forwards any phone server path with admin rights: the app only ever asks for these. */
export function phonePathAllowed(method: string, path: string): boolean {
  return ALLOWED.some((a) => (a.methods as readonly string[]).includes(method) && a.path.test(path));
}

export function stepsDone(steps: readonly SetupStep[]): number {
  return steps.filter((s) => s.ok).length;
}

/** The steps the checklist can fix in place: the key box, and the build command to copy. */
export const needsKey = (s: SetupStep): boolean => !s.ok && s.id === "mistral";
export const needsBuild = (s: SetupStep): boolean => !s.ok && s.id === "server";

/** A line's bot by name; a bot Core hasn't named yet by its line. */
export const lineName = (b: CallLine): string => b.name || copy.who.lineOf(b.extension);
export const sameBot = (a: CallLine | undefined, b: CallLine): boolean => a?.bot_id === b.bot_id;

/** The checklist's one line: Ready, or how far it got. */
export function setupLine(steps: readonly SetupStep[] | undefined, ready: boolean | undefined): string | undefined {
  if (!steps) return undefined;
  return ready ? copy.setup.ready : copy.setup.stepsDone(stepsDone(steps), steps.length);
}

/** The nearest of Slower, Normal and Faster; unset is Normal. */
export function speedId(speed: number | null | undefined): SpeedId {
  if (typeof speed !== "number") return "normal";
  let best: SpeedId = "normal";
  for (const id of Object.keys(SPEEDS) as SpeedId[]) if (Math.abs(SPEEDS[id] - speed) < Math.abs(SPEEDS[best] - speed)) best = id;
  return best;
}

/** A phone refusal in the app's words, by its code (Core's message names files and tokens). */
export function phoneRefusal(e: unknown): string {
  const code = e instanceof CoreError ? e.code : "";
  switch (code) {
    case "not_confirmed":
      return copy.refused.generic;
    case "mistral_key_missing":
      return copy.setup.keyFirst;
    case "phone_not_configured":
      return copy.refused.notConfigured;
    case "phone_unreachable":
      return copy.refused.unreachable;
    case "twilio_not_configured":
      return copy.refused.twilioMissing;
    case "twilio_error":
      return copy.refused.twilio;
    case "not_found":
      return copy.refused.noBot;
    case "phone_unavailable":
      return copy.refused.onCall;
    default:
      return copy.refused.generic;
  }
}

const refusalCode = (e: unknown) => (e instanceof CoreError ? e.code : "");

// ------------------------------------------------------------------ set up calling

/** The checklist; while `watching`, read again every 5 s (Core sends no setup event). */
export function useSetupState(when = true, watching = false) {
  return useCoreQuery(qk.phoneSetup(), (l) => l.call("phone.setup", { action: "status" }), { when, ...(watching ? { refetchInterval: wait("setupPoll") } : {}) });
}

export function useSetupApply() {
  return useChange("phone.setup", [qk.phoneSetup(), qk.phoneSettings()], undefined, { words: phoneRefusal });
}

/** The Mistral key goes in the `mistral` slot: `phone.setup` reads only that one. */
export function useMistralKey() {
  return useChange("settings.set", [qk.phoneSetup(), qk.coreSettings()], undefined, { secure: true, words: phoneRefusal });
}

export function copyText(text: string): Promise<boolean> {
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

// ------------------------------------------------------------------ who answers

export function useCallSettings() {
  return useCoreQuery(qk.phoneSettings(), (l) => l.call("phone.calls.settings", { action: "get" }));
}

/** Whether each bot is on a call now (`phone.calls.list`'s live calls). */
export function useOnCall(): ReadonlySet<string> {
  const q = useCoreQuery(qk.calls(), (l) => l.call("phone.calls.list", {}));
  const live = q.data?.live ?? [];
  return new Set(live.map((c) => (typeof c.bot_id === "string" ? c.bot_id : "")).filter(Boolean));
}

export type CallFlag = { kind: "answer" } | { kind: "line"; botId: string };

/**
 * A switch that shows its new place at once (`setQueryData` reaches the page a moment later, so
 * each switch keeps its own place until Core answers) and goes back with the refusal.
 */
export function useCallSwitch() {
  const { link } = useServices();
  const client = useQueryClient();
  const [over, setOver] = useState<Readonly<Record<string, boolean>>>({});
  const [error, setError] = useState<string | undefined>(undefined);
  const keyOf = (f: CallFlag) => (f.kind === "answer" ? "answer" : `line:${f.botId}`);
  const value = useCallback(
    (f: CallFlag, s: CallSettings | undefined): boolean => {
      const o = over[keyOf(f)];
      if (o !== undefined) return o;
      if (f.kind === "answer") return s?.answer_calls ?? true;
      return s?.bots.find((b) => b.bot_id === f.botId)?.enabled ?? true;
    },
    [over],
  );
  const set = useCallback(
    async (f: CallFlag, on: boolean) => {
      if (!link) return;
      const k = keyOf(f);
      setError(undefined);
      setOver((o) => ({ ...o, [k]: on }));
      try {
        const r = await link.call("phone.calls.settings", f.kind === "answer" ? { action: "set", answer_calls: on } : { action: "set", bot_id: f.botId, enabled: on });
        client.setQueryData(qk.phoneSettings(), r);
        void client.invalidateQueries({ queryKey: qk.calls() });
      } catch (e) {
        setError(phoneRefusal(e));
      } finally {
        setOver((o) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== k)));
      }
    },
    [link, client],
  );
  return { value, set, error };
}

export const hasLine = (b: CallLine) => b.extension !== "";

// ------------------------------------------------------------------ the phone number

export function usePhoneConfig(when = true) {
  return useCoreQuery(qk.phoneConfig(), (l) => l.call("phone.config", { action: "get" }), { when });
}

/** Saving Twilio: the Account SID and token go in a secure call; Ask again brings the form back. */
export function useTwilioSave() {
  return useChange("phone.config", [qk.phoneConfig(), qk.callerIds()], undefined, { secure: true, words: phoneRefusal });
}

/** A plain Twilio setting (which line answers): no secret, so Ask again works. */
export function useTwilioSetting() {
  return useChange("phone.config", [qk.phoneConfig()], undefined, { words: phoneRefusal });
}

export interface Tested {
  words: string;
  good: boolean;
}

export function useTwilioTest() {
  const { link } = useServices();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Tested | undefined>(undefined);
  const run = useCallback(async () => {
    if (!link) return;
    setBusy(true);
    setResult(undefined);
    try {
      const r = await link.call("phone.config", { action: "test" });
      const reachable = r.reachable === true;
      const auth = r.auth_failed === true;
      const twilio = r.twilio_configured === true;
      setResult({ words: copy.number.tested(reachable, auth, twilio), good: reachable && !auth && twilio });
    } catch (e) {
      setResult({ words: phoneRefusal(e), good: false });
    } finally {
      setBusy(false);
    }
  }, [link]);
  return { run, busy, result };
}

export function useCallerIds(when = true) {
  return useCoreQuery(qk.callerIds(), (l) => l.call("phone.twilio_caller_ids_list", {}), { when });
}

export type VerifyStep = { kind: "idle" } | { kind: "busy" } | { kind: "calling"; number: string; code: string } | { kind: "verified"; number: string } | { kind: "notYet"; number: string; code: string } | { kind: "failed"; why: string; number?: string | undefined; code?: string | undefined };

/**
 * Verifying a number: Twilio calls it and asks for a code. The code lives only here, in this
 * component's state: never cached, never in a store. The call is not `mutating`, so Core keeps no
 * copy of its answer either.
 */
export function useVerify() {
  const { link } = useServices();
  const client = useQueryClient();
  const [step, setStep] = useState<VerifyStep>({ kind: "idle" });
  const start = useCallback(
    async (number: string, name: string) => {
      if (!link) return;
      setStep({ kind: "busy" });
      try {
        const r = await link.call("phone.twilio_verify_start", { phone_number: number, ...(name ? { friendly_name: name } : {}) });
        setStep({ kind: "calling", number: r.phone_number || number, code: r.validation_code });
      } catch (e) {
        setStep({ kind: "failed", why: phoneRefusal(e) });
      }
    },
    [link],
  );
  const check = useCallback(
    async (number: string, code: string) => {
      if (!link) return;
      try {
        const r = await link.call("phone.twilio_verify_status", { phone_number: number });
        if (r.verified) {
          setStep({ kind: "verified", number });
          void client.invalidateQueries({ queryKey: qk.callerIds() });
        } else setStep({ kind: "notYet", number, code });
      } catch (e) {
        setStep({ kind: "failed", why: phoneRefusal(e), number, code });
      }
    },
    [link, client],
  );
  const reset = useCallback(() => { setStep({ kind: "idle" }); }, []);
  return { step, start, check, reset };
}

// ------------------------------------------------------------------ the phone server's own settings

/** A phone server setting, read through `phone.http` (allowed paths only). */
export function usePhoneApi(path: string, when = true) {
  return useCoreQuery(
    qk.phoneApi(path),
    async (l) => {
      if (!phonePathAllowed("GET", path)) throw new CoreError("bad_request", "path not allowed");
      const r = await l.call("phone.http", { method: "GET", path });
      if (r.status < 200 || r.status >= 300) throw new CoreError("phone_unreachable", `status ${String(r.status)}`);
      return (r.data ?? {}) as Obj;
    },
    { when },
  );
}

/** Words for a phone server read that failed (never Core's message). */
export const apiRefusal = (e: unknown): string => phoneRefusal(e);
export const isNotSetUp = (e: unknown): boolean => refusalCode(e) === "phone_not_configured";

/** Changes a phone server setting (allowed paths only) and reads it again. */
export function usePhoneWrite() {
  const { link } = useServices();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const write = useCallback(
    async (method: "POST" | "PUT", path: string, body: Obj, reread: string = path): Promise<boolean> => {
      if (!link || !phonePathAllowed(method, path)) return false;
      setBusy(true);
      setError(undefined);
      try {
        const r = await link.call("phone.http", { method, path, body });
        if (r.status < 200 || r.status >= 300) {
          setError(copy.refused.generic);
          return false;
        }
        void client.invalidateQueries({ queryKey: qk.phoneApi(reread) });
        return true;
      } catch (e) {
        setError(phoneRefusal(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [link, client],
  );
  return { write, busy, error };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface Voice {
  id: string;
  name: string;
}

export function voicesOf(data: Obj | undefined): Voice[] {
  const list = Array.isArray(data?.voices) ? (data.voices as unknown[]) : [];
  return list.flatMap((v) => {
    const o = (v ?? {}) as Obj;
    const id = str(o.id);
    return id ? [{ id, name: str(o.name) || id }] : [];
  });
}

/** The phone server settings the app reads and changes. */
export const PHONE_PATHS = { screening: "/api/screening", sms: "/api/sms-agent", voices: "/api/voices" } as const;

export const lineVoicePath = (ext: string) => `/api/extensions/${ext}/voice`;

export function lineVoice(data: Obj | undefined): { voiceId: string; speed: SpeedId } {
  return { voiceId: str(data?.voiceId), speed: speedId(typeof data?.speed === "number" ? data.speed : null) };
}

export function screeningTransport(data: Obj | undefined): "twilio" | "relay" | undefined {
  const t = str(data?.transport);
  return t === "twilio" || t === "relay" ? t : undefined;
}

export function smsAgent(data: Obj | undefined): { enabled: boolean; extension: string } | undefined {
  if (!data) return undefined;
  return { enabled: data.enabled === true, extension: str(data.extension) };
}

// ------------------------------------------------------------------ phone permissions

export function usePhonePolicy(when = true) {
  return useCoreQuery(qk.phonePolicy(), (l) => l.call("phone.policy.list", {}), { when });
}

/** A phone permission: may wait for your OK, and the phone asks for a fingerprint first. */
export function usePolicySet() {
  return useChange("phone.policy.set", [qk.phonePolicy()], undefined, { words: phoneRefusal });
}

export function usePolicyReset() {
  return useChange("phone.policy.reset", [qk.phonePolicy()], undefined, { words: phoneRefusal });
}

export const choiceWords = (value: string, fallback: string): string => copy.perms.choices[value] ?? (fallback || value);
export const permName = (id: string, label: string): string => copy.perms.names[id] ?? (label || id);
