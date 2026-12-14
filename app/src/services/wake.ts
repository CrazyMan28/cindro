/**
 * The wake's services (S01, BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence): Core's boot
 * status, whether this start plays the wake, and the hand-off of the face to the frame. Only
 * services/ talks to Core; the wake and the shell use these hooks.
 */
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { wait } from "../design/motion";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useConnection, useServices } from "./services";

export interface BootStatus {
  /** `status.get{boot:true}`'s boot object, once Core answered; undefined until then or on failure. */
  boot: unknown;
  /** Whether the call is over (answered or failed), or there was nothing to ask. */
  settled: boolean;
  /** When Core's answer came (`Date.now()`), if it did. */
  at?: number;
}

/** Core's boot status for the wake's lines. */
export function useBootStatus(link: CoreLink | null): BootStatus {
  const [status, setStatus] = useState<BootStatus>({ boot: undefined, settled: !link });
  useEffect(() => {
    if (!link) return;
    let live = true;
    link.call("status.get", { boot: true }).then(
      (r) => { if (live) setStatus({ boot: r.boot, settled: true, at: Date.now() }); },
      () => { if (live) setStatus({ boot: undefined, settled: true }); },
    );
    return () => { live = false; };
  }, [link]);
  return status;
}

export type WakeChoice = "pending" | "wake" | "skip";

interface Prefs {
  boot?: boolean | undefined;
}

/**
 * Whether this start plays the wake: on unless `ui.prefs.boot` is false. The saved prefs (the
 * persisted Query cache) answer at once; otherwise Core is asked once it answers, for at most
 * `prefsWait` from the start (a deadline fixed at mount: link state changes never extend it).
 * With no link, or a link that is down or refused, it plays: there is no Core to ask, and the
 * wake then ends on Connect. Once decided, the choice never changes.
 */
export function useWakeChoice(enabled: boolean): WakeChoice {
  const { link } = useServices();
  const { state } = useConnection();
  const prefs = useQuery({
    queryKey: qk.prefs(),
    queryFn: (): Promise<Prefs> => {
      if (!link) return Promise.reject(new Error("no link"));
      return link.call("ui.prefs.get", {});
    },
    enabled: enabled && !!link && state === "connected",
  });
  const [timedOut, setTimedOut] = useState(false);
  const [decided, setDecided] = useState<WakeChoice | null>(enabled ? null : "skip");

  useEffect(() => {
    if (!enabled) return;
    const t = setTimeout(() => { setTimedOut(true); }, wait("prefsWait"));
    return () => { clearTimeout(t); };
  }, [enabled]);

  const boot = prefs.data?.boot;
  const down = state === "none" || state === "offline" || state === "no_token" || state === "blocked";
  let now: WakeChoice = "pending";
  if (!enabled) now = "skip";
  else if (boot === false) now = "skip";
  else if (prefs.data !== undefined || prefs.isError || down || timedOut) now = "wake";

  // The first answer sticks (set while rendering, React's "adjust state on a change" pattern).
  if (decided === null && now !== "pending") setDecided(now);

  return decided ?? now;
}

/**
 * The hand-off (MOTION §3.1): while the wake's face flies into the frame, the frame's Cindro
 * face is the landing spot (`data-wake-target`), drawn hidden until the flying face lands on it.
 */
export const WakeLandingContext = createContext(false);

export function useWakeLanding(): boolean {
  return useContext(WakeLandingContext);
}
