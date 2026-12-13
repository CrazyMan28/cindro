/** Small frame hooks: the window width and which place the route is. */
import { useRouterState } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { useAppData } from "../services/services";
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

/** Things waiting for the user: approvals and questions. */
export function useNeedsYou(): number {
  return useAppData((d) => Object.keys(d.approvals).length + Object.keys(d.questions).length);
}
