/**
 * S06 approvals and questions (PLAN S06 build notes). The approve flow lives here, keyed by
 * approval id; the card only shows it. Nothing is optimistic: a card changes only when Core says
 * so (`approval.resolved`, `question.resolved`, `approval.status` or `approval.pending`). This
 * file also remembers what this app answered (for "Approved once · 10:42" against "Answered on
 * another device") and picks the cards a chat shows.
 */
import { useCallback, useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { offeredScopes } from "../cards/approvalWords";
import { cards as words } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { ResultOf } from "../protocol/contractA/registry";
import type { CoreLink } from "../protocol/link/CoreLink";
import type { Action, Answered, AppStore, Approval, Job, Question, Resolved } from "../store/ingest";
import { approvalLive } from "../store/ingest";
import { useMinuteNow } from "./home";
import { useAppData, useServices, useToasts } from "./services";

export type PinStatus = ResultOf<"recovery_pin.status">;

/** Where one approval's answer stands, as this app sees it. */
export interface ApprovalFlow {
  /**
   * idle: nothing sent; sending: on its way, or Core took it and the card waits for the resolve;
   * phone: Core passed it to a phone; pin / set_pin: the sheet asks for the recovery PIN or a new
   * one; failed: Core refused it (`error` says why, with its one fix).
   */
  phase: "idle" | "sending" | "phone" | "pin" | "set_pin" | "failed";
  scope?: string | undefined;
  /** What was sent: the decision `sending` shows, and what Try again repeats. */
  decision?: "allow" | "deny" | undefined;
  note?: string | undefined;
  /** A PIN answer (or a new PIN) on its way: the sheet stays where it is. */
  busy?: boolean | undefined;
  /** Core's refusal code (`bad_pin`, `locked_out`, `grant_unavailable`, …) or `pin_waits`. */
  error?: string | undefined;
  /** When the PIN unlocks (Core's clock, ms). */
  lockedUntil?: number | undefined;
}

/** What this app sent for an approval: set before sending, so a resolve that beats the reply is still "mine". */
export interface Mine {
  decision: "allow" | "deny";
  scope?: string | undefined;
  /** Core passed it to the phone: the phone's answer is this app's too. */
  phone?: boolean | undefined;
}

interface FlowStore {
  flows: Record<string, ApprovalFlow>;
  mine: Record<string, Mine>;
  /** Questions: the answer this app sent, by question id (set before sending). */
  answers: Record<string, string>;
  /** A talker's open question the user answered by typing in its chat here. */
  typed: Record<string, string>;
  /** Questions this app is answering right now. */
  asking: Record<string, true>;
  /** Questions someone else answered first (`stale`). */
  lost: Record<string, true>;
  /** Questions whose answer didn't go. */
  questionFailed: Record<string, true>;
  pin?: PinStatus | undefined;
  /** When the PIN status was last read (this app's clock); a newer approval reads it again. */
  pinAt: number;
  pinLoading: boolean;
}

const IDLE: ApprovalFlow = { phase: "idle" };

// One flow store per app store (so per link): nothing leaks between links, tests or reconnects.
const stores = new WeakMap<StoreApi<AppStore>, StoreApi<FlowStore>>();
function flowStore(app: StoreApi<AppStore>): StoreApi<FlowStore> {
  let s = stores.get(app);
  if (!s) {
    s = createStore<FlowStore>()(() => ({ flows: {}, mine: {}, answers: {}, typed: {}, asking: {}, lost: {}, questionFailed: {}, pinAt: 0, pinLoading: false }));
    stores.set(app, s);
    pruneWith(app, s);
  }
  return s;
}

const without = <T,>(rec: Record<string, T>, id: string): Record<string, T> => {
  if (!(id in rec)) return rec;
  return Object.fromEntries(Object.entries(rec).filter(([k]) => k !== id));
};

/** Drop what the flow store holds for ids the app store no longer knows (it caps its slices). */
function pruneWith(app: StoreApi<AppStore>, flows: StoreApi<FlowStore>) {
  let last = app.getState().data;
  app.subscribe(({ data }) => {
    if (data.resolved === last.resolved && data.answered === last.answered) return;
    last = data;
    const keepAp = (id: string) => id in data.approvals || id in data.resolved;
    const keepQ = (id: string) => id in data.questions || id in data.answered;
    const filter = <T,>(rec: Record<string, T>, keep: (id: string) => boolean) => {
      const ks = Object.keys(rec);
      return ks.every(keep) ? rec : Object.fromEntries(ks.filter(keep).map((k) => [k, rec[k] as T]));
    };
    const s = flows.getState();
    flows.setState({
      flows: filter(s.flows, keepAp),
      mine: filter(s.mine, keepAp),
      answers: filter(s.answers, keepQ),
      typed: filter(s.typed, keepQ),
      lost: filter(s.lost, keepQ),
      questionFailed: filter(s.questionFailed, keepQ),
    });
  });
}

const codeOf = (e: unknown): string => (e instanceof CoreError ? e.code : "unknown");
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : "");

