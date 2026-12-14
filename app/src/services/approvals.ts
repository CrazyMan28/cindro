/**
 * S06 approvals and questions (PLAN S06 build notes). The approve flow lives here, keyed by
 * approval id; the card only shows it. Nothing is optimistic: a card changes only when Core says
 * so (`approval.resolved`, `question.resolved`, or `approval.status` after a `stale`). This file
 * also remembers which ids this app answered (for "Approved once · 10:42" against "Answered on
 * another device") and picks the cards a chat shows after its rows.
 */
import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { CoreError } from "../protocol/contractA/errors";
import type { ResultOf } from "../protocol/contractA/registry";
import type { Action, Answered, AppStore, Approval, Job, Question, Resolved } from "../store/ingest";
import { approvalLive } from "../store/ingest";
import { useMinuteNow } from "./home";
import { useAppData, useServices } from "./services";

export type PinStatus = ResultOf<"recovery_pin.status">;

/** Where one approval's answer stands, as this app sees it. */
export interface ApprovalFlow {
  /**
   * idle: nothing sent; sending: on its way, or answered and waiting for Core's resolve;
   * phone: Core passed it to a phone; pin / set_pin: the sheet asks for the recovery PIN or a new
   * one; failed: it didn't go (try again).
   */
  phase: "idle" | "sending" | "phone" | "pin" | "set_pin" | "failed";
  scope?: string | undefined;
  /** A PIN answer on its way (the sheet stays on the PIN). */
  busy?: boolean | undefined;
  error?: "bad_pin" | "locked_out" | undefined;
  /** When the PIN unlocks (Core's clock, ms). */
  lockedUntil?: number | undefined;
}

/** What this app itself answered. */
export interface Mine {
  decision: "allow" | "deny";
  scope?: string | undefined;
}

interface FlowStore {
  flows: Record<string, ApprovalFlow>;
  mine: Record<string, Mine>;
  /** Questions: the answer this app sent, by question id. */
  answers: Record<string, string>;
  /** Questions this app is answering right now. */
  asking: Record<string, true>;
  /** Questions someone else answered first (`stale`). */
  lost: Record<string, true>;
  /** Questions whose answer didn't go. */
  questionFailed: Record<string, true>;
  pin?: PinStatus | undefined;
  pinLoading: boolean;
}

const IDLE: ApprovalFlow = { phase: "idle" };

// One flow store per app store (so per link): nothing leaks between links, tests or reconnects.
const stores = new WeakMap<StoreApi<AppStore>, StoreApi<FlowStore>>();
function flowStore(app: StoreApi<AppStore>): StoreApi<FlowStore> {
  let s = stores.get(app);
  if (!s) {
    s = createStore<FlowStore>()(() => ({ flows: {}, mine: {}, answers: {}, asking: {}, lost: {}, questionFailed: {}, pinLoading: false }));
    stores.set(app, s);
  }
  return s;
}

const codeOf = (e: unknown): string => (e instanceof CoreError ? e.code : "unknown");

function useFlows(): StoreApi<FlowStore> {
  return flowStore(useServices().app);
}

/** One approval's flow (idle until something is sent). */
export function useApprovalFlow(id: string): ApprovalFlow {
  return useStore(useFlows(), (s) => s.flows[id] ?? IDLE);
}

/** The recovery PIN's state, read once when the first approval shows; undefined until known. */
export function usePinStatus(): PinStatus | undefined {
  const { link } = useServices();
  const store = useFlows();
  const pin = useStore(store, (s) => s.pin);
  useEffect(() => {
    if (!link || store.getState().pin || store.getState().pinLoading) return;
    store.setState({ pinLoading: true });
    link.call("recovery_pin.status", {}).then(
      (p) => { store.setState({ pin: p, pinLoading: false }); },
      () => { store.setState({ pinLoading: false }); },
    );
  }, [link, store]);
  return pin;
}

