/**
 * The wake gate (S01, BRIEF §6.1, MOTION §3.1). The frame is mounted from the start, under the
 * wake and inert while it plays, so the glide is a hand-off and never a pop: the wake's black
 * fades away from a frame that is already there, and its face flies onto the frame's Cindro face
 * (`WakeLandingContext` keeps that face hidden until the flying one lands on it, then the two
 * cross-fade). While the start decides (`ui.prefs.boot`, at most `prefsWait`) the screen is the
 * wake's black. When no Core answers the wake ends on Connect (DESIGN §6.1, §10.1).
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { motion } from "../design/motion";
import { Wake } from "../screens/wake/Wake";
import * as s from "../screens/wake/wake.css";
import { useConnection, useServices } from "../services/services";
import { useWakeChoice, WakeLandingContext } from "../services/wake";

type Phase = "wake" | "glide" | "done";

export interface WakeGateProps {
  enabled: boolean;
  children: ReactNode;
  /** No Core is connected as the wake ends: show Connect under it (App navigates). */
  onNeedsConnect?: () => void;
}

export function WakeGate({ enabled, children, onNeedsConnect }: WakeGateProps) {
  const { link } = useServices();
  const { state } = useConnection();
  const choice = useWakeChoice(enabled);
  const [phase, setPhase] = useState<Phase>("wake");
  const noCore = !link || state === "offline" || state === "no_token" || state === "blocked";
  const live = useRef({ connected: state === "connected", onNeedsConnect, routed: false });
  useEffect(() => {
    live.current.connected = state === "connected";
    live.current.onNeedsConnect = onNeedsConnect;
  });

  /** Once, by the lines beat or the end: the page under the wake is Connect when no Core is in. */
  const route = () => {
    const l = live.current;
    if (l.routed) return;
    l.routed = true;
    if (!l.connected) l.onNeedsConnect?.();
  };

  const playing = enabled && choice !== "skip" && phase !== "done";
  const covered = playing && phase !== "glide";
  return (
    <WakeLandingContext value={phase === "glide"}>
      <div className={s.frame} inert={covered} aria-hidden={covered || undefined}>
        {children}
      </div>
      <AnimatePresence>
        {playing && choice === "pending" && (
          <m.div key="pending" className={s.pending} data-testid="wake-pending" aria-busy="true" exit={{ opacity: 0 }} transition={motion.fade} />
        )}
        {playing && choice === "wake" && (
          <Wake
            key="wake"
            link={link}
            noCore={noCore}
            onLines={route}
            onGlide={() => { setPhase("glide"); }}
            onDone={() => {
              route();
              setPhase("done");
            }}
          />
        )}
      </AnimatePresence>
    </WakeLandingContext>
  );
}
