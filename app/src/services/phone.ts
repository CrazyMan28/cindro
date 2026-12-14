/**
 * Settings › Connected › Phone calls (P09): setting up calling, who answers, the Twilio number,
 * screening, texts, call voices and the phone permissions (PLAN P09 notes).
 */
import type { SetupStep } from "../protocol/contractA/methods/phone";

export const SPEEDS = { slower: 0.85, normal: 1, faster: 1.15 } as const;
export type SpeedId = keyof typeof SPEEDS;

/** Core forwards any phone server path with admin rights: the app only ever asks for these. */
export function phonePathAllowed(method: string, path: string): boolean {
  throw new Error(`phonePathAllowed not built (${method} ${path})`);
}

export function stepsDone(steps: readonly SetupStep[]): number {
  throw new Error(`stepsDone not built (${String(steps.length)})`);
}

export function speedId(speed: number | null | undefined): SpeedId {
  throw new Error(`speedId not built (${String(speed)})`);
}