/** A phone holds approval keys: Approve will be confirmed there with a fingerprint. */
export const phoneCanSign = (pin: PinStatus | undefined): boolean => (pin?.approval_phones.length ?? 0) > 0 || pin?.usable === false;

export interface ApprovalActions {
  /** Approve with a scope. Resolves "sheet" when the approval sheet should open. */
  approve: (scope: string) => Promise<"sheet" | undefined>;
  deny: (note: string) => Promise<"sheet" | undefined>;
  /** Approve with the recovery PIN; the caller clears its field right after. */
  approveWithPin: (pin: string) => Promise<void>;
  /** Save a new recovery PIN, then approve with it. */
  setPinAndApprove: (pin: string) => Promise<void>;
}

/** The answers one approval can be given, through Core's real refusals (S06 build notes). */
export function useApprovalActions(a: Pick<Approval, "approval_id" | "session_id">): ApprovalActions {
  const { link, app } = useServices();
  const store = useFlows();
  const id = a.approval_id;
  const session = a.session_id;
  return useMemo(() => {
    const get = (): ApprovalFlow => store.getState().flows[id] ?? IDLE;
    const set = (f: ApprovalFlow) => { store.setState((s) => ({ flows: { ...s.flows, [id]: f } })); };
    const loadPin = async (): Promise<PinStatus | undefined> => {
      if (!link) return undefined;
      try {
        const pin = await link.call("recovery_pin.status", {});
        store.setState({ pin });
        return pin;
      } catch {
        return undefined;
      }
    };

    const respond = async (decision: "allow" | "deny", opts: { scope?: string; note?: string; pin?: string }): Promise<"sheet" | undefined> => {
      if (!link) return undefined;
      const scope = opts.scope;
      const withPin = opts.pin !== undefined;
      set(withPin ? { ...get(), busy: true, error: undefined } : { phase: "sending", scope });
      const params = {
        session_id: session,
        approval_id: id,
        decision,
        ...(scope !== undefined ? { scope } : {}),
        ...(opts.note ? { note: opts.note } : {}),
        ...(withPin ? { recovery_pin: opts.pin } : {}),
      };
      try {
        await link.call("approval.respond", params);
        store.setState((s) => ({ mine: { ...s.mine, [id]: { decision, scope } } }));
        // Core answered {}: the card waits for approval.resolved.
        set({ phase: "sending", scope });
        return undefined;
      } catch (e) {
        switch (codeOf(e)) {
          case "forwarded_to_phone":
          case "recovery_pin_unavailable":
            set({ phase: "phone", scope });
            void loadPin();
            return "sheet";
          case "no_approver": {
            const pin = await loadPin();
            const locked = pin !== undefined && pin.locked_until > Date.now();
            if (pin?.set && pin.usable) set({ phase: "pin", scope, ...(locked ? { error: "locked_out", lockedUntil: pin.locked_until } : {}) });
            else set({ phase: "set_pin", scope });
            return "sheet";
          }
          case "independent_authorization_required":
            set({ phase: "set_pin", scope });
            return "sheet";
          case "bad_pin":
            set({ phase: "pin", scope, error: "bad_pin" });
            return undefined;
          case "locked_out": {
            const pin = await loadPin();
            set({ phase: "pin", scope, error: "locked_out", lockedUntil: pin?.locked_until });
            return undefined;
          }
          case "stale":
            // Answered somewhere else first: Core says how it ended, and the store records it.
            try {
              const r = await link.call("approval.status", { approval_id: id });
              app.getState().applyResult("approval.status", { approval_id: id }, r);
            } catch {
              // The next approval.resolved (or a reconnect's approval.pending) settles it.
            }
            set(IDLE);
            return undefined;
          default:
            set(withPin ? { ...get(), busy: false } : { phase: "failed", scope });
            return undefined;
        }
      }
    };

    return {
      approve: (scope) => respond("allow", { scope }),
      deny: (note) => respond("deny", { note }),
      approveWithPin: async (pin) => {
        await respond("allow", { scope: get().scope ?? "once", pin });
      },
      setPinAndApprove: async (pin) => {
        if (!link) return;
        set({ ...get(), busy: true });
        try {
          await link.call("recovery_pin.set", { pin });
        } catch {
          set({ ...get(), busy: false });
          return;
        }
        store.setState((s) => ({ pin: s.pin ? { ...s.pin, set: true } : s.pin }));
        set({ phase: "pin", scope: get().scope, busy: true });
        await respond("allow", { scope: get().scope ?? "once", pin });
      },
    };
  }, [link, app, store, id, session]);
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
  const { link } = useServices();
  const store = useFlows();
  const busy = useStore(store, (s) => s.asking[id] === true || s.answers[id] !== undefined);
  const failed = useStore(store, (s) => s.questionFailed[id] === true);
  const answer = useMemo(
    () => (text: string) => {
      if (!link || store.getState().asking[id]) return;
      const drop = <T,>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== id));
      store.setState((s) => ({ asking: { ...s.asking, [id]: true }, questionFailed: drop(s.questionFailed) }));
      link.call("question.answer", { question_id: id, answer: text }).then(
        () => { store.setState((s) => ({ asking: drop(s.asking), answers: { ...s.answers, [id]: text } })); },
        (e: unknown) => {
          if (codeOf(e) === "stale") store.setState((s) => ({ asking: drop(s.asking), lost: { ...s.lost, [id]: true } }));
          else store.setState((s) => ({ asking: drop(s.asking), questionFailed: { ...s.questionFailed, [id]: true } }));
        },
      );
    },
    [link, store, id],
  );
  return { busy, failed, answer };
}

