/**
 * Settings › Safety (P06): Core's reads for each section and one way to make a security change.
 *
 * A change Core holds (its computer was ever exposed) answers `awaiting_authorization` with an
 * approval id; it ends on `security.configuration_applied` (admin and client only), or on
 * `approval.resolved` (deny, withdrawn by another policy change, or an allow: phones get no
 * applied event, so an allow without `apply_error` counts as done), or when the ask runs out.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { safety as copy, settings as settingsCopy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import { type HouseRule, type JudgeStatus, RULE_OUTPUT_ONLY, type RuleIn, type RuleKind, type SecurityIssue } from "../protocol/contractA/methods/safety";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import { qk } from "../query/keys";
import { useBotRows } from "./bots";
import { useCoreQuery } from "./coreQuery";
import { downloadBlob } from "./download";
import { refusal, useUndo } from "./howitworks";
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

/** The latest entries of the activity record (Core has no paging: newest first), with its loading and error. */
export function useRecord() {
  const q = useCoreQuery(qk.record(), (l) => l.call("audit.list", { limit: 50 }));
  return { data: q.data, failed: q.isError, retry: () => { void q.refetch(); } };
}

/** The phones that OK held changes, by device id. */
export function useApprovers(): ReadonlySet<string> {
  const data = useCoreQuery(qk.approvers(), (l) => l.call("recovery_pin.status", {})).data;
  return new Set((data?.approval_phones ?? []).map((p) => (typeof p === "string" ? p : p.device_id)).filter(Boolean));
}

/** The Safety tile's alert: how many things need a look, when any do. */
export function useSafetyAlert(): string | undefined {
  const n = useSafetyCheck()?.issues.length ?? 0;
  return n > 0 ? copy.check.count(n) : undefined;
}

/** The bots by id and name (Core's `bots.list`, as Team reads it), for the names Safety shows. */
export function useBotNames(): { id: string; name: string }[] {
  return useBotRows().rows ?? [];
}

/** Opens a bot's page (and closes the sheet): its own step, Off switch and teammates live there. */
export function useOpenBot(): (botId: string) => void {
  const navigate = useNavigate();
  return useCallback(
    (botId: string) => {
      void navigate({ to: "/team/$botId", params: { botId }, replace: true });
    },
    [navigate],
  );
}

export interface Teammate {
  id: string;
  name: string;
  linked: boolean;
  /** Cindro, and a bot's own parent or helpers, can always hand work over (Core's inboxRefusal). */
  always: boolean;
}

/** Each bot's face (body and colour, as its page draws it), by id, for rows that show it. */
export interface BotLook {
  body: string;
  colour: string;
}
export function useBotLooks(): Record<string, BotLook> {
  const bots = useCoreQuery(qk.bots(), (l) => l.call("bots.list", {})).data;
  const looks: Record<string, BotLook> = {};
  for (const b of (bots?.bots ?? []) as Obj[]) {
    const id = (b.identity ?? {}) as Obj;
    const face = (b.face ?? {}) as Obj;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    looks[text(b.id)] = { body: text(id.body) || text(face.body) || "blob", colour: text(id.colour) || text(face.colour) };
  }
  return looks;
}

/** Who `botId` may hand work to, and a way to change it (`team.links.*`, held like any change). */
export function useTeammates(botId: string): { mates: Teammate[] | undefined; change: Change<"team.links.set"> } {
  const bots = useCoreQuery(qk.bots(), (l) => l.call("bots.list", {})).data;
  const links = useCoreQuery(qk.teamLinks(), (l) => l.call("team.links.list", {})).data;
  const change = useChange("team.links.set", [qk.teamLinks()]);
  if (!bots || !links) return { mates: undefined, change };
  type Row = { id?: unknown; name?: unknown; parent_id?: unknown; identity?: { name?: unknown }; archived?: unknown };
  const rows = bots.bots as Row[];
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  const me = rows.find((r) => text(r.id) === botId);
  const linked = new Set(links.links.flatMap((l) => (l.a === botId ? [l.b] : l.b === botId ? [l.a] : [])));
  const mates = rows
    .filter((r) => text(r.id) && text(r.id) !== botId && r.archived !== true)
    .map((r) => {
      const id = text(r.id);
      const always = id === "exec" || botId === "exec" || text(r.parent_id) === botId || text(me?.parent_id) === id;
      return { id, name: text(r.identity?.name) || text(r.name) || id, linked: always || linked.has(id), always };
    });
  return { mates, change };
}

