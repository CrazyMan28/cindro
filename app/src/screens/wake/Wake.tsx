/**
 * The wake (S01, BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence). Black; a point of light
 * breathes twice and swells into the face; the eyes open and blink; particles in the bot's colour
 * fly out and a glow settles; the name fades in, then Core's own boot lines; then the face glides
 * up and the app fades in. Any key, click or tap skips to the end. Reduced motion: one fade.
 */
import { motion as m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { wake as copy } from "../../copy/strings";
import { motion, ms, reduced as reduce, stagger } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face, type FaceHandle } from "../../face/Face";
import type { CoreLink } from "../../protocol/link/CoreLink";
import { useBootStatus } from "../../services/status";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { type Beat, bootLines, wakeBeats, wakeFace } from "./timeline";
import * as s from "./wake.css";
import { WakeParticles } from "./WakeParticles";

const ORDER: Beat[] = ["dot", "breathe", "swell", "eyes", "blink", "burst", "name", "lines", "glide", "done"];
const reached = (beat: Beat, at: Beat) => beat === "fade" || ORDER.indexOf(beat) >= ORDER.indexOf(at);

export interface WakeProps {
  link: CoreLink | null;
  onDone: () => void;
}

export function Wake({ link, onDone }: WakeProps) {
  const reducedMotion = useReducedMotion();
  const [beats] = useState(() => wakeBeats(reducedMotion));
  const [beat, setBeat] = useState<Beat>(beats[0]?.beat ?? "done");
  const [particles, setParticles] = useState(false);
  const boot = useBootStatus(link);
  const face = wakeFace(boot);
  const lines = bootLines(boot);
  const handle = useRef<FaceHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; });

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    doneRef.current();
  };

  useEffect(() => {
    const timers = beats.map((b) =>
      setTimeout(() => {
        setBeat(b.beat);
        if (b.beat === "blink") handle.current?.blink();
        if (b.beat === "burst") setParticles(true);
        if (b.beat === "done") finish();
      }, b.at),
    );
    const burstAt = beats.find((b) => b.beat === "burst")?.at;
    if (burstAt !== undefined) timers.push(setTimeout(() => { setParticles(false); }, burstAt + ms("wakeParticles")));
    const skip = () => { finish(); };
    window.addEventListener("keydown", skip);
    root.current?.focus();
    return () => {
      for (const t of timers) clearTimeout(t);
      window.removeEventListener("keydown", skip);
    };
    // The timeline is fixed at mount; `finish` only reads refs.
  }, [beats]);

  const fade = reduce(motion.fade, reducedMotion);
  const faded = beat === "fade";
  const showFace = faded || reached(beat, "swell");
  const gliding = beat === "glide" || beat === "done";
  return (
    <div
      ref={root}
      className={s.root}
      data-testid="wake"
      data-beat={beat}
      tabIndex={-1}
      style={{ color: face.color }}
      onPointerDown={() => { finish(); }}
    >
      <m.div
        className={s.stage}
        initial={false}
        animate={gliding ? { opacity: 0, y: "-30vh", scale: tokens.motion.growFrom } : { opacity: 1, y: 0, scale: 1 }}
        transition={reduce(motion.big, reducedMotion)}
      >
        {!faded && reached(beat, "burst") && (
          <m.div className={s.glow} initial={{ opacity: 0 }} animate={{ opacity: 0.18 }} transition={{ duration: ms("glowSettle") / 1000 }} />
        )}
        {!showFace && (
          <div className={s.dot} />
        )}
        {showFace && (
          <m.div
            className={s.face}
            initial={faded ? { opacity: 0 } : { scale: 0.08, opacity: 0.6 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={faded ? fade : motion.land}
          >
            <Face
              name={face.name}
              body={face.body}
              color={face.color}
              state={faded || reached(beat, "eyes") ? "idle" : "sleeping"}
              size={tokens.size.wakeFace}
              handle={handle}
            />
          </m.div>
        )}
        {particles && !reducedMotion && <WakeParticles color={face.color} />}
      </m.div>
      {(faded || reached(beat, "name")) && (
        <m.p className={s.name} data-wake-name="" initial={{ opacity: 0 }} animate={{ opacity: gliding ? 0 : 1 }} transition={fade}>
          {face.name}
        </m.p>
      )}
      <ul className={s.lines}>
        {(faded || reached(beat, "lines")) &&
          lines.map((line, i) => (
            <m.li
              key={line}
              initial={{ opacity: 0, y: faded ? 0 : 6 }}
              animate={{ opacity: gliding ? 0 : 1, y: 0 }}
              transition={{ ...fade, delay: faded ? 0 : stagger(i) }}
            >
              {line}
            </m.li>
          ))}
      </ul>
      <p className={s.hint}>{copy.skipHint}</p>
    </div>
  );
}