/** A card a chat shows after its rows. Keys are shared by a ghost, its card and its receipt, so each fills in place. */
export type ChatCard =
  | { kind: "approval"; key: string; at: number; approval: Approval }
  | { kind: "ghost-approval"; key: string; at: number; action: Action }
  | { kind: "approval-receipt"; key: string; at: number; resolved: Resolved; mine: Mine | undefined }
  | { kind: "rules-receipt"; key: string; at: number; action: Action }
  | { kind: "question"; key: string; at: number; question: Question }
  | { kind: "ghost-question"; key: string; at: number; job: Job }
  /** A coding agent's permission whose job has no card in the loaded thread (S07). */
  | { kind: "job"; key: string; at: number; job: Job }
  | { kind: "question-receipt"; key: string; at: number; answered: Answered | undefined; answer: string | undefined };

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const MOVED_ON: ReadonlySet<string> = new Set(["authorized", "queued", "executing", "completed", "failed", "uncertain"]);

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
  lost: Record<string, true>;
  now: number;
}

/** The cards for one chat, in the order this app first saw them (pure, for tests and the hook). */
export function chatCards(scope: ChatScope, d: CardInputs): ChatCard[] {
  const { sid, botId, isExec } = scope;
  if (sid === undefined) return [];
  const here = (session: string, bot?: string) => session === sid || (session === "" && isExec) || (bot !== undefined && bot === botId);
  const out: ChatCard[] = [];
  const actionFor = new Map<string, Action>();
  for (const act of Object.values(d.actions)) if (act.approval_id) actionFor.set(act.approval_id, act);

  for (const a of Object.values(d.approvals)) {
    if (!here(a.session_id, a.card?.bot_id) || !approvalLive(a, d.now)) continue;
    out.push({ kind: "approval", key: `ap:${a.approval_id}`, at: actionFor.get(a.approval_id)?.firstSeen ?? a.seenAt, approval: a });
  }
  for (const r of Object.values(d.resolved)) {
    const mine = d.mine[r.approval_id];
    // A receipt only for an ask this app showed or answered (never a bare id from the past).
    if (!here(r.session_id) || (r.question === "" && !mine)) continue;
    out.push({ kind: "approval-receipt", key: `ap:${r.approval_id}`, at: actionFor.get(r.approval_id)?.firstSeen ?? r.seenAt, resolved: r, mine });
  }
  for (const act of Object.values(d.actions)) {
    const ap = act.approval_id;
    if (!ap || !here(act.session_id, str(act.bot_id)) || d.approvals[ap] || d.resolved[ap]) continue;
    if (act.status === "awaiting_approval") out.push({ kind: "ghost-approval", key: `ap:${ap}`, at: act.firstSeen, action: act });
    else if (act.wasAwaiting && MOVED_ON.has(act.status)) out.push({ kind: "rules-receipt", key: `ap:${ap}`, at: act.firstSeen, action: act });
  }

  const jobsHere = new Set(Object.values(d.jobs).filter((j) => here(j.session_id, str(j.bot_id))).map((j) => j.id));
  const qKey = (questionId: string, job?: string) => (job ? `q:job:${job}` : `q:${questionId}`);
  const asked = new Set<string>();
  for (const q of Object.values(d.questions)) {
    if (q.job_id) asked.add(q.job_id);
    if (!here(q.session_id) && !(q.job_id && jobsHere.has(q.job_id))) continue;
    if (d.lost[q.question_id]) {
      out.push({ kind: "question-receipt", key: qKey(q.question_id, q.job_id), at: q.seenAt, answered: undefined, answer: undefined });
      continue;
    }
    out.push({ kind: "question", key: qKey(q.question_id, q.job_id), at: q.seenAt, question: q });
  }
  for (const done of Object.values(d.answered)) {
    if (done.job_id) asked.add(done.job_id);
    if (!here(done.session_id) && !(done.job_id && jobsHere.has(done.job_id))) continue;
    const answer = d.answers[done.question_id];
    // Only for a question this app showed; "replaced" or "gone" ones just leave.
    if (done.question === "" || (answer === undefined && done.reason !== "answered" && !d.lost[done.question_id])) continue;
    out.push({ kind: "question-receipt", key: qKey(done.question_id, done.job_id), at: done.seenAt, answered: done, answer });
  }
  for (const j of Object.values(d.jobs)) {
    if (j.state !== "needs_input" || !jobsHere.has(j.id) || asked.has(j.id)) continue;
    // A coding agent's permission is answered on its job card (S07), not as a question; with no
    // card in the loaded thread (its call is older than the page), it gets one here.
    if (j.permission !== undefined) {
      if (!scope.carded?.has(j.id)) out.push({ kind: "job", key: `job:${j.id}`, at: j.since, job: j });
      continue;
    }
    out.push({ kind: "ghost-question", key: qKey("", j.id), at: j.since, job: j });
  }
  return out.sort((x, y) => x.at - y.at);
}

