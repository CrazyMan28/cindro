/**
 * The approval sheet (S06): `?approval=<id>`, so Back closes it. It opens when Approve needs
 * more than a tap: Core passed the ask to a phone ("Confirm on your phone"), or no phone can
 * approve and the recovery PIN must (Use recovery PIN), or there is no PIN yet (Set a recovery
 * PIN, in place). The PIN lives only in a SecureField: taken once at send, then cleared.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { cards } from "../../copy/strings";
import { clock } from "../../cards/approvalWords";
import { growFrom as GROW, motion } from "../../design/motion";
import { PIN_PATTERN } from "../../protocol/contractA/methods/approvals";
import { type ApprovalFlow, useApproval, useApprovalActions, useApprovalFlow } from "../../services/approvals";
import { useMinuteNow } from "../../services/home";
import { useDialog } from "../../shell/dialog";
import { LayerPortal } from "../../shell/LayerPortal";
import { useUrlLayer } from "../../shell/urlLayer";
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
  const from = useRef<HTMLElement>(null);
  const pin = useRef<SecureFieldHandle>(null);
  const first = useRef<SecureFieldHandle>(null);
  const again = useRef<SecureFieldHandle>(null);
  const approve = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const actions = useApprovalActions(approval);
  const now = useMinuteNow();
  const [a, setA] = useState<SecureShape>(EMPTY);
  const [b, setB] = useState<SecureShape>(EMPTY);
  const [same, setSame] = useState(false);
  const onKeyDown = useDialog({
    ref,
    from,
    onClose,
    initial: () => {
      if (flow.phase === "pin" || flow.phase === "set_pin") {
        const el = ref.current?.querySelector<HTMLElement>("input");
        return el ?? null;
      }
      return approve.current ?? closeButton.current;
    },
  });

  const onFirst = useCallback((sh: SecureShape) => { setA(sh); setSame(first.current?.sameAs(again.current) ?? false); }, []);
  const onAgain = useCallback((sh: SecureShape) => { setB(sh); setSame(first.current?.sameAs(again.current) ?? false); }, []);

  const busy = flow.busy === true;
  const locked = flow.error === "locked_out" && (flow.lockedUntil ?? 0) > now;
  const title = flow.phase === "phone" ? t.phone : flow.phase === "pin" ? t.pin : t.setPin;
  const left = approval.expiresAt !== undefined ? Math.max(0, Math.ceil((approval.expiresAt - now) / MINUTE)) : undefined;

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

  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? s.sheetBottom : s.sheet}
        initial={GROW}
        animate={{ opacity: 1, scale: 1 }}
        exit={GROW}
        transition={motion.card}
        onKeyDown={onKeyDown}
      >
        <div className={s.head}>
          <h2 id={id} className={s.title}>{title}</h2>
          <button ref={closeButton} type="button" className={s.close} aria-label={t.close} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <p className={s.ask}>{approval.question}</p>
        {flow.phase === "phone" && <p className={s.body}>{t.phoneBody}</p>}
        {flow.phase === "pin" && (
          <>
            <p className={s.body}>{t.pinBody}</p>
            <SecureField ref={pin} label={t.pinLabel} numeric disabled={busy || locked} />
            {flow.error === "bad_pin" && !busy && <p role="alert" className={s.error}>{t.wrongPin}</p>}
            {locked && flow.lockedUntil !== undefined && <p role="alert" className={s.error}>{t.locked(clock(flow.lockedUntil))}</p>}
            <div className={s.actions}>
              <button ref={approve} type="button" className={s.primary} disabled={busy || locked} onClick={sendPin}>{cards.approval.approve}</button>
            </div>
          </>
        )}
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
        {left !== undefined && <p className={s.expires}>{t.expires(`${String(left)} min`)}</p>}
      </m.div>
    </>
  );
}
