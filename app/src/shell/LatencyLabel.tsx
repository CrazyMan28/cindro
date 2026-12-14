/** The latency label (S01, FEATURES N.remote-presence-heartbeat): the last `ping` round trip, hidden when offline. */
import { useLatency } from "../services/status";
import { latencyText } from "./latency";
import * as s from "./shell.css";

export function LatencyLabel() {
  const rtt = useLatency();
  if (rtt === undefined) return null;
  return <span className={s.latency}>{latencyText(rtt)}</span>;
}