/** The cards one chat shows after its rows. */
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
  const lost = useStore(store, (s) => s.lost);
  const now = useMinuteNow();
  const { sid, botId, isExec, carded } = scope;
  return useMemo(
    () => chatCards({ sid, botId, isExec, ...(carded ? { carded } : {}) }, { approvals, resolved, questions, answered, actions, jobs, mine, answers, lost, now }),
    [sid, botId, isExec, carded, approvals, resolved, questions, answered, actions, jobs, mine, answers, lost, now],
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

/** `/y` and `/n` (S06): approve once, or deny, the newest live approval in this chat, through the
 * same flow as its buttons. `undefined` while the chat has none. `onSheet` opens the approval
 * sheet when approving needs more than a tap. */
export interface YesNo { yes: () => void; no: () => void }
export function useYesNo(cards: readonly ChatCard[], onSheet: (approvalId: string) => void): YesNo | undefined {
  const newest = newestApproval(cards);
  const actions = useApprovalActions({ approval_id: newest?.approval_id ?? "", session_id: newest?.session_id ?? "" });
  return useMemo(() => {
    if (!newest) return undefined;
    const id = newest.approval_id;
    const go = (p: Promise<"sheet" | undefined>) => { void p.then((r) => { if (r === "sheet") onSheet(id); }); };
    return { yes: () => { go(actions.approve("once")); }, no: () => { go(actions.deny("")); } };
  }, [newest, actions, onSheet]);
}