function useFlows(): StoreApi<FlowStore> {
  return flowStore(useServices().app);
}

/** One approval's flow (idle until something is sent). */
export function useApprovalFlow(id: string): ApprovalFlow {
  return useStore(useFlows(), (s) => s.flows[id] ?? IDLE);
}

async function readPin(link: CoreLink, store: StoreApi<FlowStore>): Promise<PinStatus | undefined> {
  store.setState({ pinLoading: true });
  try {
    const pin = await link.call("recovery_pin.status", {});
    store.setState({ pin, pinAt: Date.now(), pinLoading: false });
    return pin;
  } catch {
    store.setState({ pinLoading: false });
    return undefined;
  }
}

/**
 * The recovery PIN's state, read when an approval shows that is newer than the last read (a phone
 * may have enrolled since), and again after a failed read. Undefined until known.
 */
export function usePinStatus(seenAt = 0): PinStatus | undefined {
  const { link } = useServices();
  const store = useFlows();
  const pin = useStore(store, (s) => s.pin);
  useEffect(() => {
    const s = store.getState();
    if (!link || s.pinLoading || (s.pin && s.pinAt >= seenAt)) return;
    void readPin(link, store);
  }, [link, store, seenAt]);
  return pin;
}

/** A phone holds approval keys: Approve will be confirmed there with a fingerprint. */
export const phoneCanSign = (pin: PinStatus | undefined): boolean => (pin?.approval_phones.length ?? 0) > 0 || pin?.usable === false;

export interface ApprovalActions {
  /** Approve with a scope. Resolves "sheet" when the approval sheet should open. */
  approve: (scope: string) => Promise<"sheet" | undefined>;
  deny: (note: string) => Promise<"sheet" | undefined>;
  /** Send the last answer again (the Try again fix). */
  retry: () => Promise<"sheet" | undefined>;
  /** Ask Core again whether it still waits (the Check again fix). */
  refresh: () => Promise<void>;
  /** Approve with the recovery PIN; the caller clears its field right after. */
  approveWithPin: (pin: string) => Promise<void>;
  /** Save a new recovery PIN, then approve with it. */
  setPinAndApprove: (pin: string) => Promise<void>;
}

/** Refusals that mean the answer can never go as it is: the card says so, with its fix. */
const APPLY_FAILED: ReadonlySet<string> = new Set(["workspace_apply_failed", "grant_apply_failed", "security_apply_failed"]);
/** Codes after which the approval may be gone: Core says how it ended. */
const MAYBE_GONE: ReadonlySet<string> = new Set(["stale", "no_session", "expired"]);
/** approval.status states that end it. */
const FINAL: ReadonlySet<string> = new Set(["allow", "always", "deny", "cancelled", "expired"]);

