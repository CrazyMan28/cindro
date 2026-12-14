/**
 * The ConnectionPill wired to the link. The countdown is read from the shared clock at render
 * (never a stale mount time) and re-renders only when the shown second changes.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useSyncExternalStore } from "react";
import { useConnection, useRetry } from "../services/services";
import { sharedClock } from "../store/clock";
import { ConnectionPill } from "./ConnectionPill";

const secondsLeft = (at: number | undefined, now: number) => (at === undefined ? 0 : Math.max(0, Math.ceil((at - now) / 1000)));

export function LivePill({ compact = false }: { compact?: boolean }) {
  const { state, nextRetryAt, waiting, blockedReason } = useConnection();
  const retry = useRetry();
  const navigate = useNavigate();
  const onConnectPage = useRouterState({ select: (r) => r.location.pathname === "/connect" });
  // Connect opens on why it was sent: the identity block, a new code, or the refused key.
  const why = state === "blocked" ? (blockedReason === "fp_mismatch" ? "identity" : "pair") : state === "no_token" ? "key" : undefined;
  const counting = state === "offline" && nextRetryAt !== undefined;

  const subscribe = useCallback(
    (changed: () => void) => (counting ? sharedClock().subscribe(changed) : () => undefined),
    [counting],
  );
  const left = useSyncExternalStore(subscribe, () => secondsLeft(nextRetryAt, sharedClock().now()), () => 0);

  return (
    <ConnectionPill
      state={state}
      nextRetryAt={nextRetryAt}
      waiting={waiting}
      // The pill only shows whole seconds: "now" is the start of the shown second.
      now={nextRetryAt === undefined ? 0 : nextRetryAt - left * 1000}
      compact={compact}
      onRetry={retry}
      onConnect={onConnectPage ? undefined : () => { void navigate({ to: "/connect", search: why ? { why } : {} }); }}
    />
  );
}
