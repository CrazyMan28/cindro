/**
 * Ask's search (S10, DESIGN §6.9). Core has no `search.*` yet (FEATURES gap), so Ask fans out:
 * local sources (bots, chat titles, skills, tasks, notes, the app's places, the commands the app
 * runs, Core's custom pages, the Cindro sheet's tiles) are filtered in memory from cached reads
 * and show on the first keystroke; `session.search` and `memory.search` run after a short pause
 * and their groups stream in. The coverage line says what was searched, honestly.
 */
import { useQueryClient } from "@tanstack/react-query";
import type { HistoryState } from "@tanstack/history";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type AskCoverage, type AskSource, ask as t, settings as settingsCopy, shell } from "../copy/strings";
import { wait } from "../design/motion";
import type { LinkRole } from "../protocol/contractA/errors";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { hiddenHere, rowLabel, SETTINGS_ROWS } from "../screens/settings/registry";
import { manifestAction, type ManifestCommand, type Named } from "./slash";
import { EXEC_BOT } from "../store/selectors/activity";
import { useBotRows } from "./bots";
import { useChatSession } from "./chat";
import { draftOf, focusComposer, mergeDraft, setDraft, useSendMessage } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { openPanelTab, type PanelTab } from "./panel";
import { useConnection, useServices, useToasts } from "./services";

type SearchKey = "chats" | "bots" | "memories" | "skills" | "tasks" | "notes" | "pages" | "commands" | "settings";
export type GroupKey = SearchKey | "recent" | "goTo";
/** The order of the groups a search shows. */
export const GROUP_ORDER: readonly SearchKey[] = ["chats", "bots", "memories", "skills", "tasks", "notes", "pages", "commands", "settings"];

type Tile = keyof typeof shell.sheetTiles;

/** What picking a row does. */
export type Pick =
  | { kind: "chat"; botId: string; sessionId: string }
  | { kind: "bot"; botId: string }
  | { kind: "panel"; botId: string; tab: PanelTab }
  | { kind: "place"; to: "/home" | "/team" }
  | { kind: "place"; to: "/inbox/$segment"; segment: string }
  | { kind: "draft"; text: string }
  | { kind: "sheet"; tile: Tile; row?: string }
  | { kind: "ask"; text: string };

/** What a row is, for its icon (a bot shows its face). */
export type HitKind = "chat" | "bot" | "memory" | "skill" | "task" | "note" | "place" | "page" | "command" | "setting" | "ask";

export interface Hit {
  id: string;
  title: string;
  detail?: string;
  kind: HitKind;
  /** A bot row's bot, for its face. */
  botId?: string;
  pick: Pick;
}

export interface Group {
  key: GroupKey;
  hits: Hit[];
}

export interface Sources {
  bots: readonly { id: string; name: string; sessionId?: string | undefined }[];
  sessions: readonly { id: string; title: string; standing_bot_id: string; parent_session_id?: string | undefined; agent?: string | undefined; updated?: number | undefined }[];
  skills: readonly Named[];
  tasks: readonly { id: string; title: string; owner_agent?: string | undefined; session_id?: string | undefined }[];
  notes: readonly { id: string; title: string; body?: string | undefined }[];
  /** `ui.manifest.get` commands; only those the app runs are listed (slash.ts manifestAction). */
  manifest: readonly ManifestCommand[];
  /** Custom commands (`command.list`), which the composer runs. */
  commands: readonly Named[];
  /** `ui.manifest.get` pages; only `source: "custom"` ones are listed. */
  pages: readonly { id: string; title: string; source?: string | undefined }[];
  /** This device's role: host-only Settings rows are not offered where Core refuses them (X8). */
  role?: LinkRole;
}

export interface Remote {
  hits?: readonly { session_id: string; session_title: string; seq: number; ev: { text: string; role?: string | undefined } }[];
  memories?: readonly { id: string; text: string; owner: string }[];
}

