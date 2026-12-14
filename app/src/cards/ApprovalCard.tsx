/**
 * An approval (S06, DESIGN §5): who wants to do what, why, the risk, and what approving does, in
 * plain words. The technical detail (tool, target, rules, the command or diff) shows only in
 * Detailed; Simple never shows ids or JSON. Approve is hold-to-approve (BRIEF §4, 600 ms ring).
 * Pure: props in, handlers out; the flow lives in services/approvals.ts.
 */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cards } from "../copy/strings";
import { prefersReducedMotion } from "../design/reducedMotion";
import { NOTE_MAX } from "../protocol/contractA/methods/approvals";
import type { ApprovalFlow } from "../services/approvals";
import type { Approval } from "../store/ingest";
import { HoldButton } from "../ui/HoldButton";
import { approveLine, isStandingOrder, offeredScopes, plainQuestion, refusal, type RefusalFix, riskLevel, type Scope } from "./approvalWords";
import * as s from "./cards.css";

export interface ApprovalCardProps {
  approval: Approval;
  botName: string;
  detail: "simple" | "detailed";
  flow: ApprovalFlow;
  /** A phone holds approval keys: it will ask for a fingerprint. */
  phoneHasKeys: boolean;
  onApprove: (scope: string) => void;
  onDeny: (note: string) => void;
  /** A refusal's one fix: send again, approve once, check again, or pair a phone. */
  onFix?: (fix: RefusalFix) => void;
  face?: ReactNode;
}

/** The counter shows once a note gets this close to the limit. */
const COUNT_FROM = NOTE_MAX - 500;
const t = cards.approval;
const FIX_LABEL: Record<RefusalFix, string | undefined> = {
  retry: cards.refused.retry,
  once: t.approveOnce,
  refresh: cards.refused.refresh,
  pair: cards.refused.pair,
  none: undefined,
};

