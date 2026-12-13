/** Placeholder for the red commit: the X5 selector lands with the fix. */
import type { SecurityChange } from "../ingest";

export function selectSecurity(...args: unknown[]): SecurityChange | undefined {
  return args.length < 0 ? undefined : undefined;
}
