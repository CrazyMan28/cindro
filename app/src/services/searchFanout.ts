/**
 * Ask's search (S10, DESIGN §6.9). Core has no `search.*` yet (FEATURES gap), so Ask fans out:
 * local sources (bots, chat titles, skills, tasks, notes, the app's places, the manifest's
 * commands and pages, the Cindro sheet's tiles) are filtered in memory from cached reads and show
 * on the first keystroke; `session.search` and `memory.search` run after a short pause and their
 * groups stream in. The coverage line says what was searched, honestly.
 */
import type { HistoryState } from "@tanstack/history";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ask as t, pages, settings as settingsCopy, shell } from "../copy/strings";
import { tokens } from "../design/tokens";
import type { LinkRole } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import { hiddenHere, rowLabel, SETTINGS_ROWS } from "../screens/settings/registry";
import { EXEC_BOT } from "../store/selectors/activity";
import { useBotRows } from "./bots";
import { useChatSession } from "./chat";
import { setDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { useServices, useToasts } from "./services";

export type GroupKey = "chats" | "bots" | "memories" | "skills" | "tasks" | "notes" | "pages" | "commands" | "settings";
export const GROUP_ORDER: readonly GroupKey[] = ["chats", "bots", "memories", "skills", "tasks", "notes", "pages", "commands", "settings"];

type Tile = keyof typeof shell.sheetTiles;

/** What picking a row does. */
export type Pick =
  | { kind: "chat"; botId: string; sessionId: string }
  | { kind: "bot"; botId: string }
  | { kind: "panel"; botId: string }
  | { kind: "place"; to: "/home" | "/team" }
  | { kind: "place"; to: "/inbox/$segment"; segment: string }
  | { kind: "draft"; text: string }
  | { kind: "sheet"; tile: Tile; row?: string }
  | { kind: "ask"; text: string };

export interface Hit {
  id: string;
  title: string;
  detail?: string;
  pick: Pick;
}

export interface Group {
  key: GroupKey;
  hits: Hit[];
}

export interface Sources {
  bots: readonly { id: string; name: string }[];
  sessions: readonly { id: string; title: string; standing_bot_id: string }[];
  skills: readonly { name: string; description?: string | undefined }[];
  tasks: readonly { id: string; title: string; owner_agent?: string | undefined }[];
  notes: readonly { id: string; title: string; body?: string | undefined }[];
  commands: readonly { name: string; kind: string; description?: string | undefined; target?: string | undefined; alias_of?: string | undefined }[];
  pages: readonly { id: string; title: string }[];
  /** This device's role: host-only Settings rows are not offered where Core refuses them (X8). */
  role?: LinkRole;
}

export interface Remote {
  hits?: readonly { session_id: string; session_title: string; seq: number; ev: { text: string } }[];
  memories?: readonly { id: string; text: string; owner: string }[];
}

/** Rows a group shows at most. */
export const PER_GROUP = 5;
/** Remote sources wait for this many characters. */
export const MIN_REMOTE = 2;

/** 0: a word starts with it; 1: the title holds it; 2: only the detail does; undefined: no match. */
function rank(q: string, title: string, ...more: (string | undefined)[]): number | undefined {
  const lt = title.toLowerCase();
  const at = lt.indexOf(q);
  if (at === 0 || (at > 0 && /[^\p{L}\p{N}]/u.test(lt.charAt(at - 1)))) return 0;
  if (at > 0) return 1;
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

const PLACES: readonly { id: string; title: string; pick: Pick }[] = [
  { id: "home", title: t.places.home, pick: { kind: "place", to: "/home" } },
  { id: "team", title: t.places.team, pick: { kind: "place", to: "/team" } },
  { id: "inbox", title: t.places.inbox, pick: { kind: "place", to: "/inbox/$segment", segment: "needs-you" } },
  { id: "needs-you", title: t.places.needsYou, pick: { kind: "place", to: "/inbox/$segment", segment: "needs-you" } },
  { id: "updates", title: t.places.updates, pick: { kind: "place", to: "/inbox/$segment", segment: "updates" } },
  { id: "messages", title: t.places.messages, pick: { kind: "place", to: "/inbox/$segment", segment: "messages" } },
];

const TILES = Object.keys(shell.sheetTiles) as Tile[];

function commandPick(c: Sources["commands"][number]): Pick {
  if (c.kind === "navigate") {
    if (c.target === "home") return { kind: "place", to: "/home" };
    if (c.target === "settings") return { kind: "sheet", tile: "you" };
    if (c.target === "chat") return { kind: "bot", botId: EXEC_BOT };
  }
  return { kind: "draft", text: `/${c.name} ` };
}

/** Every group with a match for `q`, in GROUP_ORDER, at most PER_GROUP rows each. */
export function buildGroups(query: string, src: Sources, remote: Remote): Group[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const botOf = new Map(src.sessions.map((s) => [s.id, s.standing_bot_id || EXEC_BOT]));

  const chats = ranked(q, src.sessions, (s) => [s.title], (s) => ({ id: `chat:${s.id}`, title: s.title, pick: { kind: "chat", botId: s.standing_bot_id || EXEC_BOT, sessionId: s.id } }));
  const said = new Map<string, string>();
  for (const h of remote.hits ?? []) if (!said.has(h.session_id) && h.ev.text) said.set(h.session_id, h.ev.text);
  const titled = new Set(chats.map((c) => c.id));
  for (const c of chats) {
    const words = said.get(c.id.slice("chat:".length));
    if (words) c.detail = words;
  }
  for (const h of remote.hits ?? []) {
    const id = `chat:${h.session_id}`;
    if (titled.has(id)) continue;
    titled.add(id);
    const title = h.session_title || src.sessions.find((s) => s.id === h.session_id)?.title || t.groups.chats;
    const detail = said.get(h.session_id);
    chats.push({ id, title, ...(detail ? { detail } : {}), pick: { kind: "chat", botId: botOf.get(h.session_id) ?? EXEC_BOT, sessionId: h.session_id } });
  }

  const all: Record<GroupKey, Hit[]> = {
    chats,
    bots: ranked(q, src.bots, (b) => [b.name], (b) => ({ id: `bot:${b.id}`, title: b.name, pick: { kind: "bot", botId: b.id } })),
    memories: (remote.memories ?? []).map((m) => ({ id: `memory:${m.id}`, title: m.text, pick: { kind: "panel", botId: m.owner || EXEC_BOT } })),
    skills: ranked(q, src.skills, (s) => [s.name, s.description], (s) => ({ id: `skill:${s.name}`, title: `/${s.name}`, ...(s.description ? { detail: s.description } : {}), pick: { kind: "draft", text: `/${s.name} ` } })),
    tasks: ranked(q, src.tasks, (k) => [k.title], (k) => ({ id: `task:${k.id}`, title: k.title, pick: { kind: "panel", botId: k.owner_agent || EXEC_BOT } })),
    notes: ranked(q, src.notes, (n) => [n.title, n.body], (n) => ({ id: `note:${n.id}`, title: n.title, pick: { kind: "panel", botId: EXEC_BOT } })),
    pages: [
      ...ranked(q, PLACES, (p) => [p.title], (p) => ({ id: `place:${p.id}`, title: p.title, pick: p.pick })),
      ...ranked(q, src.pages, (p) => [p.title], (p) => ({ id: `page:${p.id}`, title: p.title, pick: { kind: "draft", text: t.showPage(p.title) } })),
    ],
    commands: ranked(
      q,
      src.commands.filter((c) => !c.alias_of),
      (c) => [c.name, c.description],
      (c) => ({ id: `command:${c.name}`, title: `/${c.name}`, ...(c.description ? { detail: c.description } : {}), pick: commandPick(c) }),
    ),
    settings: ranked(
      q,
      TILES,
      (k) => [shell.sheetTiles[k].title, shell.sheetTiles[k].hint],
      (k) => ({ id: `tile:${k}`, title: shell.sheetTiles[k].title, detail: shell.sheetTiles[k].hint, pick: { kind: "sheet", tile: k } }),
    ).concat(
      // The sheet's rows after its tiles (S12): a pick opens the row's tile with the row focused.
      ranked(
        q,
        SETTINGS_ROWS.filter((r) => !src.role || !hiddenHere(r, src.role)),
        (r) => [rowLabel(r), settingsCopy.rows[r.id].words],
        (r) => ({ id: `row:${r.id}`, title: rowLabel(r), detail: shell.sheetTiles[r.tile].title, pick: { kind: "sheet", tile: r.tile, row: r.id } }),
      ),
    ),
  };
  return GROUP_ORDER.map((key) => ({ key, hits: all[key].slice(0, PER_GROUP) })).filter((g) => g.hits.length > 0);
}

/** The honest coverage line: what was searched, what Core couldn't, what isn't searchable yet. */
export const coverageLine = (failed: readonly GroupKey[]): string => t.coverage(failed);

// ------------------------------------------------------------------ hooks

/** `q`, once typing pauses (`timing.searchWait`). */
function useSettled(q: string): string {
  const [settled, setSettled] = useState(q);
  useEffect(() => {
    const id = window.setTimeout(() => { setSettled(q); }, tokens.timing.searchWait);
    return () => { window.clearTimeout(id); };
  }, [q]);
  return settled;
}

const NONE: readonly never[] = [];

/** Ask's groups for `query`: local ones at once, chats and memories when Core answers. */
export function useAskSearch(query: string): { groups: Group[]; coverage: string } {
  const q = query.trim();
  const settled = useSettled(q).trim();
  const remoteOn = settled.length >= MIN_REMOTE && settled === q;
  const sessions = useCoreQuery(qk.sessions(), (l) => l.call("session.list", {}));
  const skills = useCoreQuery(qk.skills(), (l) => l.call("skills.list", {}));
  const tasks = useCoreQuery(qk.tasks(), (l) => l.call("task.list", {}));
  const notes = useCoreQuery(qk.notes(), (l) => l.call("notes.list", {}));
  const manifest = useCoreQuery(qk.manifest(), (l) => l.call("ui.manifest.get", {}));
  const bots = useBotRows();
  const { link } = useServices();
  const role = link?.role;
  const hits = useCoreQuery(qk.searchChats(settled), (l) => l.call("session.search", { q: settled, limit: 20 }), { when: remoteOn });
  const memories = useCoreQuery(qk.searchMemories(settled), (l) => l.call("memory.search", { q: settled, limit: PER_GROUP }), { when: remoteOn });

  const src = useMemo<Sources>(
    () => ({
      bots: (bots ?? []).map((b) => ({ id: b.id, name: b.name })),
      sessions: sessions.data?.sessions ?? NONE,
      skills: skills.data?.skills ?? NONE,
      tasks: (tasks.data?.tasks ?? NONE).map((k) => ({ id: k.id, title: k.title, owner_agent: k.owner_agent })),
      notes: notes.data?.notes ?? NONE,
      commands: manifest.data?.commands ?? NONE,
      pages: manifest.data?.pages ?? NONE,
      ...(role ? { role } : {}),
    }),
    [bots, sessions.data, skills.data, tasks.data, notes.data, manifest.data, role],
  );
  const showRemote = q.length >= MIN_REMOTE;
  const hitRows = showRemote && remoteOn ? hits.data?.hits : undefined;
  const memoryRows = showRemote && remoteOn ? memories.data?.memories : undefined;
  const groups = useMemo(() => buildGroups(q, src, { ...(hitRows ? { hits: hitRows } : {}), ...(memoryRows ? { memories: memoryRows } : {}) }), [q, src, hitRows, memoryRows]);
  const failed: GroupKey[] = [...(hits.isError ? (["chats"] as const) : []), ...(memories.isError ? (["memories"] as const) : [])];
  return { groups, coverage: coverageLine(failed) };
}

/**
 * Does what a row says. Going somewhere drops `?ask=`, which closes Ask; when Ask pushed its own
 * entry, that entry is replaced, so Back returns to where Ask was opened.
 */
export function useAskPick(): (pick: Pick) => void {
  const navigate = useNavigate();
  const own = useRouterState({ select: (st) => st.location.state.layer === "ask" });
  const execSid = useChatSession(EXEC_BOT, undefined);
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback(
    (pick: Pick) => {
      const replace = own;
      const state = (prev: HistoryState): HistoryState => ({ ...prev, layer: undefined });
      switch (pick.kind) {
        case "chat":
          void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: pick.botId, sessionId: pick.sessionId }, replace, state });
          break;
        case "bot":
          void navigate({ to: "/team/$botId", params: { botId: pick.botId }, replace, state });
          break;
        case "panel":
          void navigate({ to: "/team/$botId", params: { botId: pick.botId }, search: { panel: pick.botId }, replace, state });
          break;
        case "place":
          if (pick.to === "/inbox/$segment") void navigate({ to: pick.to, params: { segment: pick.segment }, replace, state });
          else void navigate({ to: pick.to, replace, state });
          break;
        case "sheet":
          void navigate({
            to: ".",
            search: (prev) => ({ ...Object.fromEntries(Object.entries(prev).filter(([k]) => k !== "ask")), sheet: pick.tile }),
            replace,
            state: (prev) => ({ ...prev, layer: "sheet", row: pick.row }),
          });
          break;
        case "draft":
          if (execSid) setDraft(execSid, pick.text);
          void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT }, replace, state });
          break;
        case "ask":
          if (link && execSid) link.send({ session_id: execSid, text: pick.text }).catch(() => { show(pages.chat.sendFailed); });
          void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT }, replace, state });
          break;
      }
    },
    [navigate, own, execSid, link, show],
  );
}
