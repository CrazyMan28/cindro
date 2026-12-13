/**
 * The ConnectionPill wired to the link: the countdown follows the shared clock, re-rendering
 * only when the shown second changes.
 */
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useConnection, useRetry } from "../services/services";
import { sharedClock } from "../store/clock";
import { ConnectionPill } from "./ConnectionPill";

export function LivePill() {
  const { state, nextRetryAt, waiting } = useConnection();
  const retry = useRetry();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (state !== "offline" || nextRetryAt === undefined) return;
    const clock = sharedClock();
    let shown: number | undefined;
    return clock.subscribe((t) => {
      const left = Math.ceil((nextRetryAt - t) / 1000);
      if (left === shown) return;
      shown = left;
      setNow(t);
    });
  }, [state, nextRetryAt]);

  return (
    <ConnectionPill
      state={state}
      nextRetryAt={nextRetryAt}
      waiting={waiting}
      now={now}
      onRetry={retry}
      onConnect={() => { void navigate({ to: "/connect" }); }}
    />
  );
}
