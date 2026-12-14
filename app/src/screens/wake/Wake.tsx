/**
 * The wake (S01, BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence). Black; a point of light
 * breathes twice and swells into the face; the eyes open and blink; particles in the bot's colour
 * fly out from the face's rim and a glow settles (one canvas, behind the face); the name fades
 * in, then Core's own boot lines. Then the glide: the frame is already mounted under the wake, the
 * black fades away from it, and the face flies onto the frame's Cindro face (the shared-element
 * hand-off: WakeGate marks that face as the landing spot, hidden until this one lands on it).
 *
 * The face sits dead centre from the first frame to the glide: the name and lines live in their
 * own layer below it, so nothing shifts. Any key, click or tap skips to the end; the tap that
 * skips is swallowed so it never lands on the app underneath. Reduced motion: one fade, held
 * long enough to read Core's lines, then a cross-fade into the frame.
 */
import { motion as m } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { wake as copy } from "../../copy/strings";
import { growFrom, motion, ms, reduced as reduce, seconds, stagger, wait } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face, type FaceHandle } from "../../face/Face";
import type { CoreLink } from "../../protocol/link/CoreLink";
import { useBootStatus } from "../../services/wake";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { type Beat, hintAt, reducedDoneAt, wakeBeats, wakeFace, type WakeFace, wakeLines } from "./timeline";
import * as s from "./wake.css";
import { WakeParticles } from "./WakeParticles";

const ORDER: Beat[] = ["dot", "breathe", "swell", "eyes", "blink", "burst", "name", "lines", "glide", "done"];
const reached = (beat: Beat, at: Beat) => beat === "fade" || ORDER.indexOf(beat) >= ORDER.indexOf(at);

export interface WakeProps {
  link: CoreLink | null;
  onDone: () => void;
  /** No Cindro Core answered here: the last line says so in amber, and Connect comes next. */
  noCore?: boolean;
  /** The lines beat started (WakeGate picks the page under the wake by then). */
  onLines?: () => void;
  /** The glide started: the frame under the wake comes alive. */
  onGlide?: () => void;
}

interface Flight {
  x: number;
  y: number;
  scale: number;
  /** Whether a landing face was found (else the face shrinks away in place). */
  target: boolean;
}

/** Where the frame's Cindro face is, relative to the wake face's centre. */
function measureFlight(from: HTMLElement | null): Flight {
  const goal = document.querySelector<HTMLElement>("[data-wake-target]");
  if (!from || !goal) return { x: 0, y: 0, scale: growFrom.scale, target: false };
  const a = from.getBoundingClientRect();
  const b = goal.getBoundingClientRect();
  const scale = b.width > 0 && a.width > 0 ? b.width / a.width : growFrom.scale;
  return { x: b.left + b.width / 2 - (a.left + a.width / 2), y: b.top + b.height / 2 - (a.top + a.height / 2), scale, target: true };
}

