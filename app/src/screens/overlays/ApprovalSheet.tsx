/**
 * The approval sheet (S06): `?approval=<id>`, so Back closes it. It opens when Approve needs
 * more than a tap: Core passed the ask to a phone ("Confirm on your phone"), or no phone can
 * approve and the recovery PIN must (Use recovery PIN), or there is no PIN yet (Set a recovery
 * PIN, in place). The PIN lives only in a SecureField: taken once at send, then cleared. It grows
 * from its card on desktop and rises from the bottom on compact (MOTION §3.6); every refusal in
 * it has its way out, and a lock leaves Deny and Close (BRIEF §4: no dead ends).
 */
import { AnimatePresence, motion as m } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { cards } from "../../copy/strings";
import { clock, refusal } from "../../cards/approvalWords";
import { growFrom as GROW, motion, reduced } from "../../design/motion";
import { PIN_PATTERN } from "../../protocol/contractA/methods/approvals";
import { type ApprovalFlow, useApproval, useApprovalActions, useApprovalFlow } from "../../services/approvals";
import { useMinuteNow } from "../../services/home";
import { useDialog } from "../../shell/dialog";
import { LayerPortal } from "../../shell/LayerPortal";
import { useUrlLayer } from "../../shell/urlLayer";
import { useReducedMotion } from "../../shell/useReducedMotion";
import type { Approval } from "../../store/ingest";
import { SecureField, type SecureFieldHandle, type SecureShape } from "../../ui/SecureField";
import * as s from "./overlays.css";

const t = cards.sheet;
const OPEN_PHASES: ReadonlySet<ApprovalFlow["phase"]> = new Set(["phone", "pin", "set_pin"]);
const PIN_MIN = 6;
const PIN_MAX = 12;
const pinOk = (sh: SecureShape) => sh.digits && sh.length >= PIN_MIN && sh.length <= PIN_MAX;
const EMPTY: SecureShape = { length: 0, digits: true };
const MINUTE = 60_000;
/** The expiry turns amber in its last fifth. */
const LOW_SHARE = 0.2;
/** Sheet errors that are the PIN's own (said beside the field), not a refusal with a fix. */
const PIN_ERRORS: ReadonlySet<string> = new Set(["bad_pin", "locked_out"]);
const RISE = { y: "100%" } as const;