/** The answers one approval can be given, through Core's real refusals (S06 build notes). */
export function useApprovalActions(a: Pick<Approval, "approval_id" | "session_id">): ApprovalActions {
  const { link, app } = useServices();
  const { show } = useToasts();
  const store = useFlows();
  const id = a.approval_id;
  const session = a.session_id;
  return useMemo(() => {
    const get = (): ApprovalFlow => store.getState().flows[id] ?? IDLE;
    const set = (f: ApprovalFlow) => { store.setState((s) => ({ flows: { ...s.flows, [id]: f } })); };
    const setMine = (m: Mine | undefined) => {
      store.setState((s) => ({ mine: m ? { ...s.mine, [id]: m } : without(s.mine, id) }));
    };
    /** Core already resolved it the way this app answered (it announces before it replies). */
    const wonAlready = (decision: string) => {
      const r = app.getState().data.resolved[id];
      return r !== undefined && r.by === "admin" && (r.decision === decision);
    };
    const resync = async (): Promise<"gone" | "pending" | undefined> => {
      if (!link) return undefined;
      try {
        const st = await link.call("approval.status", { approval_id: id });
        app.getState().applyResult("approval.status", { approval_id: id }, st);
        if (FINAL.has(st.state)) return "gone";
        const list = await link.callRaw("approval.pending", {});
        app.getState().applyResult("approval.pending", {}, list);
        return app.getState().data.approvals[id] ? "pending" : "gone";
      } catch {
        return undefined;
      }
    };

    const respond = async (decision: "allow" | "deny", opts: { scope?: string; note?: string; pin?: string }): Promise<"sheet" | undefined> => {
      if (!link) return undefined;
      const now = get();
      // One answer at a time: a second /y, or a tap while one is on its way, does nothing.
      if (now.phase === "sending" || now.busy) return undefined;
      const scope = opts.scope;
      const withPin = opts.pin !== undefined;
      setMine({ decision, scope: scope ?? "once", phone: store.getState().mine[id]?.phone });
      set(withPin ? { ...now, busy: true, error: undefined } : { phase: "sending", scope, decision, note: opts.note });
      const params = {
        session_id: session,
        approval_id: id,
        decision,
        ...(scope !== undefined ? { scope } : {}),
        ...(opts.note ? { note: opts.note } : {}),
        ...(withPin ? { recovery_pin: opts.pin } : {}),
      };
      try {
        // The PIN goes as a secure call: never queued, recorded or logged (ARCHITECTURE §9).
        const result = await link.call("approval.respond", params, withPin ? { secure: true } : {});
        app.getState().applyResult("approval.respond", params, result);
        set({ phase: "sending", scope, decision });
        // Core announces approval.resolved before it replies, but not for every kind (takeover,
        // inject, proxmox-op, brain tool approvals): if it is still here, Core's list says.
        if (app.getState().data.approvals[id]) {
          try {
            const list = await link.callRaw("approval.pending", {});
            app.getState().applyResult("approval.pending", {}, list);
          } catch {
            // The next connect re-seeds approval.pending.
          }
        }
        return undefined;
      } catch (e) {
        const code = codeOf(e);
        const base = { scope, decision, note: opts.note };
        if (APPLY_FAILED.has(code) || wonAlready(decision)) {
          // Core resolved it with this answer first; the receipt says what happened.
          set({ phase: "sending", ...base });
          return undefined;
        }
        switch (code) {
          case "forwarded_to_phone":
          case "recovery_pin_unavailable":
            setMine({ decision, scope: scope ?? "once", phone: true });
            set({ phase: "phone", ...base });
            void readPin(link, store);
            return "sheet";
          case "no_approver": {
            setMine(undefined);
            const pin = await readPin(link, store);
            // Core's message says whether a PIN is set; the status says it for sure.
            const hasPin = pin ? pin.set && pin.usable : !/no recovery PIN is set/i.test(messageOf(e));
            const locked = pin !== undefined && pin.locked_until > Date.now();
            set(hasPin ? { phase: "pin", ...base, ...(locked ? { error: "locked_out", lockedUntil: pin.locked_until } : {}) } : { phase: "set_pin", ...base });
            return "sheet";
          }
          case "no_recovery_pin":
            setMine(undefined);
            set({ phase: "set_pin", ...base });
            return "sheet";
          case "bad_pin":
            setMine(undefined);
            set({ phase: "pin", ...base, error: "bad_pin" });
            return undefined;
          case "locked_out": {
            setMine(undefined);
            const pin = await readPin(link, store);
            set({ phase: "pin", ...base, error: "locked_out", lockedUntil: pin?.locked_until });
            return undefined;
          }
          default: {
            setMine(undefined);
            if (MAYBE_GONE.has(code)) {
              const where = await resync();
              if (where === "gone") {
                if (!app.getState().data.resolved[id]) show(words.gone);
                set(IDLE);
                return undefined;
              }
            }
            // Still waiting: say why it didn't go, with its fix. The sheet keeps its phase.
            set(withPin ? { ...get(), busy: false, error: code } : { phase: "failed", ...base, error: code });
            return undefined;
          }
        }
      }
    };

    return {
      approve: (scope) => respond("allow", { scope }),
      deny: (note) => respond("deny", { note }),
      retry: () => {
        const f = get();
        set({ ...f, phase: "idle", error: undefined });
        return f.decision === "deny" ? respond("deny", { note: f.note ?? "" }) : respond("allow", { scope: f.scope ?? "once" });
      },
      refresh: async () => {
        const where = await resync();
        if (where === "gone" && !app.getState().data.resolved[id]) show(words.gone);
        if (where !== undefined) set(IDLE);
      },
      approveWithPin: async (pin) => {
        await respond("allow", { scope: get().scope ?? "once", pin });
      },
      setPinAndApprove: async (pin) => {
        if (!link || get().busy) return;
        set({ ...get(), busy: true, error: undefined });
        let result: ResultOf<"recovery_pin.set">;
        try {
          result = await link.call("recovery_pin.set", { pin }, { secure: true });
        } catch (e) {
          const code = codeOf(e);
          if (code === "bad_request") {
            // A PIN is already set (Core wants the current one to change it): use it instead.
            const status = await readPin(link, store);
            if (status?.set) {
              set({ ...get(), phase: "pin", busy: false, error: "pin_exists" });
              return;
            }
          }
          set({ ...get(), busy: false, error: code });
          return;
        }
        if (result.needs_approval === true && result.applied !== true) {
          // Host control is exposed: saving the PIN is itself an approval (X5). Not saved yet.
          set({ ...get(), busy: false, error: "pin_waits" });
          return;
        }
        store.setState((s) => ({ pin: s.pin ? { ...s.pin, set: true } : s.pin }));
        set({ ...get(), phase: "pin", busy: false });
        await respond("allow", { scope: get().scope ?? "once", pin });
      },
    };
  }, [link, app, show, store, id, session]);
}

