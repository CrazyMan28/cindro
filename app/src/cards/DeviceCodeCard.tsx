/**
 * ChatGPT's device code sign-in (S11, BRIEF §6.6): the code, one "Copy and open", a ring that
 * counts down the 15 minutes, the exact error with one Try again, and a green Signed in pill on
 * success. Pure: the state and the time left in, handlers out.
 */
import { motion as m } from "motion/react";
import { useId } from "react";
import { setup } from "../copy/strings";
import { growFrom, motion, reduced } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { clock, type DeviceCode } from "../services/onboarding";
import { useReducedMotion } from "../shell/useReducedMotion";
import { ReceiptPill } from "../ui/ReceiptPill";
import * as s from "./SetupCard/setup.css";

const R = 45;
const ROUND = 2 * Math.PI * R;

export function DeviceCodeCard({ state, leftMs, lifeMs, onCopyOpen, onAgain }: {
  state: DeviceCode;
  leftMs: number;
  lifeMs: number;
  onCopyOpen: () => void;
  onAgain: () => void;
}) {
  const headId = useId();
  const still = useReducedMotion();
  const label = setup.signedIn("ChatGPT");
  if (state.step === "signed") {
    return (
      <m.div role="status" aria-label={label} className={s.pill} initial={still ? { opacity: 0 } : growFrom} animate={{ opacity: 1, scale: 1 }} transition={reduced(motion.land, still)}>
        <ReceiptPill tone="done" parts={[label]} />
      </m.div>
    );
  }
  const expired = state.step === "code" && leftMs <= 0;
  const share = state.step === "code" ? Math.max(0, Math.min(1, leftMs / lifeMs)) : 1;
  return (
    <section className={s.card} aria-labelledby={headId} aria-busy={state.step === "asking"}>
      <header className={s.head}>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{setup.chatgptTitle}</h3>
          <p className={s.why}>{setup.chatgptWhy}</p>
        </div>
      </header>
      <div className={s.codeRow}>
        <span className={s.ring} aria-hidden="true">
          <svg className={s.ringSvg} viewBox="0 0 100 100">
            <circle className={s.ringTrack} cx="50" cy="50" r={R} pathLength={ROUND} />
            <circle className={s.ringLeft} cx="50" cy="50" r={R} strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - share)} />
          </svg>
          <Face name="Cindro" color={tokens.botPalette[0]} state={state.step === "failed" ? "blocked" : "idle"} size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          {state.step === "asking" && <p className={s.why}>{setup.gettingCode}</p>}
          {state.step === "code" && (
            <>
              <p className={s.code}>{state.code}</p>
              <span role="timer" className={s.timer} aria-label={setup.codeLeft(clock(leftMs))}>{clock(leftMs)}</span>
            </>
          )}
        </div>
      </div>
      {state.step === "failed" && <p role="alert" className={s.error}>{state.error}</p>}
      {expired && <p role="alert" className={s.error}>{setup.expired}</p>}
      <div className={s.actions}>
        {state.step === "code" && !expired && <button type="button" className={s.main} onClick={onCopyOpen}>{setup.copyOpen}</button>}
        {(state.step === "failed" || expired) && <button type="button" className={s.main} onClick={onAgain}>{setup.tryAgain}</button>}
      </div>
    </section>
  );
}
