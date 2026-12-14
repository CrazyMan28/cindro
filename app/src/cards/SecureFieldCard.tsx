/**
 * A vault card (S11, P.secure-key-cards, BRIEF §6.8): a lock, one masked field, "Goes straight to
 * Cindro's vault. I never see it." The key lives only in the SecureField: Save hands the field
 * itself to `onSave`, which takes the value once and clears it. Save turns into a check.
 */
import { motion as m } from "motion/react";
import { useCallback, useId, useRef, useState } from "react";
import { setup } from "../copy/strings";
import { growFrom, motion, reduced } from "../design/motion";
import type { KeySave } from "../services/onboarding";
import { useReducedMotion } from "../shell/useReducedMotion";
import { ReceiptPill } from "../ui/ReceiptPill";
import { SecureField, type SecureFieldHandle, type SecureShape } from "../ui/SecureField";
import * as s from "./SetupCard/setup.css";

export function SecureFieldCard({ label, state, onSave }: { label: string; state: KeySave; onSave: (field: SecureFieldHandle | null) => void }) {
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const onShape = useCallback((sh: SecureShape) => { setFilled(sh.length > 0); }, []);
  const headId = useId();
  const still = useReducedMotion();
  const busy = state.step === "saving";
  return (
    <section className={s.card} aria-labelledby={headId} aria-busy={busy}>
      <header className={s.head}>
        <span className={s.lock} aria-hidden="true">🔒</span>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{setup.keyTitle(label)}</h3>
          <p className={s.why}>{setup.vaultLine}</p>
        </div>
      </header>
      <SecureField ref={field} label={setup.keyLabel(label)} disabled={busy} onShape={onShape} />
      {state.step === "failed" && <p role="alert" className={s.error}>{state.error}</p>}
      <div className={s.actions}>
        {state.step === "saved" && !filled ? (
          <m.div role="status" aria-label={setup.saved(label)} className={s.pill} initial={still ? { opacity: 0 } : growFrom} animate={{ opacity: 1, scale: 1 }} transition={reduced(motion.land, still)}>
            <ReceiptPill tone="done" parts={[setup.saved(label)]} />
          </m.div>
        ) : (
          <button type="button" className={s.main} disabled={busy || !filled} onClick={() => { onSave(field.current); }}>
            {busy ? setup.saving : setup.save}
          </button>
        )}
      </div>
    </section>
  );
}
