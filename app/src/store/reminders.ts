/**
 * Reminder dedupe (FEATURES N.scheduled-reminders): a `notify.event` is shown once per Core.
 * The last 128 notify ids per server fingerprint are kept in a small persisted file.
 */
import type { OutboxStore } from "../protocol/outbox";

export const DEDUPE_MAX = 128;

export class ReminderDedupe {
  private readonly seen = new Map<string, number[]>();

  constructor(private readonly store: OutboxStore) {
    const raw = store.load();
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
    const entries = Object.entries(raw as Record<string, unknown>);
    // A file that isn't exactly {fingerprint: number[]} is junk: start empty rather than guess.
    const ok = entries.every(([, ids]) => Array.isArray(ids) && ids.every((x) => typeof x === "number"));
    if (!ok) return;
    for (const [fp, ids] of entries) this.seen.set(fp, (ids as number[]).slice(-DEDUPE_MAX));
  }

  /** True the first time this server shows this id; false ever after. */
  firstTime(fp: string, id: number): boolean {
    const ids = this.seen.get(fp) ?? [];
    if (ids.includes(id)) return false;
    ids.push(id);
    if (ids.length > DEDUPE_MAX) ids.splice(0, ids.length - DEDUPE_MAX);
    this.seen.set(fp, ids);
    this.store.save(Object.fromEntries(this.seen));
    return true;
  }

  size(fp: string): number {
    return this.seen.get(fp)?.length ?? 0;
  }
}