/** What this app answered for an approval, if it did. */
export function useMine(id: string): Mine | undefined {
  return useStore(useFlows(), (s) => s.mine[id]);
}

export interface QuestionState {
  busy: boolean;
  failed: boolean;
  answer: (text: string) => void;
}

/** Answers a question once; the card waits for question.resolved (the first answer wins). */
export function useAnswerQuestion(id: string): QuestionState {
  const { link, app } = useServices();
  const store = useFlows();
  const busy = useStore(store, (s) => s.asking[id] === true || s.answers[id] !== undefined || s.lost[id] === true);
  const failed = useStore(store, (s) => s.questionFailed[id] === true);
  const answer = useMemo(
    () => (text: string) => {
      if (!link || store.getState().asking[id]) return;
      // Recorded before sending: Core closes the question before it replies (closeQuestions).
      store.setState((s) => ({ asking: { ...s.asking, [id]: true }, answers: { ...s.answers, [id]: text }, questionFailed: without(s.questionFailed, id) }));
      link.call("question.answer", { question_id: id, answer: text }).then(
        () => { store.setState((s) => ({ asking: without(s.asking, id) })); },
        (e: unknown) => {
          if (codeOf(e) === "stale") {
            // Someone else's answer won, or the question was replaced or is gone: Core's list says.
            store.setState((s) => ({ asking: without(s.asking, id), answers: without(s.answers, id), lost: { ...s.lost, [id]: true } }));
            link.callRaw("question.list", {}).then((r) => { app.getState().applyResult("question.list", {}, r); }, () => undefined);
          } else {
            store.setState((s) => ({ asking: without(s.asking, id), answers: without(s.answers, id), questionFailed: { ...s.questionFailed, [id]: true } }));
          }
        },
      );
    },
    [link, app, store, id],
  );
  return { busy, failed, answer };
}