/** The card this sheet is for, so it grows from it and gives focus back to it. */
const cardOf = (id: string): HTMLElement | null => {
  const esc = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/["\\]/g, "\\$&");
  return document.querySelector<HTMLElement>(`article[data-approval-id="${esc}"]`);
};

/** Mounted once in the frame; shows whenever `?approval=` names a live approval that needs it. */
export function ApprovalSheet({ compact }: { compact: boolean }) {
  const layer = useUrlLayer("approval");
  const approval = useApproval(layer.value);
  const flow = useApprovalFlow(layer.value ?? "");
  const open = approval !== undefined && OPEN_PHASES.has(flow.phase);
  // Answered, withdrawn, or nothing more to ask: the sheet steps away by itself.
  const { value, close } = layer;
  useEffect(() => {
    if (value !== undefined && !open) close();
  }, [value, open, close]);
  return (
    <LayerPortal>
      <AnimatePresence>{open && <Sheet key={approval.approval_id} approval={approval} flow={flow} compact={compact} onClose={close} />}</AnimatePresence>
    </LayerPortal>
  );
}

function Sheet({ approval, flow, compact, onClose }: { approval: Approval; flow: ApprovalFlow; compact: boolean; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLElement | null>(null);
  const pin = useRef<SecureFieldHandle>(null);
  const first = useRef<SecureFieldHandle>(null);
  const again = useRef<SecureFieldHandle>(null);
  const approve = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const actions = useApprovalActions(approval);
  const settings = useUrlLayer("sheet");
  const rm = useReducedMotion();
  const now = useMinuteNow();
  const [a, setA] = useState<SecureShape>(EMPTY);
  const [b, setB] = useState<SecureShape>(EMPTY);
  const [same, setSame] = useState(false);
  // Before useDialog's own layout effect: it grows from, and returns focus to, the card.
  useLayoutEffect(() => { from.current = cardOf(approval.approval_id); }, [approval.approval_id]);

  const busy = flow.busy === true;
  const locked = flow.error === "locked_out" && (flow.lockedUntil ?? 0) > now;
  /** The field that should hold focus: the PIN, the new PIN, or none (the phone, a lock). */
  const field = (): HTMLElement | null => {
    if (locked) return null;
    if (flow.phase === "pin" || flow.phase === "set_pin") return ref.current?.querySelector<HTMLElement>("input") ?? null;
    return null;
  };
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => field() ?? closeButton.current });

  // A refusal puts focus back where you fix it: the PIN field after a wrong PIN, the new PIN after
  // a failed save, the PIN field when a set PIN turns out to exist already.
  const error = flow.error;
  const phase = flow.phase;
  useEffect(() => {
    if (busy || error === undefined) return;
    const input = !locked && (phase === "pin" || phase === "set_pin") ? ref.current?.querySelector<HTMLElement>("input") : null;
    (input ?? closeButton.current)?.focus();
  }, [error, phase, busy, locked]);

  const onFirst = useCallback((sh: SecureShape) => { setA(sh); setSame(first.current?.sameAs(again.current) ?? false); }, []);
  const onAgain = useCallback((sh: SecureShape) => { setB(sh); setSame(first.current?.sameAs(again.current) ?? false); }, []);

  const title = flow.phase === "phone" ? t.phone : flow.phase === "pin" ? t.pin : t.setPin;
  const left = approval.expiresAt !== undefined ? Math.max(0, Math.ceil((approval.expiresAt - now) / MINUTE)) : undefined;
  const life = approval.expiresAt !== undefined ? approval.expiresAt - approval.seenAt : 0;
  const share = approval.expiresAt !== undefined && life > 0 ? Math.min(1, Math.max(0, (approval.expiresAt - now) / life)) : undefined;
  const low = share !== undefined && share <= LOW_SHARE;
  const refused = error !== undefined && !PIN_ERRORS.has(error) ? refusal(error) : undefined;

  const sendPin = () => {
    const v = pin.current?.take() ?? "";
    if (!PIN_PATTERN.test(v)) return;
    void actions.approveWithPin(v);
  };
  const savePin = () => {
    const v = first.current?.take() ?? "";
    again.current?.clear();
    setSame(false);
    if (!PIN_PATTERN.test(v)) return;
    void actions.setPinAndApprove(v);
  };
  const deny = () => { void actions.deny(""); };

  const enter = rm ? { opacity: 0 } : compact ? RISE : GROW;
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduced(motion.card, rm)} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? s.sheetBottom : s.sheet}
        initial={enter}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={enter}
        transition={reduced(motion.card, rm)}
        onKeyDown={onKeyDown}
      >
        <div className={s.head}>
          <h2 id={id} className={s.title}>{title}</h2>
          {left !== undefined && (
            <span role="timer" className={low ? s.expiresLow : s.expires}>
              {share !== undefined && (
                // The expiry ring (DESIGN §7): it empties as the ask runs out, amber in its last fifth.
                <svg className={s.ring} viewBox="0 0 16 16" aria-hidden="true">
                  <circle className={s.ringTrack} cx="8" cy="8" r="6" pathLength={100} />
                  <circle className={s.ringFill} cx="8" cy="8" r="6" pathLength={100} strokeDasharray={`${String(share * 100)} 100`} data-left={share.toFixed(3)} />
                </svg>
              )}
              {t.expires(left)}
            </span>
          )}
          <button ref={closeButton} type="button" className={s.close} aria-label={t.close} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <p className={s.ask}>{approval.question}</p>
        {flow.phase === "phone" && <p className={s.body}>{t.phoneBody}</p>}
        {flow.phase === "pin" && (locked && flow.lockedUntil !== undefined ? (
          <>
            <p role="alert" className={s.error}>{t.locked(clock(flow.lockedUntil))}</p>
            {approval.expiresAt !== undefined && approval.expiresAt < flow.lockedUntil && <p className={s.body}>{t.expiresBeforeLock(clock(approval.expiresAt))}</p>}
            <div className={s.actions}>
              <button type="button" className={s.quiet} onClick={onClose}>{t.close}</button>
              <button type="button" className={s.danger} onClick={deny}>{t.deny}</button>
            </div>
          </>
        ) : (
          <>
            <p className={s.body}>{error === "pin_exists" ? cards.refused.pinExists : t.pinBody}</p>
            <SecureField ref={pin} label={t.pinLabel} numeric disabled={busy} invalid={error === "bad_pin" && !busy} />
            {error === "bad_pin" && !busy && <p role="alert" className={s.error}>{t.wrongPin}</p>}
            <div className={s.actions}>
              <button ref={approve} type="button" className={s.primary} disabled={busy} onClick={sendPin}>{cards.approval.approve}</button>
            </div>
          </>
        ))}
        {flow.phase === "set_pin" && (
          <>
            <p className={s.body}>{t.setPinBody}</p>
            <div className={s.fields}>
              <SecureField ref={first} label={t.newPin} numeric disabled={busy} onShape={onFirst} />
              <SecureField ref={again} label={t.again} numeric disabled={busy} onShape={onAgain} />
            </div>
            {pinOk(a) && b.length >= a.length && !same && <p role="alert" className={s.error}>{t.mismatch}</p>}
            <div className={s.actions}>
              <button ref={approve} type="button" className={s.primary} disabled={busy || !pinOk(a) || !pinOk(b) || !same} onClick={savePin}>{t.saveApprove}</button>
            </div>
          </>
        )}
        {refused && error !== "pin_exists" && !busy && (
          <div role="alert" className={s.refused}>
            <span>{refused.text}</span>
            {refused.fix === "pair" && (
              <button type="button" className={s.link} onClick={() => { settings.open("connected"); }}>{cards.refused.pair}</button>
            )}
          </div>
        )}
      </m.div>
    </>
  );
}
