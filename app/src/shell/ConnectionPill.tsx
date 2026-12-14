/**
 * The live status pill (PLAN F09, MOTION §5; it is P.offline-state's banner): a quiet word when
 * connected, and for every other state one plain line and one action. Never a modal, never an
 * alert. Screen readers hear state changes only: the countdown is shown, not spoken (DESIGN §11).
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
  /** Opens Connect; left out where Connect is already open (no redundant action). */
  onConnect?: (() => void) | undefined;
  /** Compact (the phone strip): the shorter offline line. */
  compact?: boolean;
  /** Connected to another computer's Core (a client link): its name, said instead of "Connected". */
  peer?: string | undefined;
  /** The last round trip ("8 ms"), after the connected words; left out where room is short. */
  latency?: string | undefined;
}

type Tone = keyof typeof s.dot;

interface Described {
  text: string;
  /** What a screen reader hears: the same line without the ticking seconds. */
  spoken?: string;
  tone: Tone;
  action?: { label: string; run: () => void };
}

function describe(p: PillProps): Described {
  switch (p.state) {
    case "connected":
      return { text: shell.connected, tone: "ok" };
    case "connecting":
      return { text: shell.connecting, tone: "busy" };
    case "offline": {
      const left = p.nextRetryAt === undefined ? 0 : Math.ceil((p.nextRetryAt - p.now) / 1000);
      const base = left <= 0 ? shell.reconnecting : p.compact ? shell.reconnectingShort(left) : shell.reconnectingIn(left);
      const waiting = p.waiting > 0 ? shell.waiting(p.waiting) : "";
      return { text: base + waiting, spoken: shell.reconnecting + waiting, tone: "busy", action: { label: shell.retryNow, run: p.onRetry } };
    }
    case "no_token":
      return { text: shell.keyRefused, tone: "bad", ...(p.onConnect ? { action: { label: shell.repair, run: p.onConnect } } : {}) };
    case "blocked":
      return { text: shell.blocked, tone: "bad", ...(p.onConnect ? { action: { label: shell.pairAgain, run: p.onConnect } } : {}) };
    case "idle":
    case "none":
      return { text: shell.notConnected, tone: "off", ...(p.onConnect ? { action: { label: shell.connect, run: p.onConnect } } : {}) };
  }
}

export function ConnectionPill(props: PillProps) {
  const d = describe(props);
  const connected = props.state === "connected";
  return (
    <div role="status" aria-live="polite" aria-label={shell.connection} className={d.action ? s.pill : `${s.pill} ${s.pillQuiet}`} data-state={props.state}>
      <span className={s.dot[d.tone]} aria-hidden="true" />
      {connected ? (
        <span className={s.pillText}>
          {props.peer ? (
            <>
              <span className={s.srOnly}>{shell.connectedTo}</span>
              <span>{props.peer}</span>
            </>
          ) : (
            d.text
          )}
          {props.latency !== undefined && (
            // Shown, not spoken: a number that changes every few seconds isn't news.
            <>
              <span className={s.pillSep} aria-hidden="true">
                {" · "}
              </span>
              <span className={s.latency} aria-hidden="true" data-latency="">
                {props.latency}
              </span>
            </>
          )}
        </span>
      ) : d.spoken === undefined ? (
        <span className={s.pillText}>{d.text}</span>
      ) : (
        <>
          <span className={s.pillText} aria-hidden="true">{d.text}</span>
          <span className={s.srOnly}>{d.spoken}</span>
        </>
      )}
      {d.action && (
        <button type="button" className={s.pillAction} onClick={d.action.run}>
          {d.action.label}
        </button>
      )}
    </div>
  );
}