/**
 * Typing in a chat answers its talker's open question (Core's queueTalkerUserMessage closes it).
 * The composer calls this with what it sent, so the receipt says "Answered · <your words>".
 */
export function useNoteTyped(cards: readonly ChatCard[]): (text: string) => void {
  const store = useFlows();
  return useCallback(
    (text: string) => {
      const open = cards.filter((c): c is Extract<ChatCard, { kind: "question" }> => c.kind === "question" && !c.question.job_id);
      if (open.length === 0) return;
      store.setState((s) => ({ typed: { ...s.typed, ...Object.fromEntries(open.map((c) => [c.question.question_id, text])) } }));
    },
    [cards, store],
  );
}

/** A card a chat shows. Keys are shared by a ghost, its card and its receipt, so each fills in place. */
export type ChatCard =
  | { kind: "approval"; key: string; at: number; afterSeq?: number | undefined; approval: Approval }
  | { kind: "ghost-approval"; key: string; at: number; afterSeq?: number | undefined; action: Action }
  | { kind: "approval-receipt"; key: string; at: number; afterSeq?: number | undefined; resolved: Resolved; mine: Mine | undefined }
  | { kind: "rules-receipt"; key: string; at: number; afterSeq?: number | undefined; action: Action }
  | { kind: "question"; key: string; at: number; afterSeq?: number | undefined; question: Question }
  | { kind: "ghost-question"; key: string; at: number; afterSeq?: number | undefined; job: Job }
  /** A coding agent's permission whose job has no card in the loaded thread (S07). */
  | { kind: "job"; key: string; at: number; afterSeq?: number | undefined; job: Job }
  | {
      kind: "question-receipt";
      key: string;
      at: number;
      afterSeq?: number | undefined;
      answered: Answered;
      /** here: this app answered (`answer`); elsewhere: another client did; done: closed, origin unknown. */
      how: "here" | "elsewhere" | "done";
      answer?: string | undefined;
    };

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const MOVED_ON: ReadonlySet<string> = new Set(["authorized", "queued", "executing", "completed", "failed", "uncertain"]);
/** Core's policy layers (and authorization scopes) that mean your rules allowed it, no approval needed. */
const BY_RULES: ReadonlySet<string> = new Set(["standing_grant", "allow", "standing", "existing"]);
/** A ghost waits this long for its approval; after that the approval isn't coming (missed offline). */
const GHOST_MAX_MS = 2 * 60_000;

export interface ChatScope {
  sid: string | undefined;
  botId: string;
  /** The executive's chat also holds asks with no chat (standing orders, security, installs). */
  isExec: boolean;
  /** The jobs that have a card in the loaded thread (S07 `bindJobs`). */
  carded?: ReadonlySet<string>;
}

interface CardInputs {
  approvals: Record<string, Approval>;
  resolved: Record<string, Resolved>;
  questions: Record<string, Question>;
  answered: Record<string, Answered>;
  actions: Record<string, Action>;
  jobs: Record<string, Job>;
  mine: Record<string, Mine>;
  answers: Record<string, string>;
  typed: Record<string, string>;
  lost: Record<string, true>;
  now: number;
}

