/**
 * Settings › Safety (P06): Core's reads for each section and one way to make a security change.
 *
 * A change Core holds (its computer was ever exposed) answers `awaiting_authorization` with an
 * approval id; it ends on `security.configuration_applied` (admin and client only), or on
 * `approval.resolved` (deny, withdrawn by another policy change, or an allow: phones get no
 * applied event, so an allow without `apply_error` counts as done), or when the ask runs out.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { safety as copy, settings as settingsCopy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import { type HouseRule, type JudgeStatus, RULE_OUTPUT_ONLY, type RuleIn, type RuleKind } from "../protocol/contractA/methods/safety";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { refusal } from "./howitworks";
import type { AppState, SecurityChange } from "../store/ingest";
import { useAppData, useServices } from "./services";

type Obj = Record<string, unknown>;
type Key = readonly unknown[];

/** Core keeps a held security change for ten minutes (ControlServerSecurityApproval). */
const HOLD_MS = 10 * 60_000;
/** Turning the Safety reviewer on is an hour-long ask (Judge promote). */
export const PROMOTE_MS = 60 * 60_000;
/** How often the reviewer's check is read while it runs: Core sends no progress event. */
export const CHECK_POLL_MS = 2000;

// ------------------------------------------------------------------ reads

export function usePolicyMode() {
  return useCoreQuery(qk.policyMode(), (l) => l.call("policy.mode.get", {})).data;
}

export function useSafetyCheck() {
  return useCoreQuery(qk.safetyCheck(), (l) => l.call("security.overview", {})).data;
}

export function useHouseRules() {
  return useCoreQuery(qk.houseRules(), (l) => l.call("constitution.list", {})).data;
}

export function useSwitches() {
  return useCoreQuery(qk.switches(), (l) => l.call("killswitch.list", {})).data;
}

export function useRestorePoints() {
  return useCoreQuery(qk.restorePoints(), (l) => l.call("snapshot.list", {})).data;
}

export function useIncidents() {
  return useCoreQuery(qk.incidents(), (l) => l.call("incidents.list", {})).data;
}

/** The latest entries of the activity record (Core has no paging: newest first). */
export function useRecord(on: boolean) {
  return useCoreQuery(qk.record(), (l) => l.call("audit.list", { limit: 50 }), { when: on }).data;
}

const checking = (j: JudgeStatus | undefined): boolean => j?.state === "evaluating" || j?.evaluation_state === "running";

/** The Safety reviewer's state; read every 2 s while its check runs (no event), and only while connected. */
export function useReviewer() {
  return useCoreQuery(qk.judge(), (l) => l.call("judge.status", {}), { refetchInterval: (j) => (checking(j) ? CHECK_POLL_MS : false) }).data;
}

export interface StandingOk {
  key: string;
  bot: string;
  line: string;
  revoke: { id: string } | { agent: string; group: string };
}

/**
 * Live Standing OKs: one-off ones (`standing`) and each bot's group OKs that are not revoked.
 * A group revoke only adds `bot:group` to `revoked`; the grant row itself stays (Core gap).
 */
export function useStandingOks(names: (id: string) => string, when: (ms: number) => string): StandingOk[] | undefined {
  const data = useCoreQuery(qk.standingOks(), (l) => l.call("grants.list", {})).data;
  if (!data) return undefined;
  const out: StandingOk[] = data.standing.map((g) => ({
    key: `id:${g.id}`,
    bot: g.actor,
    line: copy.oks.one(names(g.actor), g.tool, g.target, g.until ? when(g.until) : ""),
    revoke: { id: g.id },
  }));
  const revoked = new Set(data.revoked);
  for (const [bot, groups] of Object.entries(data.grants)) {
    for (const [group, mode] of Object.entries(groups)) {
      if (revoked.has(`${bot}:${group}`) || (mode !== "y" && mode !== "a")) continue;
      out.push({
        key: `group:${bot}:${group}`,
        bot,
        line: mode === "y" ? copy.oks.always(names(bot), group) : copy.oks.asks(names(bot), group),
        revoke: { agent: bot, group },
      });
    }
  }
  return out;
}

