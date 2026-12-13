/** Reconnect backoff (ARCHITECTURE 4.2; vectors in tests/vectors/backoff.json, shared with Rust). */
export const CONTROL_BACKOFF = { baseMs: 1000, capMs: 30_000, jitter: 0.2 } as const;

/** Delay before reconnect attempt `attempt` (0-based): 1 s doubling to 30 s, then ±20% jitter. */
export function controlBackoff(attempt: number, random: () => number): number {
  const { baseMs, capMs, jitter } = CONTROL_BACKOFF;
  const base = Math.min(capMs, baseMs * 2 ** Math.min(Math.max(attempt, 0), 30));
  return base * (1 + (2 * random() - 1) * jitter);
}
