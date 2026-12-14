/** Small frame hooks: the window width and which place the route is. */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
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

const GO = { h: "/home", t: "/team", i: "/inbox" } as const;

/** Whether a key goes into a field (single-key shortcuts leave it alone). */
export const typing = (t: EventTarget | null): boolean =>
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

/**
 * ] folds or unfolds the side column on wide windows and opens the Now sheet on smaller ones
 * (DESIGN 3.5); never while typing, and not where there is no side slot.
 */
export function useSideKey(kind: "column" | "sheet" | "none", toggle: () => void, openSheet: () => void): void {
  const acts = useRef({ toggle, openSheet });
  useEffect(() => { acts.current = { toggle, openSheet }; });
  useEffect(() => {
    if (kind === "none") return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "]" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
      e.preventDefault();
      if (kind === "column") acts.current.toggle();
      else acts.current.openSheet();
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [kind]);
}

/** Tasks running or queued (the Now pill, Home's Happening now). */
export function useRunningTasks(): number {
  return useAppData((d) => Object.values(d.jobs).filter((j) => j.state === "running" || j.state === "queued").length);
}
