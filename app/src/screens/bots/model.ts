/**
 * The Team index, pure (DESIGN §6.4): one row per bot, the pinned faces in pin order, and the
 * live subagent tree. Shapes are Core's own (ControlServerTeam bots.list, agents.running).
 */
import { pages } from "../../copy/strings";
import { LADDER } from "../../face/faceState";
import type { StateName } from "../../face/spec";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

export interface BotRow {
  id: string;
  name: string;
  kind: string;
  body: string;
  color: string;
  faceState: string;
  /** The bot's standing chat; undefined until Core has made it. */
  sessionId?: string;
}

const EXEC_KIND = "executive";

/** One row per bot id (the last copy wins); no archived bots or workers; executive first, then by name. */
export function botRows(bots: readonly unknown[]): BotRow[] {
  const byId = new Map<string, BotRow>();
  for (const b of bots) {
    if (!isObj(b)) continue;
    const id = str(b.id);
    if (!id) continue;
    const kind = str(b.kind) ?? "specialist";
    if (b.archived === true || kind === "worker") {
      byId.delete(id);
      continue;
    }
    const face = isObj(b.face) ? b.face : {};
    const identity = isObj(b.identity) ? b.identity : {};
    const row: BotRow = {
      id,
      name: str(b.name) ?? str(identity.name) ?? id,
      kind,
      body: str(face.body) ?? str(identity.body) ?? "blob",
      color: str(face.colour) ?? str(identity.colour) ?? "",
      faceState: str(face.state) ?? "idle",
    };
    const sid = str(b.standing_session_id);
    if (sid) row.sessionId = sid;
    byId.delete(id);
    byId.set(id, row);
  }
  return [...byId.values()].sort((a, b) => {
    if ((a.kind === EXEC_KIND) !== (b.kind === EXEC_KIND)) return a.kind === EXEC_KIND ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** The executive first, then the bots that need you, then the rest; each group keeps its order. */
export function sortRows(rows: readonly BotRow[], needsYou: ReadonlySet<string>): BotRow[] {
  const rank = (r: BotRow) => (r.kind === EXEC_KIND ? 0 : needsYou.has(r.id) ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** The higher of two face states on the truthful ladder. */
export function higherState(a: StateName, b: StateName): StateName {
  return LADDER.indexOf(a) <= LADDER.indexOf(b) ? a : b;
}

/** Core keeps at most this many pins and drops the rest silently (ControlServerUi `pins`). */
export const PIN_CAP = 24;

/** The pinned bots, in pin order; ids that aren't bots any more are skipped. */
export function pinnedFaces(rows: readonly BotRow[], pins: readonly string[]): BotRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const out: BotRow[] = [];
  for (const id of pins) {
    const r = byId.get(id);
    if (r && !seen.has(id)) {
      seen.add(id);
      out.push(r);
    }
  }
  return out;
}

/** On at the end or off again; at the cap a new pin changes nothing. */
export function togglePin(pins: readonly string[], id: string): string[] {
  if (pins.includes(id)) return pins.filter((p) => p !== id);
  return pins.length >= PIN_CAP ? [...pins] : [...pins, id];
}

/** `id` one place left (-1) or right (+1); at an edge, or when `id` isn't there, the same order. */
export function moveBy(order: readonly string[], id: string, delta: number): string[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return [...order];
  return movePin(order, id, to);
}

export function samePins(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** How long ago `at` was, short, for a row's time ("now", "12 min", "3 h", "2 d"). */
export function ago(at: number, now: number): string {
  const d = now - at;
  const t = pages.team.ago;
  if (d < MIN) return t.now;
  if (d < HOUR) return t.minutes(Math.floor(d / MIN));
  if (d < DAY) return t.hours(Math.floor(d / HOUR));
  return t.days(Math.floor(d / DAY));
}

/** `id` moved to index `to` (clamped); the same pins back when `id` isn't pinned. */
export function movePin(pins: readonly string[], id: string, to: number): string[] {
  const from = pins.indexOf(id);
  if (from < 0) return [...pins];
  const rest = pins.filter((p) => p !== id);
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

export interface SubagentNode {
  id: string;
  title: string;
  children: SubagentNode[];
  /** The bot whose chat it works under (its link); undefined for an orphan. */
  botId?: string;
  /** When Core made it (Core's clock, ms), for its elapsed time. */
  created?: number;
}

/** What the store saw of a session's turn (store/ingest SessionView, the fields that matter). */
export interface SeenSession {
  working?: boolean;
  finishedAt?: number;
  stoppedAt?: number;
  error?: string;
}

export interface SubagentTree {
  /** Top-level subagents under each bot, by bot id. */
  byBot: Record<string, SubagentNode[]>;
  /** Live subagents with no known parent. */
  orphans: SubagentNode[];
  /** Every live subagent below each bot (the ✦ badge), by bot id; absent when none. */
  count: Record<string, number>;
  /** Parent chats that are neither a known bot chat nor a subagent (the bots may need reading again). */
  unknownParents: string[];
}

/** Session states in which a live brain has nothing left to do (SessionStore, ControlServer). */
const ENDED_STATES: ReadonlySet<string> = new Set(["idle", "done", "error", "cancelled", "worker_failed"]);

/**
 * Present: running in Core, or live in Core and not ended (waiting on the user counts), and not
 * seen ending here.
 */
function live(a: Obj, seen: SeenSession | undefined): boolean {
  const present = a.running === true || (a.live === true && !ENDED_STATES.has(str(a.state) ?? ""));
  if (!present) return false;
  if (seen && !seen.working && (seen.finishedAt !== undefined || seen.stoppedAt !== undefined || seen.error !== undefined)) return false;
  return true;
}

const size = (n: SubagentNode): number => n.children.reduce((sum, c) => sum + 1 + size(c), 0);

/**
 * The live subagents as a tree: each under the bot whose chat started it (any chat the store
 * knows is that bot's, not only its standing chat), or under another subagent. Orphans (an
 * unknown or empty parent, or a cycle) are roots. A subagent that has finished drops out, and
 * its children with it. A bot's own chat is never a subagent, though Core lists a specialist's
 * standing chat in agents.running (it carries the bot's slug as its agent).
 */
export function subagentTree(
  agents: readonly unknown[],
  rows: readonly BotRow[],
  sessions: Readonly<Record<string, SeenSession>>,
  sessionBots: Readonly<Record<string, string>> = {},
): SubagentTree {
  const botBySession = new Map<string, string>(Object.entries(sessionBots));
  for (const r of rows) if (r.sessionId) botBySession.set(r.sessionId, r.id);

  const all = new Map<string, Obj>();
  for (const a of agents) {
    if (!isObj(a)) continue;
    const id = str(a.id);
    if (!id || str(a.standing_bot_id) || botBySession.has(id)) continue;
    all.set(id, a);
  }
  const parentOf = (id: string): string | undefined => str(all.get(id)?.parent_session_id);
  const ended = new Set([...all].filter(([id, a]) => !live(a, sessions[id])).map(([id]) => id));

  /** Whether `id` or anything above it has finished (then the whole branch drops out). */
  const gone = (id: string): boolean => {
    const path = new Set<string>();
    let cur: string | undefined = id;
    while (cur !== undefined && all.has(cur) && !path.has(cur)) {
      if (ended.has(cur)) return true;
      path.add(cur);
      cur = parentOf(cur);
    }
    return false;
  };

  const nodes = new Map<string, SubagentNode>();
  for (const [id, a] of all) {
    const node: SubagentNode = { id, title: str(a.title) ?? str(a.agent) ?? id, children: [] };
    if (typeof a.created === "number" && Number.isFinite(a.created) && a.created > 0) node.created = a.created;
    nodes.set(id, node);
  }

  /** Whether walking up from `id` comes back to `id`. */
  const inCycle = (id: string): boolean => {
    const path = new Set<string>();
    let cur = parentOf(id);
    while (cur !== undefined && all.has(cur) && !path.has(cur)) {
      if (cur === id) return true;
      path.add(cur);
      cur = parentOf(cur);
    }
    return false;
  };

  const byBot: Record<string, SubagentNode[]> = {};
  const orphans: SubagentNode[] = [];
  const unknown = new Set<string>();
  for (const [id, node] of nodes) {
    if (gone(id)) continue;
    const p = parentOf(id);
    const bot = p !== undefined ? botBySession.get(p) : undefined;
    if (bot) (byBot[bot] ??= []).push(node);
    else if (p !== undefined && all.has(p) && !inCycle(id)) nodes.get(p)?.children.push(node);
    else {
      if (p !== undefined && !all.has(p)) unknown.add(p);
      orphans.push(node);
    }
  }

  const own = (n: SubagentNode, botId: string) => {
    n.botId = botId;
    for (const c of n.children) own(c, botId);
  };
  const count: Record<string, number> = {};
  for (const [bot, top] of Object.entries(byBot)) {
    for (const n of top) own(n, bot);
    count[bot] = top.reduce((sum, n) => sum + 1 + size(n), 0);
  }
  return { byBot, orphans, count, unknownParents: [...unknown] };
}
