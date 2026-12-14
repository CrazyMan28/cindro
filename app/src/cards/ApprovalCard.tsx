/**
 * An approval (S06, DESIGN §5): who wants to do what, why, the risk, and what approving does, in
 * plain words. The technical detail (tool, target, rules, the command or diff) shows only in
 * Detailed; Simple never shows ids or JSON. Pure: props in, handlers out; the flow lives in
 * services/approvals.ts.
 */
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { cards } from "../copy/strings";
import { NOTE_MAX } from "../protocol/contractA/methods/approvals";
import type { ApprovalFlow } from "../services/approvals";
import type { Approval } from "../store/ingest";
import { approveLine, offeredScopes, riskLevel, type Scope } from "./approvalWords";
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
  face?: ReactNode;
}

/** The counter shows once a note gets this close to the limit. */
const COUNT_FROM = NOTE_MAX - 500;
const t = cards.approval;

export function ApprovalCard({ approval, botName, detail, flow, phoneHasKeys, onApprove, onDeny, face }: ApprovalCardProps) {
  const scopes = offeredScopes(approval);
  const [scope, setScope] = useState<Scope | undefined>(undefined);
  const picked: Scope = scopes.find((k) => k === scope) ?? scopes[0] ?? "once";
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState("");
  const noteId = useId();
  const card = approval.card;
  const risk = riskLevel(card?.risk ?? approval.risk);
  const busy = flow.phase === "sending" || flow.busy === true;
  const tooLong = note.length > NOTE_MAX;

  const onScopeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = scopes[(scopes.indexOf(picked) + step + scopes.length) % scopes.length];
    if (next === undefined) return;
    setScope(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-scope="${next}"]`)?.focus();
  };

  return (
    <article className={s.approval} aria-label={t.wants(botName)}>
      <header className={s.askHead}>
        {face}
        <span className={s.askWho}>{t.wants(botName)}</span>
        {risk && <span className={s.risk} data-risk={risk}>{t.risk[risk]}</span>}
      </header>
      <p className={s.askQuestion}>{approval.question}</p>
      {card?.why && (
        <p className={s.askLine}>
          <span className={s.askLabel}>{t.why}</span> {card.why}
        </p>
      )}
      <p className={s.askLine}>
        <span className={s.askLabel}>{t.ifApprove}</span> {approveLine(approval, botName)}
      </p>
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
          <textarea id={noteId} className={s.note} value={note} rows={3} disabled={busy} onChange={(e) => { setNote(e.target.value); }} />
          {note.length > COUNT_FROM && <span className={tooLong ? s.countBad : s.count}>{t.count(note.length, NOTE_MAX)}</span>}
          <div className={s.askActions}>
            <button type="button" className={s.quiet} disabled={busy} onClick={() => { setDenying(false); }}>{t.keep}</button>
            <button type="button" className={s.deny} disabled={busy || tooLong} onClick={() => { onDeny(note.trim()); }}>{t.deny}</button>
          </div>
        </div>
      ) : (
        <div className={s.askActions}>
          <button type="button" className={s.quiet} disabled={busy} onClick={() => { setDenying(true); }}>{t.denyOpen}</button>
          {flow.phase === "phone" ? (
            <span role="status" className={s.waiting}>{t.waitingPhone}</span>
          ) : (
            <span className={s.approveStack}>
              <button type="button" className={s.approve} disabled={busy} onClick={() => { onApprove(picked); }}>{t.approve}</button>
              {phoneHasKeys && <span className={s.footnote}>{t.phoneSigns}</span>}
            </span>
          )}
        </div>
      )}
      {flow.phase === "failed" && <p role="alert" className={s.askFailed}>{cards.failed}</p>}
    </article>
  );
}
