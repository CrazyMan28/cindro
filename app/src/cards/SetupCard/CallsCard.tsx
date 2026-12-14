/**
 * The Turn on phone calls card (P09): the same checklist as Settings › Phone calls, with the
 * Mistral key box in the card, so setting up calling never sends you elsewhere. Core's card apply
 * only records how far setup got, so the card's own controls do the work and Done applies it.
 */
import { motion as m } from "motion/react";
import { useId } from "react";
import { phoneWords as copy, setup } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { CallsSetup } from "../../screens/settings/phone/CallsSetup";
import { useSetupState } from "../../services/phone";
import { useReducedMotion } from "../../shell/useReducedMotion";
import * as s from "./setup.css";

export interface CallsCardProps {
  botName: string;
  botColor?: string | undefined;
  botBody?: string | undefined;
  waiting: boolean;
  busy: boolean;
  error?: string | undefined;
  onDone: () => void;
  onLater: () => void;
}

export function CallsCard(p: CallsCardProps) {
  const headId = useId();
  const still = useReducedMotion();
  const ready = useSetupState().data?.ready === true;
  return (
    <m.section
      className={s.card}
      aria-labelledby={headId}
      aria-busy={p.busy}
      initial={{ opacity: 0, y: still ? 0 : tokens.space.s4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced(motion.land, still)}
    >
      <header className={s.head}>
        <span className={s.faceWrap} data-waiting={!p.waiting && !p.busy}>
          <Face name={p.botName} body={p.botBody ?? "blob"} color={p.botColor ?? tokens.botPalette[0]} state="idle" size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{copy.card.title}</h3>
          <p className={s.why}>{copy.card.why}</p>
        </div>
      </header>
      <CallsSetup />
      {p.error && <p role="alert" className={s.error}>{p.error}</p>}
      {p.waiting ? (
        <span className={s.waiting}>{setup.card.waiting}</span>
      ) : (
        <div className={s.actions}>
          {ready && (
            <button type="button" className={s.main} disabled={p.busy} onClick={p.onDone}>
              {copy.card.done}
            </button>
          )}
          <button type="button" className={s.quiet} disabled={p.busy} onClick={p.onLater}>{setup.later}</button>
        </div>
      )}
    </m.section>
  );
}
