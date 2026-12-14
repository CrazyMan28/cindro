/** The latency label's words (S01, FEATURES N.remote-presence-heartbeat). Pure. */
import { shell } from "../copy/strings";

export function latencyText(ms: number): string {
  return ms < 1 ? shell.latencyUnder1 : shell.latencyMs(Math.round(ms));
}
