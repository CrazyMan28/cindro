/**
 * A vault card (S11, P.secure-key-cards, BRIEF §6.8): a key icon, one masked field, "Goes straight
 * to Cindro's vault. I never see it." The key lives only in the SecureField: Save hands the field
 * itself to `onSave`, which takes the value once and clears it. A key Core holds for the user's
 * OK says it waits; once saved, the card collapses to a check.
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

/** Lucide's key-round (DESIGN's Vault icon), in the text colour. */
function KeyIcon() {
  return (
    <span className={s.keyBadge} aria-hidden="true">
      <svg className={s.keyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />
        <circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
      </svg>
    </span>
  );
}

export function SecureFieldCard({ label, state, wide = false, onSave }: { label: string; state: KeySave; wide?: boolean; onSave: (field: SecureFieldHandle | null) => void }) {
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const onShape = useCallback((sh: SecureShape) => { setFilled(sh.length > 0); }, []);
  const headId = useId();
  const still = useReducedMotion();
  const busy = state.step === "saving" || state.step === "waiting";
  const saved = state.step === "saved";
  return (
    <section className={wide ? s.cardWide : s.card} aria-labelledby={headId} aria-busy={busy}>
      <header className={s.head}>
        <KeyIcon />
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{saved ? setup.keySaved(label) : setup.keyTitle(label)}</h3>
          <p className={s.why}>{setup.vaultLine}</p>
        </div>
      </header>
      {!saved && <SecureField ref={field} label={setup.keyLabel(label)} placeholder={setup.keyHint} disabled={busy} onShape={onShape} />}
      {state.step === "failed" && <p role="alert" className={s.error}>{state.error}</p>}
      <div className={s.actions}>
        {saved ? (
          <m.div role="status" aria-label={setup.saved(label)} className={s.pill} initial={still ? { opacity: 0 } : growFrom} animate={{ opacity: 1, scale: 1 }} transition={reduced(motion.land, still)}>
            <ReceiptPill tone="done" parts={[setup.saved(label)]} />
          </m.div>
        ) : state.step === "waiting" ? (
          <span className={s.waiting}>{setup.keyWaiting}</span>
        ) : (
          <button type="button" className={s.main} disabled={busy || !filled} onClick={() => { onSave(field.current); }}>
            {state.step === "saving" ? setup.saving : setup.save}
          </button>
        )}
      </div>
    </section>
  );
}