/** A bot's name as Core's mode list gives it, else as the team list does. */
export const botName = (b: { id: string; name: string }, bots: readonly { id: string; name: string }[]): string =>
  b.name || bots.find((x) => x.id === b.id)?.name || b.id;

// ------------------------------------------------------------------ changes

export type Outcome =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "waiting"; id: string }
  | { kind: "saved"; receipt?: true }
  | { kind: "saidNo" }
  | { kind: "withdrawn" }
  | { kind: "ranOut" }
  | { kind: "failed"; why: string; code: string };

/** The words for an outcome; undefined while idle. */
export function outcomeWords(o: Outcome): string | undefined {
  switch (o.kind) {
    case "idle":
      return undefined;
    case "saving":
      return copy.saving;
    case "waiting":
      return copy.waiting;
    case "saved":
      return o.receipt ? copy.savedCheck : copy.saved;
    case "saidNo":
      return copy.saidNo;
    case "withdrawn":
      return copy.withdrawn;
    case "ranOut":
      return copy.ranOut;
    case "failed":
      return o.code === "independent_authorization_required" ? settingsCopy.needsPin : o.why;
  }
}

export interface Change<M extends MethodName> {
  outcome: Outcome;
  /** Saving or waiting for your OK: the button says so instead of freezing. */
  busy: boolean;
  run: (params: ParamsOf<M>) => Promise<ResultOf<M> | undefined>;
  /** Runs the last change again (after it was withdrawn or ran out). */
  again: () => void;
  /** The last answer Core gave, when it applied at once. */
  result: ResultOf<M> | undefined;
  /** Forgets how the last change ended; a change still waiting for your OK is kept. */
  clear: () => void;
  /** The params of the change waiting for your OK (or how it ended), so the screen can show what was asked. */
  pending: ParamsOf<M> | undefined;
}

/** The newest held change of `method` the person hasn't seen end: one wait per kind of change. */
function latestWait(st: AppState, method: string): SecurityChange | undefined {
  let out: SecurityChange | undefined;
  for (const w of Object.values(st.security)) {
    if (w.method !== method || w.seen) continue;
    if (!out || (w.startedAt ?? 0) >= (out.startedAt ?? 0)) out = w;
  }
  return out;
}

/** How a held change stands, from the store (F08's security slice). */
function waitOutcome(w: SecurityChange, ranOut: boolean): Outcome {
  if (w.state === "applied") return w.receiptError ? { kind: "saved", receipt: true } : { kind: "saved" };
  if (w.state === "awaiting") {
    // A phone gets no configuration_applied: a clean allow is the end there.
    if (w.allowed) return { kind: "saved" };
    return ranOut ? { kind: "ranOut" } : { kind: "waiting", id: w.approval_id };
  }
  const e = (w.error ?? "").toLowerCase();
  if (e === "cancelled" || e === "canceled") return { kind: "withdrawn" };
  if (e === "expired") return { kind: "ranOut" };
  if (e.startsWith("den") || e.startsWith("reject")) return { kind: "saidNo" };
  return { kind: "failed", why: copy.notChanged(w.error ?? ""), code: "" };
}

/**
 * One security change: says Saving…, then Saved, or waits for your OK and says how the ask ended.
 * `reread` are the queries read again once it applies. `holdMs` is how long Core keeps the ask
 * when its approval never said.
 *
 * A held change lives in the app's store by its ask id (P06 review fixes), not in this hook: the
 * store hears every event from the start, so an OK that lands before Core's reply, or while the
 * section is closed, is never missed. Every use of the same method shows the same wait, so a
 * second ask can't pile up on the first; a section that opens again picks the wait back up.
 */
