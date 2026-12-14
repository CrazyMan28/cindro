/** Small frame hooks: the window width and which place the route is. */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useSyncExternalStore } from "react";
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

/**
 * The place the rendered route is: the deepest match, so the frame changes in the same commit as
 * the page (the location moves a commit earlier). L01: the bot panel's peek and the Stage then
 * swap at once, which a shared element (#5) needs.
 */
export function useScreen(): Screen {
  return useRouterState({ select: (s) => screenFor(s.matches.at(-1)?.pathname ?? s.location.pathname) });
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

const GO = { h: "/home", t: "/team", i: "/inbox" } as const;

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");

/** G then H, T or I jumps to Home, Team or Inbox (MOTION §4); never while typing. */
export function useGoKeys(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let armed = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) {
        armed = false;
        return;
      }
      const k = e.key.toLowerCase();
      if (armed && k in GO) {
        e.preventDefault();
        void navigate({ to: GO[k as keyof typeof GO] });
      }
      armed = k === "g" && !armed;
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [navigate]);
}

/** Tasks running or queued (the Now pill, Home's Happening now). */
export function useRunningTasks(): number {
  return useAppData((d) => Object.values(d.jobs).filter((j) => j.state === "running" || j.state === "queued").length);
}