export function ApprovalCard({ approval, botName, detail, flow, phoneHasKeys, onApprove, onDeny, onFix, face }: ApprovalCardProps) {
  const scopes = offeredScopes(approval);
  const [scope, setScope] = useState<Scope | undefined>(undefined);
  const picked: Scope = scopes.find((k) => k === scope) ?? scopes[0] ?? "once";
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState("");
  const noteId = useId();
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const denyOpen = useRef<HTMLButtonElement>(null);
  const article = useRef<HTMLElement>(null);
  const reopened = useRef(false);
  const card = approval.card;
  const risk = riskLevel(card?.risk ?? approval.risk);
  // Core took the answer: the actions become "Sent" until Core resolves it (BRIEF §4).
  const taken = flow.phase === "sending" && approval.sent !== undefined;
  const busy = flow.phase === "sending" || flow.busy === true;
  const over = note.length - NOTE_MAX;
  const standing = isStandingOrder(approval);
  const preview = approveLine(approval, botName);
  const failed = flow.phase === "failed" ? refusal(flow.error ?? "unknown") : undefined;
  const fixLabel = failed ? FIX_LABEL[failed.fix] : undefined;

  // Deny… keeps focus: the note takes it and the card scrolls it into view; Keep it gives it back.
  useEffect(() => {
    if (denying) {
      noteRef.current?.focus({ preventScroll: true });
      article.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    } else if (reopened.current) {
      denyOpen.current?.focus();
    }
  }, [denying]);

  const onScopeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = scopes[(scopes.indexOf(picked) + step + scopes.length) % scopes.length];
    if (next === undefined) return;
    setScope(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-scope="${next}"]`)?.focus();
  };

  const needsOk = `${botName} ${t.needsOk}`;
  return (
    <article ref={article} className={s.approval} aria-label={needsOk} data-approval-id={approval.approval_id} tabIndex={-1}>
      <header className={s.askHead}>
        {face}
        <span className={s.askWho}>
          <span className={s.askName}>{botName}</span>
          <span>{t.needsOk}</span>
        </span>
        {risk && <span className={s.risk} data-risk={risk}>{t.risk[risk]}</span>}
      </header>
      {approval.job_title && <p className={s.askFrom}>{cards.question.fromTask(botName, approval.job_title)}</p>}
      <p className={s.askQuestion}>{plainQuestion(approval.question)}</p>
      {card?.why && !standing && (
        <p className={s.askLine}>
          <span className={s.askLabel}>{t.why}</span>{card.why}
        </p>
      )}
      {preview && (
        <p className={s.askLine}>
          <span className={s.askLabel}>{t.ifApprove}</span>{preview}
        </p>
      )}
      {card?.safer?.[0] && <p className={s.askSafer}>{t.safer(card.safer[0])}</p>}
      {detail === "detailed" && card && (card.what || card.target || (card.rule_ids?.length ?? 0) > 0 || card.detail?.text) && (
        <section className={s.askDetails} aria-label={t.details}>
          <dl className={s.askFacts}>
            {card.what && (<><dt>{t.tool}</dt><dd className={s.mono}>{card.what}</dd></>)}
            {card.target && (<><dt>{t.target}</dt><dd className={s.mono}>{card.target}</dd></>)}
            {card.rule_ids && card.rule_ids.length > 0 && (<><dt>{t.rules}</dt><dd className={s.mono}>{card.rule_ids.join(", ")}</dd></>)}
          </dl>
          {card.detail?.text && <pre className={s.askCode}>{card.detail.text}</pre>}
        </section>
      )}
      {taken ? (
        <div className={s.askActions} data-actions="">
          <span role="status" className={s.sent} data-approve="">{t.sent}</span>
        </div>
      ) : (
        <>
          {scopes.length > 1 && !denying && (
            <div role="radiogroup" aria-label={t.scopes} className={s.scopes} onKeyDown={onScopeKey}>
              {scopes.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  data-scope={k}
                  aria-checked={k === picked}
                  tabIndex={k === picked ? 0 : -1}
                  className={s.scope}
                  disabled={busy}
                  onClick={() => { setScope(k); }}
                >
                  {t.scope[k]}
                </button>
              ))}
            </div>
          )}
          {denying ? (
            <div className={s.denyBox}>
              <label htmlFor={noteId} className={s.askLabel}>{t.note(botName)}</label>
              <textarea ref={noteRef} id={noteId} className={s.note} value={note} rows={3} disabled={busy} onChange={(e) => { setNote(e.target.value); }} />
              {note.length > COUNT_FROM && (
                <p className={over > 0 ? s.countBad : s.count}>
                  <span>{t.count(note.length, NOTE_MAX)}</span>
                  {over > 0 && <span>{t.overBy(over)}</span>}
                </p>
              )}
              <div className={s.askActions} data-actions="">
                <button type="button" className={s.quiet} disabled={busy} onClick={() => { reopened.current = true; setDenying(false); }}>{t.keep}</button>
                <button type="button" className={s.deny} disabled={busy || over > 0} aria-busy={busy && flow.decision === "deny"} onClick={() => { onDeny(note.trim()); }}>
                  {busy && flow.decision === "deny" ? t.sending : t.deny}
                </button>
              </div>
            </div>
          ) : (
            <div className={s.askActions} data-actions="">
              <button ref={denyOpen} type="button" className={s.quiet} disabled={busy} onClick={() => { setDenying(true); }}>{t.denyOpen}</button>
              <span data-approve="">
                {flow.phase === "phone" ? (
                  <span role="status" className={s.waiting}>{t.waitingPhone}</span>
                ) : busy && flow.decision === "allow" ? (
                  <button type="button" className={s.approve} disabled aria-busy="true">{t.sending}</button>
                ) : (
                  <HoldButton onHold={() => { onApprove(picked); }} disabled={busy}>{t.approve}</HoldButton>
                )}
              </span>
            </div>
          )}
          {phoneHasKeys && flow.phase !== "phone" && !denying && <p className={s.footnote}>{t.phoneSigns}</p>}
        </>
      )}
      {failed && (
        <div role="alert" className={s.askFailed}>
          <span>{failed.text}</span>
          {fixLabel && onFix && (
            <button type="button" className={s.fixLink} onClick={() => { onFix(failed.fix); }}>{fixLabel}</button>
          )}
        </div>
      )}
    </article>
  );
}
