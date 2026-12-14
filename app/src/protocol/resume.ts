/**
 * Resume pieces (ARCHITECTURE 4.4): the per-session cursor, the union of watched sessions, the
 * session.subscribe params, events.since paging and the replay count. Pure: the links drive them.
 * Rust has the same behaviour in src-tauri/src/link/{resume,subscriptions}.rs, and both run the
 * vectors in tests/vectors/resume.json.
 */
import type { CoreEvent } from "./link/CoreLink";

export type Verdict = "new" | "duplicate" | "unsequenced";
export type SeqMap = Record<string, number>;

/** events.since pages at most this many times per catch-up, whatever Core says about has_more. */
export const EVENTS_SINCE_MAX_PAGES = 20;
export const EVENTS_SINCE_LIMIT = 500;

/** How far each session has been seen (its last seq), plus the global gseq. */
export class Cursor {
  private readonly seqs = new Map<string, number>();
  private g: number | undefined;
  private readonly fns = new Set<() => void>();

  constructor(lastSeq: SeqMap = {}, gseq?: number) {
    for (const [sid, seq] of Object.entries(lastSeq)) this.seqs.set(sid, seq);
    this.g = gseq;
  }

  /** A session.event arrived: is it new, one already seen, or an ephemeral one with no seq? */
  note(sessionId: string, seq?: number): Verdict {
    if (seq === undefined) return "unsequenced";
    const cur = this.seqs.get(sessionId);
    if (cur !== undefined && seq <= cur) return "duplicate";
    this.seqs.set(sessionId, seq);
    this.changed();
    return "new";
  }

  /** Counts what a loaded session.history already showed as seen. Never moves a cursor back. */
  seed(seen: SeqMap) {
    let moved = false;
    for (const [sid, seq] of Object.entries(seen)) {
      const cur = this.seqs.get(sid);
      if (cur === undefined || seq > cur) {
        this.seqs.set(sid, seq);
        moved = true;
      }
    }
    if (moved) this.changed();
  }

  /**
   * A caller holds exactly up to these seqs (a page it loaded): set each cursor there, back or
   * forward, so the next subscribe asks Core to replay what came after. A row that landed while
   * the caller was not yet subscribed is then sent again; what it already had is a duplicate its
   * store drops.
   */
  replayFrom(seen: SeqMap) {
    let moved = false;
    for (const [sid, seq] of Object.entries(seen)) {
      if (this.seqs.get(sid) !== seq) {
        this.seqs.set(sid, seq);
        moved = true;
      }
    }
    if (moved) this.changed();
  }

  lastSeq(): SeqMap {
    return Object.fromEntries(this.seqs);
  }

  get gseq(): number | undefined {
    return this.g;
  }

  setGseq(g: number) {
    if (g === this.g) return;
    this.g = g;
    this.changed();
  }

  onChange(fn: () => void): () => void {
    this.fns.add(fn);
    return () => void this.fns.delete(fn);
  }

  private changed() {
    for (const fn of [...this.fns]) fn();
  }
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Each holder's set of watched sessions; Core is subscribed to their sorted union. */
export class SubscriptionUnion {
  private readonly holders = new Map<string, Set<string>>();

  /** Replaces a holder's set; true when the union changed. */
  set(holder: string, ids: readonly string[]): boolean {
    const before = this.union();
    this.holders.set(holder, new Set(ids));
    return !sameIds(before, this.union());
  }

  /** Forgets a holder; true when the union changed. */
  drop(holder: string): boolean {
    const before = this.union();
    this.holders.delete(holder);
    return !sameIds(before, this.union());
  }