export function useChange<M extends MethodName>(method: M, reread: readonly Key[], holdMs = HOLD_MS): Change<M> {
  const { link, app } = useServices();
  const client = useQueryClient();
  const [local, setLocal] = useState<Outcome>({ kind: "idle" });
  const [mine, setMine] = useState<string | undefined>(undefined);
  const [ranOutId, setRanOutId] = useState<string | undefined>(undefined);
  const [result, setResult] = useState<ResultOf<M> | undefined>(undefined);
  const last = useRef<ParamsOf<M> | undefined>(undefined);
  const keys = useRef(reread);
  useEffect(() => {
    keys.current = reread;
  }, [reread]);
  const wait = useAppData((st) => (mine ? st.security[mine] : latestWait(st, method)));

  let outcome: Outcome = local;
  if (local.kind === "idle" && wait) outcome = waitOutcome(wait, ranOutId === wait.approval_id);
  else if (local.kind === "idle" && mine) outcome = { kind: "waiting", id: mine };

  // Core erases an expired ask without an event: the wait ends at its approval's expiry.
  const waitingId = outcome.kind === "waiting" ? outcome.id : undefined;
  const end = waitingId && wait ? (wait.expiresAt ?? (wait.startedAt ?? 0) + holdMs) : undefined;
  useEffect(() => {
    if (!waitingId || end === undefined) return;
    const t = setTimeout(() => { setRanOutId(waitingId); }, Math.max(0, end - Date.now()));
    return () => { clearTimeout(t); };
  }, [waitingId, end]);

  // Once a held change lands, what it changed is read again (once per ask).
  const landed = outcome.kind === "saved" && wait && local.kind === "idle" ? wait.approval_id : undefined;
  const reread_ = useRef(new Set<string>());
  useEffect(() => {
    if (!landed || reread_.current.has(landed)) return;
    reread_.current.add(landed);
    for (const k of keys.current) void client.invalidateQueries({ queryKey: k });
  }, [landed, client]);

  const readAgain = useCallback(() => {
    for (const k of keys.current) void client.invalidateQueries({ queryKey: k });
  }, [client]);

  /** Marks the wait on show as seen, so it stops showing once something new starts or it is cleared. */
  const seeShown = useCallback(() => {
    const st = app.getState();
    const w = mine ? st.data.security[mine] : latestWait(st.data, method);
    if (w && w.state !== "awaiting") st.seenSecurity(w.approval_id);
    else if (w?.allowed) st.seenSecurity(w.approval_id);
  }, [app, mine, method]);

  const run = useCallback(
    async (params: ParamsOf<M>): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      last.current = params;
      seeShown();
      setMine(undefined);
      setRanOutId(undefined);
      setLocal({ kind: "saving" });
      setResult(undefined);
      try {
        const r = await link.call(method, params);
        app.getState().applyResult(method, params, r);
        const o = (r ?? {}) as Obj;
        const askId = typeof o.approval_id === "string" && o.approval_id ? o.approval_id : undefined;
        const held = o.needs_approval === true || o.state === "needs_approval" || o.state === "awaiting_authorization" || method === "judge.promote";
        if (held && askId) {
          setMine(askId);
          setLocal({ kind: "idle" });
          return r;
        }
        if (held) {
          // Held, but with nothing to OK: never claim it saved.
          setLocal({ kind: "failed", why: copy.notChanged(copy.noAsk), code: "" });
          return r;
        }
        setResult(r);
        setLocal({ kind: "saved" });
        readAgain();
        return r;
      } catch (e) {
        setLocal({ kind: "failed", why: refusal(e), code: e instanceof CoreError ? e.code : "" });
        return undefined;
      }
    },
    [link, app, method, readAgain, seeShown],
  );
  const pending = (wait?.params ?? undefined) as ParamsOf<M> | undefined;
  const again = useCallback(() => {
    const params = last.current ?? pending;
    if (params !== undefined) void run(params);
  }, [run, pending]);
  const busy = outcome.kind === "saving" || outcome.kind === "waiting";
  const clear = useCallback(() => {
    if (busy) return;
    seeShown();
    setMine(undefined);
    setRanOutId(undefined);
    setLocal({ kind: "idle" });
  }, [busy, seeShown]);
  return { outcome, busy, run, again, result, clear, pending };
}

/** The Safety reviewer's Test: Core answers once the reviewer has looked at a sample step. */
export function useReviewerTest() {
  return useChange("judge.profile.test", [qk.judge()]);
}

/** Starts the reviewer's check and shows Core's first progress at once. */
export function useReviewerCheck() {
  const { link } = useServices();
  const client = useQueryClient();
  const [error, setError] = useState<{ why: string; code: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const start = useCallback(async () => {
    if (!link) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await link.call("judge.eval.run", {});
      client.setQueryData(qk.judge(), r);
    } catch (e) {
      setError({ why: refusal(e), code: e instanceof CoreError ? e.code : "" });
    } finally {
      setBusy(false);
    }
  }, [link, client]);
  return { start, busy, error };
}

