/**
 * The live status pill (PLAN F09, MOTION §5): a quiet word when connected, and for every other
 * state one plain line and one action. Never a modal, never an alert.
 */
import { shell } from "../copy/strings";
import type { LinkState } from "../protocol/link/CoreLink";
import * as s from "./shell.css";

export interface PillProps {
  state: LinkState | "none";
  nextRetryAt: number | undefined;
  waiting: number;
  now: number;
  onRetry: () => void;
  onConnect: () => void;
}

type Tone = keyof typeof s.dot;

function describe(p: PillProps): { text: string; tone: Tone; action?: { label: string; run: () => void } } {
  switch (p.state) {
    case "connected":
      return { text: shell.connected, tone: "ok" };
    case "connecting":
      return { text: shell.connecting, tone: "busy" };
    case "offline": {
      const left = p.nextRetryAt === undefined ? 0 : Math.ceil((p.nextRetryAt - p.now) / 1000);
      const base = left > 0 ? shell.reconnectingIn(left) : shell.reconnecting;
      return { text: base + (p.waiting > 0 ? shell.waiting(p.waiting) : ""), tone: "busy", action: { label: shell.retryNow, run: p.onRetry } };
    }
    case "no_token":
      return { text: shell.keyRefused, tone: "bad", action: { label: shell.repair, run: p.onConnect } };
    case "blocked":
      return { text: shell.blocked, tone: "bad", action: { label: shell.pairAgain, run: p.onConnect } };
    case "idle":
    case "none":
      return { text: shell.notConnected, tone: "off", action: { label: shell.connect, run: p.onConnect } };
  }
}

export function ConnectionPill(props: PillProps) {
  const d = describe(props);
  return (
    <div role="status" aria-live="polite" aria-label={shell.connection} className={d.action ? s.pill : `${s.pill} ${s.pillQuiet}`} data-state={props.state}>
      <span className={s.dot[d.tone]} aria-hidden="true" />
      <span>{d.text}</span>
      {d.action && (
        <button type="button" className={s.pillAction} onClick={d.action.run}>
          {d.action.label}
        </button>
      )}
    </div>
  );
}
