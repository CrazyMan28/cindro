/**
 * ChatGPT's device code sign-in (S11, BRIEF §6.6): the code (one character at a time), one
 * "Copy and open" that says it copied, a ring around the bot's face that counts down the code's
 * life, the exact error with one "Get a new code", and a green Signed in pill with a happy face
 * on success. Pure: the state and the time left in, handlers out.
 */
import { motion as m } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { setup } from "../copy/strings";
import { growFrom, motion, ms, reduced, stagger } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { clock, type DeviceCode } from "../services/onboarding";
import { useReducedMotion } from "../shell/useReducedMotion";
import { ReceiptPill } from "../ui/ReceiptPill";
import * as s from "./SetupCard/setup.css";

const R = 45;
const ROUND = 2 * Math.PI * R;

export interface DeviceCodeCardProps {
  state: DeviceCode;
  leftMs: number;
  lifeMs: number;
  botName: string;
  botColor: string;
  botBody: string;
  /** Wide: fills the column it sits in (the Wake page), not the chat's card measure. */
  wide?: boolean;
  onCopyOpen: () => void;
  onAgain: () => void;
}

export function DeviceCodeCard(p: DeviceCodeCardProps) {
  const headId = useId();
  const still = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  const { state, leftMs, lifeMs } = p;
  const label = setup.signedIn(setup.brainNames.chatgpt ?? "");
  if (state.step === "signed") {
    return (
      <m.div role="status" aria-label={label} className={s.signed} initial={still ? { opacity: 0 } : growFrom} animate={{ opacity: 1, scale: 1 }} transition={reduced(motion.land, still)}>
        <Face name={p.botName} body={p.botBody} color={p.botColor} state="happy" size={tokens.size.faceRow} />
        <ReceiptPill tone="done" parts={[label]} />
      </m.div>
    );
  }
  const expired = state.step === "code" && leftMs <= 0;
  const share = state.step === "code" ? Math.max(0, Math.min(1, leftMs / lifeMs)) : state.step === "failed" ? 0 : 1;
  const copyOpen = () => {
    p.onCopyOpen();
    setCopied(true);
    setSent(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setCopied(false); }, ms("copied"));
  };
  return (
    <section className={p.wide ? s.cardWide : s.card} aria-labelledby={headId} aria-busy={state.step === "asking"}>
      <header className={s.head}>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{setup.chatgptTitle}</h3>
          <p className={s.why}>{setup.chatgptWhy}</p>
        </div>
      </header>
      <div className={s.codeRow}>
        <span className={s.ring}>
          <svg className={s.ringSvg} viewBox="0 0 100 100" aria-hidden="true">
            <circle className={s.ringTrack} cx="50" cy="50" r={R} />
            <circle className={s.ringLeft} data-testid="code-ring" cx="50" cy="50" r={R} strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - share)} />
          </svg>
          <Face name={p.botName} body={p.botBody} color={p.botColor} state={state.step === "failed" || expired ? "blocked" : sent ? "listening" : "idle"} size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          {state.step === "asking" && <p className={s.why}>{setup.gettingCode}</p>}
          {state.step === "code" && (
            <>
              <p className={s.code}>
                {/* Read as one code; the letters that land one by one are for the eye only. */}
                <span className={s.srOnly}>{state.code}</span>
                <span aria-hidden="true">
                  {Array.from(state.code).map((ch, i) => (
                    <m.span
                      // The code's characters never move: their place is their identity.
                      key={i}
                      initial={{ opacity: 0, y: still ? 0 : tokens.space.s2 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ ...reduced(motion.land, still), delay: still ? 0 : stagger(i) }}
                    >
                      {ch}
                    </m.span>
                  ))}
                </span>
              </p>
              <span role="timer" className={s.timer} aria-label={setup.codeLeft(clock(leftMs))}>{clock(leftMs)}</span>
            </>
          )}
        </div>
      </div>
      {state.step === "code" && sent && !expired && <p className={s.why}>{setup.waitingOnChatgpt}</p>}
      {state.step === "failed" && <p role="alert" className={s.error}>{state.error}</p>}
      {expired && <p role="alert" className={s.error}>{setup.expired}</p>}
      <div className={s.actions}>
        {state.step === "code" && !expired && <button type="button" className={s.main} onClick={copyOpen}>{setup.copyOpen}</button>}
        {(state.step === "failed" || expired) && <button type="button" className={s.main} onClick={p.onAgain}>{setup.newCode}</button>}
        {copied && state.step === "code" && !expired && (
          <span role="status" aria-label={setup.copied}>
            <ReceiptPill tone="done" parts={[setup.copied]} />
          </span>
        )}
      </div>
    </section>
  );
}