/** The cards for one chat, in the order this app first saw them (pure, for tests and the hook). */
export function chatCards(scope: ChatScope, d: CardInputs): ChatCard[] {
  const { sid, botId, isExec } = scope;
  if (sid === undefined) return [];
  const here = (session: string, opts: { chat?: string | undefined; bot?: string | undefined } = {}) =>
    session === sid || (session === "" && isExec) || (opts.chat !== undefined && opts.chat === sid) || (opts.bot !== undefined && opts.bot === botId);
  const out: ChatCard[] = [];
  const actionFor = new Map<string, Action>();
  for (const act of Object.values(d.actions)) if (act.approval_id) actionFor.set(act.approval_id, act);
  const liveApprovals = Object.values(d.approvals).filter((a) => approvalLive(a, d.now));

  for (const a of liveApprovals) {
    if (!here(a.session_id, { chat: a.chat_session_id, bot: a.card?.bot_id })) continue;
    out.push({ kind: "approval", key: `ap:${a.approval_id}`, at: actionFor.get(a.approval_id)?.firstSeen ?? a.seenAt, afterSeq: a.afterSeq, approval: a });
  }
  for (const r of Object.values(d.resolved)) {
    const mine = d.mine[r.approval_id];
    // A receipt only for an ask this app showed or answered (never a bare id from the past).
    if (!here(r.session_id, { chat: r.chat_session_id, bot: r.bot_id }) || (r.question === "" && !mine)) continue;
    out.push({ kind: "approval-receipt", key: `ap:${r.approval_id}`, at: actionFor.get(r.approval_id)?.firstSeen ?? r.seenAt, afterSeq: r.afterSeq, resolved: r, mine });
  }
  for (const act of Object.values(d.actions)) {
    const ap = act.approval_id;
    if (!ap || !here(act.session_id, { bot: str(act.bot_id) }) || d.approvals[ap] || d.resolved[ap]) continue;
    if (act.status === "awaiting_approval") {
      if (d.now - act.seenAt <= GHOST_MAX_MS) out.push({ kind: "ghost-approval", key: `ap:${ap}`, at: act.firstSeen, action: act });
    } else if (act.wasAwaiting && MOVED_ON.has(act.status) && (BY_RULES.has(str(act.decision_source) ?? "") || BY_RULES.has(str(act.authorization_scope) ?? ""))) {
      out.push({ kind: "rules-receipt", key: `ap:${ap}`, at: act.firstSeen, action: act });
    }
  }

  const jobsHere = new Set(Object.values(d.jobs).filter((j) => here(j.session_id, { bot: str(j.bot_id) })).map((j) => j.id));
  const qHere = (session: string, job?: string) => here(session) || (job !== undefined && jobsHere.has(job));
  const questionCards: ChatCard[] = [];
  const askedLive = new Set<string>();
  for (const q of Object.values(d.questions)) {
    if (q.job_id) askedLive.add(q.job_id);
    if (!qHere(q.session_id, q.job_id)) continue;
    questionCards.push({ kind: "question", key: `q:${q.question_id}`, at: q.seenAt, afterSeq: q.afterSeq, question: q });
  }
  for (const done of Object.values(d.answered)) {
    if (!qHere(done.session_id, done.job_id)) continue;
    const id = done.question_id;
    const answer = d.answers[id] ?? d.typed[id];
    const base = { kind: "question-receipt" as const, key: `q:${id}`, at: done.seenAt, afterSeq: done.afterSeq, answered: done };
    if (answer !== undefined) questionCards.push({ ...base, how: "here", answer });
    else if (done.question === "" || done.reason !== "answered") continue;
    // A job's question closes "answered" only when its job moves on: another client answered it.
    else if (d.lost[id] || done.job_id) questionCards.push({ ...base, how: "elsewhere" });
    else questionCards.push({ ...base, how: "done" });
  }
  const waitingOnApproval = new Set(liveApprovals.map((a) => a.job_id).filter((j): j is string => j !== undefined));
  for (const j of Object.values(d.jobs)) {
    if (j.state !== "needs_input" || !jobsHere.has(j.id) || askedLive.has(j.id)) continue;
    // A coding agent's permission is answered on its job card (S07), not as a question; with no
    // card in the loaded thread (its call is older than the page), it gets one here.
    if (j.permission !== undefined) {
      if (!scope.carded?.has(j.id)) out.push({ kind: "job", key: `job:${j.id}`, at: j.since, job: j });
      continue;
    }
    // A job also waits in needs_input on its worker's approval (syncJobApprovalWait): no question comes.
    if (j.waiting_for_approval !== undefined || waitingOnApproval.has(j.id)) continue;
    questionCards.push({ kind: "ghost-question", key: `q:job:${j.id}`, at: j.since, job: j });
  }
  // A job's card fills in place (ghost → question → receipt): the newest card of each job takes
  // the job's key, the rest keep their own.
  const newest = new Map<string, ChatCard>();
  const jobOf = (c: ChatCard) => (c.kind === "question" ? c.question.job_id : c.kind === "question-receipt" ? c.answered.job_id : c.kind === "ghost-question" ? c.job.id : undefined);
  const rank = (c: ChatCard) => (c.kind === "question-receipt" ? 0 : 1);
  for (const c of questionCards) {
    const j = jobOf(c);
    if (!j) continue;
    const best = newest.get(j);
    if (!best || rank(c) > rank(best) || (rank(c) === rank(best) && c.at >= best.at)) newest.set(j, c);
  }
  for (const [j, c] of newest) c.key = `q:job:${j}`;
  out.push(...questionCards);
  return out.sort((x, y) => x.at - y.at);
}