// ------------------------------------------------------------------ Activity record

export type RecordCheck = { kind: "checking" } | { kind: "good"; rows: number } | { kind: "bad"; id: string; reason: string } | { kind: "error"; why: string };

export function useRecordCheck() {
  const { link } = useServices();
  const [state, setState] = useState<RecordCheck | undefined>(undefined);
  const check = useCallback(async () => {
    if (!link) return;
    setState({ kind: "checking" });
    try {
      const r = await link.call("audit.verify", {});
      setState(r.ok ? { kind: "good", rows: r.rows } : { kind: "bad", id: String(r.first_bad_id ?? "?"), reason: r.reason ?? "" });
    } catch (e) {
      setState({ kind: "error", why: refusal(e) });
    }
  }, [link]);
  return { state, check };
}

/** Saves the record as a file. Core writes its own copy on its disk; the app asks for it inline. */
export function useRecordExport() {
  const { link } = useServices();
  const [state, setState] = useState<{ kind: "saving" } | { kind: "saved" } | { kind: "error"; why: string } | undefined>(undefined);
  const save = useCallback(async () => {
    if (!link) return;
    setState({ kind: "saving" });
    try {
      const r = await link.call("audit.export", { inline: true });
      if (typeof r.jsonl !== "string") {
        setState({ kind: "error", why: copy.record.tooBig(r.inline_error ?? "", r.path ?? "") });
        return;
      }
      const url = URL.createObjectURL(new Blob([r.jsonl], { type: "application/x-ndjson" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `cindro-activity-${new Date().toISOString().slice(0, 10)}.jsonl`;
      a.click();
      URL.revokeObjectURL(url);
      setState({ kind: "saved" });
    } catch (e) {
      setState({ kind: "error", why: refusal(e) });
    }
  }, [link]);
  return { state, save };
}

/** "2 days ago"-free: a short local date and time for a row. */
export function when(ms: number): string {
  if (!ms) return "";
  const t = ms > 1e12 ? ms : ms * 1000;
  return new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** "2 KB" for a file size. */
export function size(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  return `${String(Math.round(bytes / (1024 * 1024)))} MB`;
}

// ------------------------------------------------------------------ House rules

export interface RulePreview {
  conflicts: string[];
}

/** Checks a new rule against the others (`constitution.preview`): nothing is saved. */
export function useRulePreview() {
  const { link } = useServices();
  const [state, setState] = useState<{ kind: "checking" } | { kind: "done"; conflicts: string[] } | { kind: "error"; why: string } | undefined>(undefined);
  const check = useCallback(
    async (rule: RuleIn) => {
      if (!link) return;
      setState({ kind: "checking" });
      try {
        const r = await link.call("constitution.preview", { rule });
        setState({ kind: "done", conflicts: r.conflicts.map((x) => x.reason).filter(Boolean) });
      } catch (e) {
        setState({ kind: "error", why: refusal(e) });
      }
    },
    [link],
  );
  const reset = useCallback(() => {
    setState(undefined);
  }, []);
  return { state, check, reset };
}

/** A new rule's id: Core keeps whatever id it is given (≤128 characters). */
export const newRuleId = (): string => `r-${Date.now().toString(36)}`;

/** What a rule does: its category, else its legacy kind (hard is Never allow; preference is left to the Safety reviewer). */
export const kindOf = (r: HouseRule): RuleKind | "preference" => r.category ?? (r.kind === "hard" ? "deny" : "preference");

/**
 * Core's rule as it listed it, without what Core adds to a listing, with `change` applied. Core
 * replaces a rule by id, so anything left out would be lost (its bot, scope, expiry, exceptions).
 */
export function whole(r: HouseRule, change: Partial<RuleIn>): RuleIn {
  const gone: ReadonlySet<string> = new Set(RULE_OUTPUT_ONLY);
  const kept = Object.fromEntries(Object.entries(r).filter(([k]) => !gone.has(k))) as RuleIn;
  return { ...kept, ...change };
}
