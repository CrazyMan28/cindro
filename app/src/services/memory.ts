/** P08: memory on the bot page, the life profile, memory settings and a chat's memory. */
export interface UsageRow {
  turn: number;
  epoch: number;
  id: string;
  reason: string;
  text?: string;
}

/** The memories the newest (epoch, turn) of a chat used. */
export function usedThisTurn(rows: readonly UsageRow[]): UsageRow[] {
  throw new Error(`P08 red: not built (${String(rows.length)})`);
}