/** The cards one chat shows. */
export function useChatCards(scope: ChatScope): ChatCard[] {
  const store = useFlows();
  const approvals = useAppData((d) => d.approvals);
  const resolved = useAppData((d) => d.resolved);
  const questions = useAppData((d) => d.questions);
  const answered = useAppData((d) => d.answered);
  const actions = useAppData((d) => d.actions);
  const jobs = useAppData((d) => d.jobs);
  const mine = useStore(store, (s) => s.mine);
  const answers = useStore(store, (s) => s.answers);
  const typed = useStore(store, (s) => s.typed);
  const lost = useStore(store, (s) => s.lost);
  const now = useMinuteNow();
  const { sid, botId, isExec, carded } = scope;
  return useMemo(
    () => chatCards({ sid, botId, isExec, ...(carded ? { carded } : {}) }, { approvals, resolved, questions, answered, actions, jobs, mine, answers, typed, lost, now }),
    [sid, botId, isExec, carded, approvals, resolved, questions, answered, actions, jobs, mine, answers, typed, lost, now],
  );
}

/** The newest live approval in a chat (for `/y` and `/n`). */
export function newestApproval(cards: readonly ChatCard[]): Approval | undefined {
  let best: Approval | undefined;
  for (const c of cards) if (c.kind === "approval" && (!best || c.approval.seenAt >= best.seenAt)) best = c.approval;
  return best;
}

/** One approval by id, live or not (the sheet). */
export function useApproval(id: string | undefined): Approval | undefined {
  return useAppData((d) => (id ? d.approvals[id] : undefined));
}

/** `/y` and `/n` (S06): approve or deny the newest live approval in this chat, through the same
 * flow as its buttons. `/y` approves with the first scope Core offers (`once` when it offers it).
 * `undefined` while the chat has none. `onSheet` opens the approval sheet when approving needs
 * more than a tap. */
export interface YesNo { yes: () => void; no: () => void }
export function useYesNo(cards: readonly ChatCard[], onSheet: (approvalId: string) => void): YesNo | undefined {
  const newest = newestApproval(cards);
  const actions = useApprovalActions({ approval_id: newest?.approval_id ?? "", session_id: newest?.session_id ?? "" });
  const scope = newest ? (offeredScopes(newest)[0] ?? "once") : "once";
  return useMemo(() => {
    if (!newest) return undefined;
    const id = newest.approval_id;
    const go = (p: Promise<"sheet" | undefined>) => { void p.then((r) => { if (r === "sheet") onSheet(id); }); };
    return { yes: () => { go(actions.approve(scope)); }, no: () => { go(actions.deny("")); } };
  }, [newest, actions, onSheet, scope]);
}