// ------------------------------------------------------------------ the app's words for Core's

/** Core's tool group for a tool id (PolicyEngine::toolGroup), plus Gmail's tools. */
export function toolGroup(tool: string): string {
  const starts = (...xs: string[]) => xs.some((x) => tool.startsWith(x));
  if (starts("workspace.")) return "workspace";
  if (starts("fs.", "file.", "files.")) return "files";
  if (starts("desktop.", "screen.", "window.", "app.", "mouse.", "key.", "type.", "click.", "clipboard.", "ui.", "input.")) return "desktop";
  if (starts("outpost", "vm.", "service")) return "outpost";
  if (starts("github")) return "github";
  if (starts("mail", "gmail", "invoice")) return "mail";
  if (starts("calendar")) return "calendar";
  if (starts("browser")) return "browser";
  if (starts("shell", "terminal", "bg.") || tool === "exec") return "terminal";
  if (starts("claude", "coding.")) return "claude";
  if (starts("phone")) return "phone";
  if (starts("proxmox")) return "proxmox";
  return "";
}

/** What a tool does, in plain words ("send email"); never the tool's id. */
export const doingWords = (tool: string): string => copy.doing.tools[tool] ?? copy.doing.groups[toolGroup(tool)] ?? copy.doing.other;

/** "Send email" for a row's heading. */
export const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** "adds calendar events" from "add calendar events": the first word as he or she does it. */
export function third(words: string): string {
  const [first = "", ...rest] = words.split(" ");
  let verb = `${first}s`;
  if (first === "do") verb = "does";
  else if (/(s|sh|ch|x|z|o)$/.test(first)) verb = `${first}es`;
  else if (/[^aeiou]y$/.test(first)) verb = `${first.slice(0, -1)}ies`;
  return [verb, ...rest].join(" ");
}

/** What a resource group lets a bot use ("your email"). */
export const thingWords = (group: string): string => copy.doing.things[group] ?? copy.doing.things[group.split(".")[0] ?? ""] ?? copy.doing.something;

/** Where a standing OK applies, when Core names a known place; else nothing. */
export const targetWords = (target: string): string => copy.doing.targets[target] ?? "";

/** One of Core's problems in the app's words, by its code; one the app doesn't know asks Cindro. */
export function issueWords(issue: SecurityIssue, nameOf: (id: string) => string): { title: string; detail: string; known: boolean } {
  const words = copy.check.issues[issue.code];
  if (!words) return { ...copy.check.unknown, known: false };
  const bot = issue.bot_id ? nameOf(issue.bot_id) : copy.check.aBot;
  return { title: words.title(bot), detail: words.detail, known: true };
}

/** Who did a thing in the record: a bot's name, You, a device's name, or Cindro Core. */
export function actorName(actor: string, bots: readonly { id: string; name: string }[], devices: readonly { id: string; name: string }[]): string {
  const bot = bots.find((b) => b.id === actor);
  if (bot) return bot.name;
  if (["admin", "control", "user", "desktop", "client"].includes(actor)) return copy.record.you;
  if (actor.startsWith("device:")) return devices.find((d) => d.id === actor.slice(7))?.name ?? copy.record.aDevice;
  if (["", "engine", "daemon", "core", "system", "scheduler"].includes(actor)) return copy.record.core;
  return copy.record.someone;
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
  /** The Revoke button's name ("Revoke Scout's access to your email"). */
  label: string;
  /** What Revoke will do, said before it does. */
  effect: string;
  /** What Revoke did. */
  done: string;
  revoke: { id: string } | { agent: string; group: string };
}