/** Rows a group shows at most. */
export const PER_GROUP = 5;
/** Remote sources, and matches deep in a description, wait for this many characters. */
export const MIN_REMOTE = 2;
/** Events `session.search` returns at most: one busy chat can hold many, and Chats dedupes them. */
const SEARCH_LIMIT = 100;
/** Context a snippet keeps before the match. */
const SNIPPET_LEAD = 40;
/** Core's title for a task run's session (ControlServer: `"Task: " + item.title`). */
const TASK_TITLE = "Task: ";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 0: a word starts with it (any occurrence); 1: the title holds it; 2: only the detail does; undefined: no match. */
function rank(q: string, title: string, ...more: (string | undefined)[]): number | undefined {
  const lt = title.toLowerCase();
  if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(q)}`, "u").test(lt)) return 0;
  if (lt.includes(q)) return 1;
  if (q.length < MIN_REMOTE) return undefined;
  return more.some((m) => m?.toLowerCase().includes(q)) ? 2 : undefined;
}

function ranked<T>(q: string, rows: readonly T[], fields: (r: T) => [string, ...(string | undefined)[]], hit: (r: T) => Hit): Hit[] {
  const scored: { r: number; h: Hit }[] = [];
  for (const row of rows) {
    const [title, ...more] = fields(row);
    const r = rank(q, title, ...more);
    if (r !== undefined) scored.push({ r, h: hit(row) });
  }
  return scored.sort((a, b) => a.r - b.r).map((x) => x.h);
}

/**
 * The words around the match in `text`: the first line that holds it, whitespace collapsed, cut
 * at a word boundary about SNIPPET_LEAD characters before it, with "…" when cut.
 */
export function snippet(text: string, query: string): string {
  const q = query.trim().toLowerCase();
  const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const line = lines.find((l) => l.toLowerCase().includes(q)) ?? lines[0] ?? "";
  const at = line.toLowerCase().indexOf(q);
  if (at <= SNIPPET_LEAD) return line;
  const from = line.indexOf(" ", at - SNIPPET_LEAD);
  return from < 0 || from >= at ? `…${line.slice(at)}` : `…${line.slice(from + 1)}`;
}

/** `title` split around the first match of `query`, for the highlight; undefined when it doesn't hold it. */
export function splitMatch(title: string, query: string): [string, string, string] | undefined {
  const q = query.trim().toLowerCase();
  const at = q ? title.toLowerCase().indexOf(q) : -1;
  if (at < 0) return undefined;
  return [title.slice(0, at), title.slice(at, at + q.length), title.slice(at + q.length)];
}

const PLACES: readonly { id: string; title: string; pick: Pick }[] = [
  { id: "home", title: t.places.home, pick: { kind: "place", to: "/home" } },
  { id: "team", title: t.places.team, pick: { kind: "place", to: "/team" } },
  { id: "inbox", title: t.places.inbox, pick: { kind: "place", to: "/inbox/$segment", segment: "needs-you" } },
  { id: "needs-you", title: t.places.needsYou, pick: { kind: "place", to: "/inbox/$segment", segment: "needs-you" } },
  { id: "updates", title: t.places.updates, pick: { kind: "place", to: "/inbox/$segment", segment: "updates" } },
  { id: "messages", title: t.places.messages, pick: { kind: "place", to: "/inbox/$segment", segment: "messages" } },
];
/** Empty Ask's "Go to" group: the three places of the bar. */
const GO_TO = new Set(["home", "team", "inbox"]);

const TILES = Object.keys(shell.sheetTiles) as Tile[];

/** A slash.ts navigate path as Ask's pick. */
function placePick(to: string): Pick | undefined {
  if (to === "/home") return { kind: "place", to: "/home" };
  if (to === "/team") return { kind: "place", to: "/team" };
  if (to === "/inbox") return { kind: "place", to: "/inbox/$segment", segment: "needs-you" };
  if (to === "/team/exec") return { kind: "bot", botId: EXEC_BOT };
  return undefined;
}

function commandPick(c: ManifestCommand): Pick | undefined {
  const does = manifestAction(c);
  if (!does) return undefined;
  return does.kind === "insert" ? { kind: "draft", text: `/${c.name} ` } : placePick(does.to);
}

/**
 * Which chats are yours to open: not Core's task runs, subagents (a parent) or job and agent runs,
 * and not a bot's chat when that bot isn't on the team (a worker).
 */
function chatFilter(src: Sources): (id: string, title: string) => boolean {
  const own = new Map(src.sessions.map((s) => [s.id, s]));
  // A task's session is the run that worked on it, unless a bot's own chat claimed it.
  const standing = new Set([...src.bots.flatMap((b) => (b.sessionId ? [b.sessionId] : [])), ...src.sessions.filter((s) => s.standing_bot_id).map((s) => s.id)]);
  const taskRuns = new Set(src.tasks.flatMap((k) => (k.session_id && !standing.has(k.session_id) ? [k.session_id] : [])));
  const team = new Set(src.bots.map((b) => b.id));
  return (id, title) => {
    if (taskRuns.has(id) || title.startsWith(TASK_TITLE)) return false;
    const s = own.get(id);
    if (!s) return true;
    if (s.parent_session_id || s.agent) return false;
    return !s.standing_bot_id || team.size === 0 || team.has(s.standing_bot_id);
  };
}

/** Each chat's bot: the bot list first (it is fresh with `bots.changed`), then `session.list`. */
function botsOf(src: Sources): (sid: string) => string {
  const map = new Map<string, string>();
  for (const s of src.sessions) if (s.standing_bot_id) map.set(s.id, s.standing_bot_id);
  for (const b of src.bots) if (b.sessionId) map.set(b.sessionId, b.id);
  return (sid) => map.get(sid) ?? EXEC_BOT;
}

const placeHit = (p: (typeof PLACES)[number]): Hit => ({ id: `place:${p.id}`, title: p.title, kind: "place", pick: p.pick });

/** Before anything is typed: the chats you were in last, and the places to go. */
function startGroups(src: Sources): Group[] {
  const keep = chatFilter(src);
  const botOf = botsOf(src);
  const recent = src.sessions
    .filter((s) => keep(s.id, s.title))
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
    .slice(0, PER_GROUP)
    .map((s): Hit => ({ id: `recent:${s.id}`, title: s.title || t.groups.chats, kind: "chat", pick: { kind: "chat", botId: botOf(s.id), sessionId: s.id } }));
  // Ids of their own: a leaving "Go to" row must never share an id with a Pages row.
  const goTo = PLACES.filter((p) => GO_TO.has(p.id)).map((p): Hit => ({ ...placeHit(p), id: `goto:${p.id}` }));
  return [
    { key: "recent" as const, hits: recent },
    { key: "goTo" as const, hits: goTo },
  ].filter((g) => g.hits.length > 0);
}

/** Every group with a match for `q`, in GROUP_ORDER, at most PER_GROUP rows each; with no words, Recent and Go to. */
export function buildGroups(query: string, src: Sources, remote: Remote): Group[] {
  const q = query.trim().toLowerCase();
  if (!q) return startGroups(src);
  const keep = chatFilter(src);
  const botOf = botsOf(src);
  const chatHit = (id: string, title: string, detail?: string): Hit => ({
    id: `chat:${id}`,
    title,
    ...(detail ? { detail } : {}),
    kind: "chat",
    pick: { kind: "chat", botId: botOf(id), sessionId: id },
  });

  const said = new Map<string, string>();
  for (const h of remote.hits ?? []) {
    const spoken = h.ev.role === "user" || h.ev.role === "assistant";
    if (spoken && h.ev.text && !said.has(h.session_id)) said.set(h.session_id, snippet(h.ev.text, q));
  }
  const chats = ranked(q, src.sessions.filter((s) => keep(s.id, s.title)), (s) => [s.title], (s) => chatHit(s.id, s.title, said.get(s.id)));
  const listed = new Set(chats.map((c) => c.id));
  for (const h of remote.hits ?? []) {
    const title = h.session_title || src.sessions.find((s) => s.id === h.session_id)?.title || t.groups.chats;
    if (listed.has(`chat:${h.session_id}`) || !keep(h.session_id, title)) continue;
    listed.add(`chat:${h.session_id}`);
    chats.push(chatHit(h.session_id, title, said.get(h.session_id)));
  }

  const all: Record<SearchKey, Hit[]> = {
    chats,
    bots: ranked(q, src.bots, (b) => [b.name], (b) => ({ id: `bot:${b.id}`, title: b.name, kind: "bot", botId: b.id, pick: { kind: "bot", botId: b.id } })),
    memories: (remote.memories ?? []).map((m) => ({ id: `memory:${m.id}`, title: m.text, kind: "memory", pick: { kind: "panel", botId: m.owner || EXEC_BOT, tab: "library" } })),
    skills: ranked(q, src.skills, (s) => [s.name, s.description], (s) => ({ id: `skill:${s.name}`, title: `/${s.name}`, ...(s.description ? { detail: s.description } : {}), kind: "skill", pick: { kind: "draft", text: `/${s.name} ` } })),
    tasks: ranked(q, src.tasks, (k) => [k.title], (k) => ({
      id: `task:${k.id}`,
      title: k.title,
      kind: "task",
      pick: { kind: "panel", botId: k.owner_agent || (k.session_id ? botOf(k.session_id) : EXEC_BOT), tab: "tasks" },
    })),
    notes: ranked(q, src.notes, (n) => [n.title, n.body], (n) => ({ id: `note:${n.id}`, title: n.title, kind: "note", pick: { kind: "panel", botId: EXEC_BOT, tab: "library" } })),
    pages: [
      ...ranked(q, PLACES, (p) => [p.title], placeHit),
      ...ranked(q, src.pages.filter((p) => p.source === "custom"), (p) => [p.title], (p) => ({ id: `page:${p.id}`, title: p.title, kind: "page", pick: { kind: "draft", text: t.showPage(p.title) } })),
    ],
    commands: [
      ...ranked(
        q,
        src.manifest.flatMap((c) => {
          const pick = commandPick(c);
          return pick ? [{ c, pick }] : [];
        }),
        ({ c }) => [c.name, c.description],
        ({ c, pick }) => ({ id: `command:${c.name}`, title: `/${c.name}`, ...(c.description ? { detail: c.description } : {}), kind: "command", pick }),
      ),
      ...ranked(q, src.commands, (c) => [c.name, c.description], (c) => ({
        id: `custom:${c.name}`,
        title: `/${c.name}`,
        ...(c.description ? { detail: c.description } : {}),
        kind: "command",
        pick: { kind: "draft", text: `/${c.name} ` },
      })),
    ],
    settings: ranked(
      q,
      TILES,
      (k) => [shell.sheetTiles[k].title, shell.sheetTiles[k].hint],
      (k) => ({ id: `tile:${k}`, title: shell.sheetTiles[k].title, detail: shell.sheetTiles[k].hint, kind: "setting", pick: { kind: "sheet", tile: k } }),
    ).concat(
      // The sheet's rows after its tiles (S12): a pick opens the row's tile with the row focused.
      ranked(
        q,
        SETTINGS_ROWS.filter((r) => !src.role || !hiddenHere(r, src.role)),
        (r) => [rowLabel(r), settingsCopy.rows[r.id].words],
        (r) => ({ id: `row:${r.id}`, title: rowLabel(r), detail: shell.sheetTiles[r.tile].title, kind: "setting", pick: { kind: "sheet", tile: r.tile, row: r.id } }),
      ),
    ),
  };
  return GROUP_ORDER.map((key) => ({ key, hits: all[key].slice(0, PER_GROUP) })).filter((g) => g.hits.length > 0);
}

/** The honest coverage line: what was searched, what is still coming, what wasn't and why. */
export const coverageLine = (c: AskCoverage): string => t.coverage(c);

// ------------------------------------------------------------------ hooks

/** `q`, once typing pauses (`timing.searchWait`). */
function useSettled(q: string): string {
  const [settled, setSettled] = useState(q);
  useEffect(() => {
    const id = window.setTimeout(() => { setSettled(q); }, wait("searchWait"));
    return () => { window.clearTimeout(id); };
  }, [q]);
  return settled;
}

const NONE: readonly never[] = [];

type Read = (l: CoreLink) => Promise<unknown>;
/** The local sources Ask filters, by key: read when Ask opens, and warmed when the ask bar is hovered or focused. */
const LOCAL: readonly (readonly [readonly unknown[], Read])[] = [
  [qk.sessions(), (l) => l.call("session.list", {})],
  [qk.skills(), (l) => l.call("skills.list", {})],
  [qk.tasks(), (l) => l.call("task.list", {})],
  [qk.notes(), (l) => l.call("notes.list", {})],
  [qk.manifest(), (l) => l.call("ui.manifest.get", {})],
  [qk.commands(), (l) => l.call("command.list", {})],
  [qk.bots(), (l) => l.call("bots.list", {})],
];

/** Warms Ask's local sources (DoD: local results within 150 ms, even over a tailnet). */
export function usePrefetchAsk(): () => void {
  const client = useQueryClient();
  const { link } = useServices();
  const { state } = useConnection();
  return useCallback(() => {
    if (!link || state !== "connected") return;
    for (const [queryKey, read] of LOCAL) client.query({ queryKey, queryFn: () => read(link) }).catch(() => undefined);
  }, [client, link, state]);
}

/** A remote answer with the query it answers, so a longer query can filter it while its own answer comes. */
interface Answer<T> {
  q: string;
  rows: readonly T[];
}
type HitRow = NonNullable<Remote["hits"]>[number];
type MemoryRow = NonNullable<Remote["memories"]>[number];

/** The last answer, while `q` extends the words it answered, filtered to `q`; else nothing. */
function carried<T>(answer: Answer<T> | undefined, q: string, holds: (row: T, q: string) => boolean): readonly T[] | undefined {
  if (!answer || q.length < MIN_REMOTE) return undefined;
  const lq = q.toLowerCase();
  const aq = answer.q.toLowerCase();
  if (lq === aq) return answer.rows;
  return lq.startsWith(aq) ? answer.rows.filter((r) => holds(r, lq)) : undefined;
}

type SourceState = NonNullable<AskCoverage[AskSource]>;
const localState = (q: { isError: boolean; data: unknown }, online: boolean): SourceState =>
  q.isError ? "failed" : q.data !== undefined ? "searched" : online ? "pending" : "offline";

/** Ask's groups for `query`: local ones at once, chats and memories when Core answers. */
export function useAskSearch(query: string): { groups: Group[]; coverage: string; pending: boolean } {
  const q = query.trim();
  const settled = useSettled(q).trim();
  const { state } = useConnection();
  const online = state === "connected";
  const asking = settled.length >= MIN_REMOTE;
  const sessions = useCoreQuery(qk.sessions(), (l) => l.call("session.list", {}));
  const skills = useCoreQuery(qk.skills(), (l) => l.call("skills.list", {}));
  const tasks = useCoreQuery(qk.tasks(), (l) => l.call("task.list", {}));
  const notes = useCoreQuery(qk.notes(), (l) => l.call("notes.list", {}));
  const manifest = useCoreQuery(qk.manifest(), (l) => l.call("ui.manifest.get", {}));
  const commands = useCoreQuery(qk.commands(), (l) => l.call("command.list", {}));
  const botList = useCoreQuery(qk.bots(), (l) => l.call("bots.list", {}));
  const bots = useBotRows().rows;
  const { link } = useServices();
  const role = link?.role;
  // Search answers are per query and stale at once: read again on every open, and on memory.changed.
  const fresh = { when: asking, staleTime: 0, gcTime: 0 };
  const hits = useCoreQuery<Answer<HitRow>>(
    qk.searchChats(settled),
    async (l) => ({ q: settled, rows: (await l.call("session.search", { q: settled, limit: SEARCH_LIMIT })).hits }),
    { ...fresh, keepPrevious: true },
  );
  const memories = useCoreQuery<Answer<MemoryRow>>(
    qk.searchMemories(settled),
    async (l) => ({ q: settled, rows: (await l.call("memory.search", { q: settled, limit: PER_GROUP })).memories }),
    { ...fresh, keepPrevious: true },
  );

  const src = useMemo<Sources>(
    () => ({
      bots: (bots ?? []).map((b) => ({ id: b.id, name: b.name, sessionId: b.sessionId })),
      sessions: sessions.data?.sessions ?? NONE,
      skills: skills.data?.skills ?? NONE,
      tasks: (tasks.data?.tasks ?? NONE).map((k) => ({ id: k.id, title: k.title, owner_agent: k.owner_agent, session_id: k.session_id })),
      notes: notes.data?.notes ?? NONE,
      manifest: manifest.data?.commands ?? NONE,
      commands: commands.data?.commands ?? NONE,
      pages: manifest.data?.pages ?? NONE,
      ...(role ? { role } : {}),
    }),
    [bots, sessions.data, skills.data, tasks.data, notes.data, manifest.data, commands.data, role],
  );
  // Offline, nothing remote was searched: no rows from an earlier answer either.
  const hitRows = !online ? undefined : carried(hits.data, q, (h, lq) => h.ev.text.toLowerCase().includes(lq) || h.session_title.toLowerCase().includes(lq));
  const memoryRows = !online ? undefined : carried(memories.data, q, (m, lq) => m.text.toLowerCase().includes(lq));
  const groups = useMemo(() => buildGroups(q, src, { ...(hitRows ? { hits: hitRows } : {}), ...(memoryRows ? { memories: memoryRows } : {}) }), [q, src, hitRows, memoryRows]);

  const remoteState = (r: { isError: boolean; isFetching: boolean; data: Answer<unknown> | undefined }): SourceState => {
    if (q.length < MIN_REMOTE) return "short";
    if (!online) return "offline";
    if (r.isError) return "failed";
    return settled !== q || r.isFetching || r.data?.q !== q ? "pending" : "searched";
  };
  const local = (x: { isError: boolean; data: unknown }) => localState(x, online);
  const coverage: AskCoverage = {
    chats: remoteState(hits),
    memories: remoteState(memories),
    bots: local(botList),
    skills: local(skills),
    tasks: local(tasks),
    notes: local(notes),
    commands: manifest.isError && commands.isError ? "failed" : local(manifest.data ? manifest : commands),
    places: "searched",
  };
  const pending = coverage.chats === "pending" || coverage.memories === "pending";
  return { groups, coverage: q ? coverageLine(coverage) : "", pending };
}

const dropAsk = (prev: Record<string, unknown>) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== "ask"));

/**
 * Does what a row says, and says whether Ask should close (false: the words are kept, Ask stays).
 * Going somewhere drops `?ask=`, which closes Ask; when Ask pushed its own entry, that entry is
 * replaced, so Back returns to where Ask was opened. When Ask came with the URL, its entry is
 * first replaced by the page without it, so Back never reopens it.
 */
export function useAskPick(): (pick: Pick) => boolean {
  const navigate = useNavigate();
  const own = useRouterState({ select: (st) => st.location.state.layer === "ask" });
  const execSid = useChatSession(EXEC_BOT, undefined).sid;
  // "Ask Cindro" sends the way Cindro's composer does (S05's sender): its bubble shows in that
  // chat on its way, and a refused one stays there with Try again.
  const send = useSendMessage(execSid);
  const client = useQueryClient();
  const { show } = useToasts();
  return useCallback(
    (pick: Pick) => {
      const state = (prev: HistoryState): HistoryState => ({ ...prev, layer: undefined });
      // Ask's own entry is replaced by the target; an entry Ask came with is cleaned first.
      const leave = own ? Promise.resolve() : navigate({ to: ".", search: dropAsk, replace: true, state });
      const go = (to: () => Promise<void>) => { void leave.then(to); };
      const toExec = () => navigate({ to: "/team/$botId", params: { botId: EXEC_BOT }, replace: own, state });
      switch (pick.kind) {
        case "chat":
          go(() => navigate({ to: "/team/$botId/s/$sessionId", params: { botId: pick.botId, sessionId: pick.sessionId }, replace: own, state }));
          return true;
        case "bot":
          go(() => navigate({ to: "/team/$botId", params: { botId: pick.botId }, replace: own, state }));
          return true;
        case "panel":
          openPanelTab(client, pick.botId, pick.tab);
          go(() => navigate({ to: "/team/$botId", params: { botId: pick.botId }, search: { panel: pick.botId }, replace: own, state }));
          return true;
        case "place":
          if (pick.to === "/inbox/$segment") {
            const segment = pick.segment;
            go(() => navigate({ to: "/inbox/$segment", params: { segment }, replace: own, state }));
          } else {
            const to = pick.to;
            go(() => navigate({ to, replace: own, state }));
          }
          return true;
        case "sheet":
          // One entry either way: Ask's own becomes the sheet's (closing it goes back), or the
          // URL's Ask becomes a sheet that closes in place.
          void navigate({
            to: ".",
            search: (prev) => ({ ...dropAsk(prev), sheet: pick.tile }),
            replace: true,
            // A row picked here is focused when its tile's panel opens (S12).
            state: (prev) => ({ ...prev, layer: own ? "sheet" : undefined, row: pick.row }),
          });
          return true;
        case "draft":
        case "ask": {
          if (!execSid) {
            show(t.notReady);
            return false;
          }
          // A /word asked of Cindro goes in the composer, where the / rules run it.
          if (pick.kind === "draft" || pick.text.startsWith("/")) setDraft(execSid, mergeDraft(draftOf(execSid), pick.text), { focus: true });
          else {
            send(pick.text);
            focusComposer(execSid);
          }
          go(toExec);
          return true;
        }
      }
    },
    [navigate, own, execSid, send, client, show],
  );
}