  union(): string[] {
    const all = new Set<string>();
    for (const ids of this.holders.values()) for (const id of ids) all.add(id);
    return [...all].sort();
  }
}

export interface SubscribeParams {
  session_ids: string[];
  mode: "replace";
  since_seq: SeqMap;
}

/** session.subscribe for the union: since_seq only for sessions with a cursor. */
export function subscribeParams(union: readonly string[], cursor: Cursor): SubscribeParams {
  const last = cursor.lastSeq();
  const since: SeqMap = {};
  for (const id of union) {
    const seq = last[id];
    if (seq !== undefined) since[id] = seq;
  }
  return { session_ids: [...union], mode: "replace", since_seq: since };
}

export interface SinceEvent extends CoreEvent {
  gseq: number;
}

interface Page {
  events: { gseq: number; topic: string; data?: unknown }[];
  has_more: boolean;
  last_gseq: number;
}

function asPage(v: unknown): Page | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { events, has_more, last_gseq } = v as Record<string, unknown>;
  if (!Array.isArray(events) || typeof has_more !== "boolean" || typeof last_gseq !== "number") return undefined;
  const ok = events.every((e: unknown) => {
    if (!e || typeof e !== "object") return false;
    const { gseq, topic } = e as Record<string, unknown>;
    return typeof gseq === "number" && typeof topic === "string";
  });
  return ok ? { events: events as Page["events"], has_more, last_gseq } : undefined;
}

/**
 * Catches up on global events from `gseq`, page by page while Core says has_more (at most 20
 * pages). session.event topics are skipped: session.subscribe's replay already covered them.
 * With no stored gseq one limit-1 call only learns where the log is. A refusal or a malformed
 * page ends paging with what it has. The last page's last_gseq is where the log ends, so a log
 * that was reset (last_gseq below the stored gseq) moves the cursor back to it.
 */
export async function eventsSince(
  call: (params: Record<string, unknown>) => Promise<unknown>,
  gseq: number | undefined,
): Promise<{ emitted: SinceEvent[]; gseq: number | undefined }> {
  if (gseq === undefined) {
    const page = asPage(await call({ gseq: 0, limit: 1 }).catch(() => undefined));
    return { emitted: [], gseq: page?.last_gseq };
  }
  const emitted: SinceEvent[] = [];
  let at = gseq;
  for (let n = 0; n < EVENTS_SINCE_MAX_PAGES; n++) {
    const page = asPage(await call({ gseq: at, limit: EVENTS_SINCE_LIMIT }).catch(() => undefined));
    if (!page) break;
    for (const e of page.events) {
      if (e.topic !== "session.event") emitted.push({ event: e.topic, data: e.data ?? {}, gseq: e.gseq });
      at = Math.max(at, e.gseq);
    }
    if (!page.has_more) {
      // The log's end; below where we were means Core's event log was reset.
      at = page.last_gseq;
      break;
    }
    if (page.events.length === 0) break;
  }
  return { emitted, gseq: at };
}

const isList = (v: SeqMap | readonly string[]): v is readonly string[] => Array.isArray(v);

/**
 * Counts the new events each session gets back from the subscribe a connect's resume sends, for
 * "Caught up · N new". Only that subscribe is counted (begin with its since_seq): a session.replayed
 * for a session it did not replay (a resubscribe while connected) passes on without a count.
 */
export class ReplayCounter {
  private readonly counts = new Map<string, number>();

  begin(since: SeqMap | readonly string[]) {
    this.counts.clear();
    const ids: readonly string[] = isList(since) ? since : Object.keys(since);
    for (const id of ids) this.counts.set(id, 0);
  }

  /** Counts a new session.event; returns session.replayed with its `count`, anything else as is. */
  note(e: CoreEvent, verdict?: Verdict): CoreEvent {
    const d = e.data as { session_id?: unknown } | null;
    const sid = d && typeof d === "object" && typeof d.session_id === "string" ? d.session_id : undefined;
    if (sid === undefined) return e;
    if (e.event === "session.event") {
      const n = this.counts.get(sid);
      if (verdict === "new" && n !== undefined) this.counts.set(sid, n + 1);
      return e;
    }
    if (e.event === "session.replayed") {
      const count = this.counts.get(sid);
      if (count === undefined) return e;
      this.counts.delete(sid);
      return { ...e, data: { ...(e.data as object), count } };
    }
    return e;
  }
}
