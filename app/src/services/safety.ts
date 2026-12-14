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
import type { RuleKind } from "../protocol/contractA/methods/safety";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { refusal } from "./howitworks";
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

/** The Safety reviewer's state; read every 2 s while its check runs (no event). */
export function useReviewer() {
  const q = useCoreQuery(qk.judge(), (l) => l.call("judge.status", {}));
  const running = q.data?.state === "evaluating" || q.data?.evaluation_state === "running";
  const { refetch } = q;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void refetch(), CHECK_POLL_MS);
    return () => { clearInterval(t); };
  }, [running, refetch]);
  return q.data;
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
  | { kind: "saved" }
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
      return copy.saved;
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

export interface ChangeOpts {
  /** The params hold a secret (P07): sent as a secure call and never kept for Ask again. */
  secure?: boolean;
  /**
   * Words for a refusal by its code, where Core's own message must not show (P09). A held change
   * that fails after your OK is worded by it too (Core's event carries only its message).
   */
  words?: (e: unknown) => string;
  /** Called once a change ends: applied (at once or after your OK), refused, or the ask ended (P09). */
  onEnd?: (o: Outcome) => void;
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
  clear: () => void;
}

/** The ask's id when Core held the change (or, for `judge.promote`, always: turning on is an ask). */
const heldId = (method: MethodName, r: unknown): string | undefined => {
  const o = (r ?? {}) as Obj;
  const id = typeof o.approval_id === "string" && o.approval_id ? o.approval_id : undefined;
  const held = o.needs_approval === true || o.state === "needs_approval" || o.state === "awaiting_authorization" || method === "judge.promote";
  return held ? id : undefined;
};

/**
 * One security change: says Saving…, then Saved, or waits for your OK and says how the ask ended.
 * `reread` are the queries read again once it applies. `holdMs` is how long Core keeps the ask.
 */
export function useChange<M extends MethodName>(method: M, reread: readonly Key[], holdMs = HOLD_MS, opts: ChangeOpts = {}): Change<M> {
  const secure = opts.secure === true;
  const words = opts.words ?? refusal;
  const { link, app } = useServices();
  const client = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  const [result, setResult] = useState<ResultOf<M> | undefined>(undefined);
  const worded = opts.words;
  /** A held change that failed after your OK: Core's message, unless the caller words its own. */
  const heldFailure = useCallback((coreWords: string): Outcome => ({ kind: "failed", why: worded ? worded(new CoreError("apply_failed", "")) : copy.notChanged(coreWords), code: "" }), [worded]);
  const onEnd = useRef(opts.onEnd);
  useEffect(() => {
    onEnd.current = opts.onEnd;
  }, [opts.onEnd]);
  /** Says how a change ended, and tells the caller. */
  const end = useCallback((o: Outcome) => {
    setOutcome(o);
    onEnd.current?.(o);
  }, []);
  const last = useRef<ParamsOf<M> | undefined>(undefined);
  const keys = useRef(reread);
  useEffect(() => {
    keys.current = reread;
  }, [reread]);
  const waitingId = outcome.kind === "waiting" ? outcome.id : undefined;
  const expiresAt = useAppData((st) => (waitingId ? st.approvals[waitingId]?.expiresAt : undefined));

  const readAgain = useCallback(() => {
    for (const k of keys.current) void client.invalidateQueries({ queryKey: k });
  }, [client]);

  // How a held change ends.
  useEffect(() => {
    if (!link || !waitingId) return;
    return link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      if (d.approval_id !== waitingId) return;
      if (e.event === "security.configuration_applied") {
        if (d.ok === true) {
          end({ kind: "saved" });
          readAgain();
        } else end(heldFailure(typeof d.error === "string" ? d.error : ""));
        return;
      }
      if (e.event !== "approval.resolved") return;
      const decision = typeof d.decision === "string" ? d.decision.toLowerCase() : "";
      const applyError = typeof d.apply_error === "string" ? d.apply_error : "";
      if (decision.startsWith("allow") || decision.startsWith("approve")) {
        if (applyError) end(heldFailure(applyError));
        else {
          end({ kind: "saved" });
          readAgain();
        }
      } else if (decision === "cancelled" || decision === "canceled") end({ kind: "withdrawn" });
      else if (decision === "expired") end({ kind: "ranOut" });
      else end({ kind: "saidNo" });
    });
  }, [link, waitingId, readAgain, end, heldFailure]);

  // Core erases an expired ask without an event.
  const startedAt = useRef(0);
  useEffect(() => {
    if (!waitingId) return;
    const until = expiresAt ?? startedAt.current + holdMs;
    const t = setTimeout(() => { end({ kind: "ranOut" }); }, Math.max(0, until - Date.now()));
    return () => { clearTimeout(t); };
  }, [waitingId, expiresAt, holdMs, end]);

  const run = useCallback(
    async (params: ParamsOf<M>): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      // A secret is sent once and never kept: Ask again brings the form back instead.
      last.current = secure ? undefined : params;
      setOutcome({ kind: "saving" });
      setResult(undefined);
      try {
        const r = secure ? await link.call(method, params, { secure: true }) : await link.call(method, params);
        // The store never sees a secret: a secure change is recorded by its answer only.
        app.getState().applyResult(method, secure ? {} : params, r);
        const id = heldId(method, r);
        if (id) {
          startedAt.current = Date.now();
          setOutcome({ kind: "waiting", id });
          return r;
        }
        setResult(r);
        end({ kind: "saved" });
        readAgain();
        return r;
      } catch (e) {
        end({ kind: "failed", why: words(e), code: e instanceof CoreError ? e.code : "" });
        return undefined;
      }
    },
    [link, app, method, readAgain, secure, words, end],
  );
  const again = useCallback(() => {
    if (last.current !== undefined) void run(last.current);
  }, [run]);
  const clear = useCallback(() => {
    setOutcome({ kind: "idle" });
  }, []);
  return { outcome, busy: outcome.kind === "saving" || outcome.kind === "waiting", run, again, result, clear };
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
    async (text: string, category: RuleKind) => {
      if (!link) return;
      setState({ kind: "checking" });
      try {
        const r = await link.call("constitution.preview", { rule: { text, category } });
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
