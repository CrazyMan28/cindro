/** P08: skills and / commands on the bot page. */
export interface DiffLine {
  op: "same" | "add" | "del";
  text: string;
}

/** Line-by-line changes from `before` to `after`. */
export function lineDiff(before: string, after: string): DiffLine[] {
  throw new Error(`P08 red: not built (${String(before.length + after.length)})`);
}
