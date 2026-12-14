/**
 * The Team index, pure (DESIGN §6.4): one row per bot, the pinned faces in pin order, and the
 * live subagent tree. Shapes are Core's own (ControlServerTeam bots.list, agents.running).
 */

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

export function togglePin(pins: readonly string[], id: string): string[] {
  return pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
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
}

function live(a: Obj, seen: SeenSession | undefined): boolean {
  if (a.running === false) return false;
  if (seen && !seen.working && (seen.finishedAt !== undefined || seen.stoppedAt !== undefined || seen.error !== undefined)) return false;
  return true;
}

const size = (n: SubagentNode): number => n.children.reduce((sum, c) => sum + 1 + size(c), 0);

/**
 * The live subagents as a tree: each under the bot whose standing chat started it, or under
 * another subagent. Orphans (an unknown or empty parent, or a cycle) are roots. A subagent that
 * has finished drops out, and its children with it.
 */
export function subagentTree(agents: readonly unknown[], rows: readonly BotRow[], sessions: Readonly<Record<string, SeenSession>>): SubagentTree {
  const botBySession = new Map<string, string>();
  for (const r of rows) if (r.sessionId) botBySession.set(r.sessionId, r.id);

  const all = new Map<string, Obj>();
  for (const a of agents) {
    if (!isObj(a)) continue;
    const id = str(a.id);
    if (id) all.set(id, a);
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
  for (const [id, a] of all) nodes.set(id, { id, title: str(a.title) ?? str(a.agent) ?? id, children: [] });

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
  for (const [id, node] of nodes) {
    if (gone(id)) continue;
    const p = parentOf(id);
    const bot = p !== undefined ? botBySession.get(p) : undefined;
    if (bot) (byBot[bot] ??= []).push(node);
    else if (p !== undefined && all.has(p) && !inCycle(id)) nodes.get(p)?.children.push(node);
    else orphans.push(node);
  }

  const count: Record<string, number> = {};
  for (const [bot, top] of Object.entries(byBot)) count[bot] = top.reduce((sum, n) => sum + 1 + size(n), 0);
  return { byBot, orphans, count };
}