/**
 * Your Standing OKs: one-off ones (`standing`), and the groups you let a bot use (`y` that you
 * chose). A group that asks first (`a`) is a limit, not an OK, and PC sharing's own grants
 * (`sharing_default`) aren't yours to revoke here (review fix: revoking either would break it).
 * A group revoke only adds `bot:group` to `revoked`; the grant row itself stays (Core gap).
 */
export function useStandingOks(names: (id: string) => string, when: (ms: number) => string): StandingOk[] | undefined {
  const data = useCoreQuery(qk.standingOks(), (l) => l.call("grants.list", {})).data;
  if (!data) return undefined;
  const out: StandingOk[] = data.standing.map((g) => {
    const bot = g.actor ? names(g.actor) : copy.oks.anyBot;
    const what = doingWords(g.tool);
    return {
      key: `id:${g.id}`,
      bot: g.actor,
      line: copy.oks.one(bot, what, targetWords(g.target), g.until ? when(g.until) : ""),
      label: copy.oks.revokeOne(bot, what),
      effect: copy.oks.effectOne(bot, third(what)),
      done: copy.oks.revokedOne(bot),
      revoke: { id: g.id },
    };
  });
  const revoked = new Set(data.revoked);
  for (const [id, groups] of Object.entries(data.grants)) {
    for (const [group, mode] of Object.entries(groups)) {
      if (revoked.has(`${id}:${group}`) || mode !== "y" || data.grant_origins[id]?.[group] !== "user") continue;
      const bot = names(id);
      const thing = thingWords(group);
      out.push({
        key: `group:${id}:${group}`,
        bot: id,
        line: copy.oks.access(bot, thing),
        label: copy.oks.revokeAccess(bot, thing),
        effect: copy.oks.effectAccess(bot, thing),
        done: copy.oks.revokedAccess(bot, thing),
        revoke: { agent: id, group },
      });
    }
  }
  return out;
}

/** Core's steps, least to most a bot does alone. */
export const MODE_ORDER = ["Read-only", "Ask", "Auto", "Run Everything"] as const;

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
      return o.code === "independent_authorization_required" ? settingsCopy.needsPinFirst : o.why;
  }
}