/** Swallows the click that follows the pointer that skipped the wake (no ghost click below). */
function swallowNextClick() {
  const swallow = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
    off();
  };
  const off = () => {
    window.removeEventListener("click", swallow, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", swallow, true);
  const timer = setTimeout(off, wait("nativePush"));
}

const coarsePointer = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

export function Wake({ link, onDone, noCore = false, onLines, onGlide }: WakeProps) {
  const reducedMotion = useReducedMotion();
  const [beats] = useState(() => wakeBeats(reducedMotion));
  const [startedAt] = useState(() => Date.now());
  const [beat, setBeat] = useState<Beat>(beats[0]?.beat ?? "done");
  const [burst, setBurst] = useState(false);
  const [hint, setHint] = useState(false);
  const [touch] = useState(coarsePointer);
  const [frozen, setFrozen] = useState<WakeFace | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const { boot, settled, at: bootAt } = useBootStatus(link);
  // Once the face has swelled it keeps its look: a late boot reply recolours nothing.
  const face = frozen ?? wakeFace(boot);
  const lines = wakeLines(boot, noCore);
  const handle = useRef<FaceHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const latest = useRef({ onDone, onLines, onGlide, face });
  useEffect(() => { latest.current = { onDone, onLines, onGlide, face }; });

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    latest.current.onDone();
  };

  useEffect(() => {
    const timers = beats
      .filter((b) => !(reducedMotion && b.beat === "done"))
      .map((b) =>
        setTimeout(() => {
          setBeat(b.beat);
          if (b.beat === "swell") setFrozen(latest.current.face);
          if (b.beat === "blink") handle.current?.blink();
          if (b.beat === "burst") setBurst(true);
          if (b.beat === "lines") latest.current.onLines?.();
          if (b.beat === "glide") latest.current.onGlide?.();
          if (b.beat === "done") finish();
        }, b.at),
      );
    timers.push(setTimeout(() => { setHint(true); }, hintAt(beats)));
    const skip = () => { finish(); };
    window.addEventListener("keydown", skip);
    root.current?.focus();
    return () => {
      for (const t of timers) clearTimeout(t);
      window.removeEventListener("keydown", skip);
    };
    // The timeline is fixed at mount; `finish` only reads refs.
  }, [beats, reducedMotion]);

  // Reduced motion: one fade, held until Core's lines (if any) can be read. The lines are there
  // from the start when no Core is in, or from the moment Core's boot status answered.
  const linesAt = bootAt !== undefined ? bootAt - startedAt : lines.length > 0 ? 0 : undefined;
  useEffect(() => {
    if (!reducedMotion) return;
    // While Core may still answer, wait for it (never past the cap); then hold for reading.
    const end = !settled && linesAt === undefined ? ms("wakeReducedCap") : reducedDoneAt(linesAt);
    const t = setTimeout(finish, Math.max(0, startedAt + end - Date.now()));
    return () => { clearTimeout(t); };
  }, [reducedMotion, linesAt, settled, startedAt]);

  const gliding = beat === "glide" || beat === "done";
  // The frame is laid out under the wake by now: measure where the face lands.
  useLayoutEffect(() => {
    if (gliding && !reducedMotion) setFlight(measureFlight(anchor.current));
  }, [gliding, reducedMotion]);

  const fade = reduce(motion.fade, reducedMotion);
  const faded = beat === "fade";
  const showFace = faded || reached(beat, "swell");
  const showName = (faded || reached(beat, "name")) && !gliding;
  const showLines = faded || reached(beat, "lines");
  const glide = { duration: seconds("wakeGlide"), ease: motion.fade.ease };
  const faceAnimate = flight
    ? { x: flight.x, y: flight.y, scale: flight.scale, opacity: flight.target ? 1 : 0 }
    : { x: 0, y: 0, scale: 1, opacity: 1 };

  return (
    <m.div
      ref={root}
      className={s.root}
      data-testid="wake"
      data-beat={beat}
      role="region"
      aria-label={copy.label}
      tabIndex={-1}
      style={{ color: face.color }}
      exit={{ opacity: 0 }}
      transition={motion.fade}
      onPointerDown={() => {
        if (finished.current) return;
        swallowNextClick();
        finish();
      }}
    >
      <m.div className={s.backdrop} initial={false} animate={{ opacity: gliding ? 0 : 1 }} transition={reducedMotion ? fade : glide}>
        {burst && !reducedMotion && <WakeParticles color={face.color} />}
      </m.div>
      <div ref={anchor} className={s.center}>
        {!showFace && <div className={s.dot} />}
        {showFace && (
          <m.div
            className={s.face}
            data-testid="wake-face"
            data-flight={flight ? (flight.target ? "to-target" : "away") : undefined}
            initial={faded ? { opacity: 0 } : { scale: 0.08, opacity: 0.6 }}
            animate={faceAnimate}
            transition={faded ? fade : flight ? motion.big : motion.land}
          >
            <Face
              name={face.name}
              body={face.body}
              color={face.color}
              state={faded || reached(beat, "eyes") ? "idle" : "sleeping"}
              size={tokens.size.wakeFace}
              handle={handle}
              decor={false}
              shadow={false}
            />
          </m.div>
        )}
      </div>
      <div className={s.below}>
        <m.p
          className={s.name}
          data-wake-name=""
          data-shown={String(showName)}
          aria-hidden={!showName}
          initial={false}
          animate={{ opacity: showName ? 1 : 0 }}
          transition={fade}
        >
          {face.name}
        </m.p>
        <div role="status" aria-live="polite">
          <ul className={s.lines}>
            {showLines &&
              lines.map((line, i) => (
                <m.li
                  key={line.text}
                  className={line.tone === "amber" ? s.lineAmber : s.line}
                  data-tone={line.tone}
                  initial={{ opacity: 0, y: faded ? 0 : tokens.space.s2 }}
                  animate={{ opacity: gliding ? 0 : 1, y: 0 }}
                  // In with the stagger; out as one block on the glide.
                  transition={{ ...fade, delay: faded || gliding ? 0 : stagger(i) }}
                >
                  {line.text}
                </m.li>
              ))}
          </ul>
        </div>
      </div>
      <m.p
        className={s.hint}
        data-testid="wake-hint"
        data-shown={String(hint && !gliding)}
        initial={false}
        animate={{ opacity: hint && !gliding ? tokens.opacity.wakeHint : 0 }}
        transition={fade}
      >
        {touch ? copy.skipHintTouch : copy.skipHint}
      </m.p>
    </m.div>
  );
}
