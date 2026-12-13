/** Small frame hooks: the window width and which place the route is. */
import { useRouterState } from "@tanstack/react-router";
import { useCallback, useSyncExternalStore } from "react";
import { useAppData } from "../services/services";
import { sharedClock } from "../store/clock";
import { type Approval, approvalLive } from "../store/ingest";
import type { Screen } from "./layout";

function onResize(fn: () => void): () => void {
  window.addEventListener("resize", fn);
  return () => { window.removeEventListener("resize", fn); };
}

export function useWindowWidth(): number {
  return useSyncExternalStore(onResize, () => window.innerWidth, () => 1280);
}

export function screenFor(pathname: string): Screen {
  if (pathname.startsWith("/setup")) return "setup";
  if (pathname.startsWith("/connect")) return "connect";
  if (pathname.startsWith("/inbox")) return "inbox";
  if (/^\/team\/[^/]+\/task\//.test(pathname)) return "task";
  if (/^\/team\/[^/]+/.test(pathname)) return "bot";
  if (pathname.startsWith("/team")) return "team";
  return "home";
}

export function useScreen(): Screen {
  return useRouterState({ select: (s) => screenFor(s.location.pathname) });
}

const liveCount = (approvals: Record<string, Approval>, now: number) =>
  Object.values(approvals).filter((a) => approvalLive(a, now)).length;
const expiring = (approvals: Record<string, Approval>, now: number) =>
  Object.values(approvals).some((a) => a.expiresAt !== undefined && approvalLive(a, now));

/**
 * Things waiting for the user: live approvals and questions. An approval past its expiry no
 * longer needs an OK (F08), so the count follows the shared clock, but only while an approval
 * that can run out is still live; then the clock is let go.
 */
export function useNeedsYou(): number {
  const approvals = useAppData((d) => d.approvals);
  const questions = useAppData((d) => Object.keys(d.questions).length);
  const subscribe = useCallback(
    (changed: () => void) => {
      const clock = sharedClock();
      if (!expiring(approvals, clock.now())) return () => undefined;
      const off = clock.subscribe((t) => {
        changed();
        if (!expiring(approvals, t)) off();
      });
      return off;
    },
    [approvals],
  );
  const live = useSyncExternalStore(subscribe, () => liveCount(approvals, sharedClock().now()), () => liveCount(approvals, 0));
  return live + questions;
}