export interface ChangeOpts {
  /** The params hold a secret (P07): sent as a secure call and never kept for Ask again. */
  secure?: boolean;
  /**
   * Waits are shared per method; a screen whose change only shares the method with unrelated ones
   * (`settings.set`: the Vault's keys, About's auto-update, the Safety switches) names its own
   * scope, and sees only its own waits. Unset: the method's unscoped waits.
   */
  scope?: string;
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

/** Core's refusals that have the app's own words (Core's name the modes and the reviewer its way). */
const REFUSALS: Readonly<Record<string, string>> = { rules_require_reviewer: copy.modes.rulesNeedReviewer, eval_required: copy.reviewer.checkFirst };

/** The newest held change of `method` (in `scope`) the person hasn't seen end: one wait per kind of change. */
function latestWait(st: AppState, method: string, scope: string | undefined): SecurityChange | undefined {
  let out: SecurityChange | undefined;
  for (const w of Object.values(st.security)) {
    if (w.method !== method || w.scope !== scope || w.seen) continue;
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
 * `opts.secure` (P07) sends a secret once and keeps none of it; `opts.scope` keeps a screen's
 * waits apart from unrelated changes that share its method.
 */
export function useChange<M extends MethodName>(method: M, reread: readonly Key[], holdMs = HOLD_MS, opts: ChangeOpts = {}): Change<M> {
  const secure = opts.secure === true;
  const scope = opts.scope;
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
  const wait = useAppData((st) => (mine ? st.security[mine] : latestWait(st, method, scope)));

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
    const w = mine ? st.data.security[mine] : latestWait(st.data, method, scope);
    if (w && w.state !== "awaiting") st.seenSecurity(w.approval_id);
    else if (w?.allowed) st.seenSecurity(w.approval_id);
  }, [app, mine, method, scope]);

  const run = useCallback(
    async (params: ParamsOf<M>): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      // A secret is sent once and never kept: Ask again brings the form back instead.
      last.current = secure ? undefined : params;
      seeShown();
      setMine(undefined);
      setRanOutId(undefined);
      setLocal({ kind: "saving" });
      setResult(undefined);
      try {
        const r = secure ? await link.call(method, params, { secure: true }) : await link.call(method, params);
        // The store never sees a secret: a secure change is recorded by its answer only.
        app.getState().applyResult(method, secure ? {} : params, r, scope);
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
        const code = e instanceof CoreError ? e.code : "";
        setLocal({ kind: "failed", why: REFUSALS[code] ?? refusal(e), code });
        return undefined;
      }
    },
    [link, app, method, readAgain, seeShown, secure, scope],
  );
  // A secure change's wait holds nothing of what was sent, so it has nothing pending to show.
  const pending = secure ? undefined : ((wait?.params ?? undefined) as ParamsOf<M> | undefined);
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

export type RecordSave = { kind: "saving" } | { kind: "saved"; bad?: string } | { kind: "tooBig" } | { kind: "error"; why: string };

/**
 * Saves the record as a file. Core writes its own copy on its disk; the app asks for it inline, and
 * a record too big to send has no way here (Core's path is on Core's disk, not this device's).
 */
export function useRecordExport() {
  const { link } = useServices();
  const [state, setState] = useState<RecordSave | undefined>(undefined);
  const save = useCallback(async () => {
    if (!link) return;
    setState({ kind: "saving" });
    try {
      const r = await link.call("audit.export", { inline: true });
      if (typeof r.jsonl !== "string") {
        setState({ kind: "tooBig" });
        return;
      }
      downloadBlob(new Blob([r.jsonl], { type: "application/x-ndjson" }), `cindro-activity-${new Date().toISOString().slice(0, 10)}.jsonl`);
      setState(r.ok ? { kind: "saved" } : { kind: "saved", bad: String(r.first_bad_id ?? "?") });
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

/** Checks a new rule against the others (`constitution.preview`): nothing is saved. `clashes` are the other rules' ids. */
export function useRulePreview() {
  const { link } = useServices();
  const [state, setState] = useState<{ kind: "checking" } | { kind: "done"; clashes: string[] } | { kind: "error"; why: string } | undefined>(undefined);
  const check = useCallback(
    async (rule: RuleIn) => {
      if (!link) return;
      setState({ kind: "checking" });
      try {
        const r = await link.call("constitution.preview", { rule });
        // Core's reason is one sentence for every pair: the other rule is what says why.
        setState({ kind: "done", clashes: [...new Set(r.conflicts.flatMap((x) => x.rule_ids).filter((x) => x !== rule.id))] });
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

/** Core held the change for your OK (it hasn't applied yet). */
export const isHeldReply = (r: unknown): boolean => {
  const o = (r ?? {}) as Obj;
  return o.needs_approval === true || o.state === "needs_approval" || o.state === "awaiting_authorization";
};

/** A new rule's id: Core keeps whatever id it is given (≤128 characters). */
export const newRuleId = (): string => `r-${Date.now().toString(36)}`;

/** What a rule does: its category, else its legacy kind (hard is Never allow; preference is left to the Safety reviewer). */
export const kindOf = (r: HouseRule): RuleKind | "preference" => r.category ?? (r.kind === "hard" ? "deny" : "preference");

/** A toast with Undo that puts a house rule back as it was (`constitution.set` with the whole rule). */
export function useUndoRule(): (text: string, rule: HouseRule, after?: () => void) => void {
  const undo = useUndo();
  return useCallback((text: string, rule: HouseRule, after?: () => void) => {
    undo(text, (link) => link.call("constitution.set", { rule: whole(rule, {}) }), after);
  }, [undo]);
}

/**
 * Core's rule as it listed it, without what Core adds to a listing, with `change` applied. Core
 * replaces a rule by id, so anything left out would be lost (its bot, scope, expiry, exceptions).
 */
export function whole(r: HouseRule, change: Partial<RuleIn>): RuleIn {
  const gone: ReadonlySet<string> = new Set(RULE_OUTPUT_ONLY);
  const kept = Object.fromEntries(Object.entries(r).filter(([k]) => !gone.has(k))) as RuleIn;
  return { ...kept, ...change };
}
