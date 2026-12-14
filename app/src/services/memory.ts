/**
 * P08: memory on the bot page, the life profile, memory settings and a chat's memory (PLAN P08
 * build notes). Core sends no event for a pin, a share, a replaced life line or settings, so those
 * update the app's own cache. Core's error messages hold paths: each code is worded here instead.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { memoryWords as t } from "../copy/strings";
import type { MemorySettings } from "../protocol/contractA/methods/memory";
import type { MemoryRow } from "../protocol/contractA/methods/panel";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import { EXEC_BOT } from "../store/selectors/activity";
import { useCoreQuery } from "./coreQuery";
import { agoWords } from "./inbox";
import { useServices, useToasts } from "./services";
import { takenBy, useArchivedSkills, useSkills } from "./skills";
import { useSettled } from "./searchFanout";
import { saveText } from "./vault";

export interface UsageRow {
  turn: number;
  epoch: string;
  id: string;
  reason: string;
  text?: string | undefined;
}

/** Usage rows that are not memories: the chat's goal, its mode, skills, episodes and work notes. */
const NOT_MEMORY = /^(goal|mode)$|^(skill|ep|work):/;

/**
 * The memories the newest turn of a chat used. Core lists usage newest first (by row id). Its
 * epoch is an opaque string (a brain switch or a squeeze makes a new one) and its turn count
 * restarts with Core, so neither is ever compared: the first row's (epoch, turn) is the newest.
 */
export function usedThisTurn(rows: readonly UsageRow[]): UsageRow[] {
  const top = rows[0];
  if (!top) return [];
  return rows.filter((r) => r.epoch === top.epoch && r.turn === top.turn && !!r.text && !NOT_MEMORY.test(r.id));
}

/** A refusal in the app's own words (Core's message may hold a path). */
export function memoryRefusal(e: unknown): string {
  return (e instanceof CoreError ? t.refused[e.code] : undefined) ?? t.failed;
}

// ------------------------------------------------------------------ the bot page

/**
 * Core keeps what a bot learns for everyone with no owner ("general"; `memory.list {owner:"user"}`).
 * Cindro's own page lists that pool with its own memories, so nothing a bot learned is out of reach.
 */
const GENERAL = "user";
const byPinThenNew = (a: MemoryRow, b: MemoryRow) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated;

/** The bot's memories, filtered by the Library search, plus Core's matches beyond the list. */
const WEEK_MS = 7 * 24 * 3_600_000;

/** "5 h ago", "just now", "on Dec 5": a time that reads as a whole phrase, not a column cell. */
export function agoPhrase(at: number, now: number): string {
  if (now - at < 60_000) return t.when.now;
  const words = agoWords(at, now);
  return now - at < WEEK_MS ? t.when.ago(words) : t.when.on(words);
}

export interface MemoryRowsView {
  rows: MemoryRow[];
  all: number;
  loaded: boolean;
  /** Core is still being asked about the search. */
  searching: boolean;
}

export function useMemoryRows(botId: string, query: string): MemoryRowsView {
  const isExec = botId === EXEC_BOT;
  const mine = useCoreQuery(qk.botMemory(botId), (link) => link.call("memory.list", { owner: botId, limit: 200 }));
  const general = useCoreQuery(qk.botMemory(GENERAL), (link) => link.call("memory.list", { owner: GENERAL, limit: 200 }), { when: isExec });
  const list = useMemo(() => {
    if (!mine.data) return { data: undefined };
    if (!isExec) return { data: mine.data };
    return { data: { memories: [...mine.data.memories, ...(general.data?.memories ?? [])].sort(byPinThenNew) } };
  }, [mine.data, general.data, isExec]);
  const q = query.trim().toLowerCase();
  // Core is asked once typing pauses, never on every key.
  const settled = useSettled(q);
  const find = useCoreQuery(qk.memoryFind(botId, settled), (link) => link.call("memory.search", { q: settled, limit: 50 }), { when: settled.length >= 2 && settled === q });
  const rows = useMemo(() => {
    const own = list.data?.memories ?? [];
    if (!q) return own;
    const shown = own.filter((m) => m.text.toLowerCase().includes(q));
    const seen = new Set(shown.map((m) => m.id));
    const more = (find.data?.memories ?? []).filter((m) => (m.owner === botId || (isExec && m.owner === "")) && !seen.has(m.id));
    return [...shown, ...more.map((m) => ({ id: m.id, text: m.text, kind: m.kind ?? "", tags: [], owner: m.owner, shared: m.shared, pinned: m.pinned ?? false, updated: m.updated, provenance: "", domain: m.domain }))];
  }, [list.data, find.data, q, botId, isExec]);
  // Still asking Core: a search with no local hit isn't "nothing" yet.
  const searching = q.length >= 2 && (settled !== q || find.isFetching);
  return { rows, all: list.data?.memories.length ?? 0, loaded: list.data !== undefined, searching };
}

export interface Outcome {
  busy: boolean;
  error: string | undefined;
}

/** One memory change that waits for Core and says why it was refused. */
function useMemoryCall() {
  const [state, setState] = useState<Outcome>({ busy: false, error: undefined });
  const begin = useCallback(() => { setState({ busy: true, error: undefined }); }, []);
  const done = useCallback((error?: string) => { setState({ busy: false, error }); }, []);
  return { state, begin, done };
}

/** Runs an Undo's call; the lists are read again, or the toast says it couldn't. */
function useUndo() {
  const client = useQueryClient();
  const { show } = useToasts();
  return useCallback((label: string, call: () => Promise<unknown>) => {
    show(label, {
      label: t.undo,
      run: () => {
        call().then(
          () => { void client.invalidateQueries({ queryKey: qk.memory() }); void client.invalidateQueries({ queryKey: qk.memoryMore() }); },
          () => { show(t.undoFailed); },
        );
      },
    });
  }, [client, show]);
}

export function useAddMemory(botId: string) {
  const { link } = useServices();
  const client = useQueryClient();
  const undo = useUndo();
  const { state, begin, done } = useMemoryCall();
  const add = useCallback(async (text: string): Promise<boolean> => {
    if (!link || !text.trim()) return false;
    begin();
    try {
      const { id } = await link.call("memory.add", { text: text.trim(), owner: botId });
      void client.invalidateQueries({ queryKey: qk.memory() });
      undo(t.remembered, () => link.call("memory.remove", { id }));
      done();
      return true;
    } catch (e) {
      done(memoryRefusal(e));
      return false;
    }
  }, [link, botId, client, begin, done, undo]);
  return { ...state, add };
}

/** Fix wording (memory.edit) or It's changed (memory.supersede). */
export function useRewordMemory(kind: "edit" | "supersede") {
  const { link } = useServices();
  const client = useQueryClient();
  const undo = useUndo();
  const { state, begin, done } = useMemoryCall();
  /** `before` is the wording now: Fix wording's Undo puts it back. (It's changed keeps it as an earlier version.) */
  const save = useCallback(async (id: string, text: string, before: string): Promise<boolean> => {
    if (!link || !text.trim()) return false;
    begin();
    try {
      await (kind === "edit" ? link.call("memory.edit", { id, text: text.trim() }) : link.call("memory.supersede", { id, text: text.trim() }));
      void client.invalidateQueries({ queryKey: qk.memory() });
      void client.invalidateQueries({ queryKey: qk.memoryMore() });
      if (kind === "edit") undo(t.reworded, () => link.call("memory.edit", { id, text: before }));
      done();
      return true;
    } catch (e) {
      done(memoryRefusal(e));
      return false;
    }
  }, [link, kind, client, begin, done, undo]);
  return { ...state, save };
}

export function useForgetMemory() {
  const { link } = useServices();
  const client = useQueryClient();
  const { state, begin, done } = useMemoryCall();
  const forget = useCallback(async (id: string): Promise<boolean> => {
    if (!link) return false;
    begin();
    try {
      await link.call("memory.remove", { id });
      void client.invalidateQueries({ queryKey: qk.memory() });
      done();
      return true;
    } catch (e) {
      done(memoryRefusal(e));
      return false;
    }
  }, [link, client, begin, done]);
  return { ...state, forget };
}

/**
 * Pin and share at once (BRIEF: safe changes are optimistic with an honest rollback). Core sends
 * no event for either, so on success the app's caches are patched; on a refusal Core's own value
 * is read back (two quick refusals must end where Core is, not where the app guessed).
 */
export function useMemoryFlags() {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const set = useCallback(async (m: MemoryRow, flag: "pinned" | "shared", on: boolean): Promise<boolean> => {
    if (!link) return false;
    try {
      await (flag === "pinned" ? link.call("memory.pin", { id: m.id, pinned: on }) : link.call("memory.share", { id: m.id, shared: on }));
      const patch = (rows: MemoryRow[]) => rows.map((r) => (r.id === m.id ? { ...r, [flag]: on } : r));
      client.setQueriesData<{ memories: MemoryRow[] }>({ queryKey: qk.botMemoryAll() }, (d) => (d ? { ...d, memories: patch(d.memories) } : d));
      client.setQueriesData<{ memories: MemoryRow[] }>({ queryKey: [...qk.memoryMore(), "find"] }, (d) => (d ? { ...d, memories: patch(d.memories) } : d));
      return true;
    } catch {
      show(t.pinFailed);
      void client.invalidateQueries({ queryKey: qk.botMemoryAll() });
      void client.invalidateQueries({ queryKey: [...qk.memoryMore(), "find"] });
      return false;
    }
  }, [link, client, show]);
  return set;
}

interface VersionLike {
  memory_id: string;
  text: string;
  at: number;
  by?: string | undefined;
  kind: string;
}

/**
 * Earlier versions as the person sees them, newest first. After "It's changed" Core lists the old
 * wording twice: as the replaced row and as a revision row with the same text (a Core gap). It is
 * shown once, as replaced, with who replaced it.
 */
export function earlierVersions<T extends VersionLike>(rows: readonly T[]): T[] {
  const out: T[] = [];
  const at = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.memory_id}\n${r.text}`;
    const i = at.get(key);
    const had = i === undefined ? undefined : out[i];
    if (i === undefined || !had) {
      at.set(key, out.length);
      out.push(r);
      continue;
    }
    const keep = had.kind === "superseded" ? had : r;
    const other = keep === had ? r : had;
    out[i] = { ...keep, by: keep.by ?? other.by };
  }
  return out.sort((a, b) => b.at - a.at);
}

export function useRevisions(id: string, open: boolean) {
  const q = useCoreQuery(qk.memoryVersions(id), (link) => link.call("memory.revisions", { id }), { when: open });
  const rows = useMemo(() => earlierVersions(q.data?.revisions ?? []), [q.data]);
  return { rows, loaded: q.data !== undefined };
}

/** One memory as Core has it now (a review's "was"): still being read, read, or gone. */
export function useMemoryOne(id: string | undefined): { row: MemoryRow | undefined; state: "loading" | "ready" | "gone" } {
  const q = useCoreQuery(qk.memoryOne(id ?? ""), (link) => link.call("memory.get", { id: id ?? "" }), { when: !!id });
  return { row: q.data, state: q.data ? "ready" : q.isError ? "gone" : "loading" };
}

/** What a review would do, read from its payload: never the method name or the session. */
export type ReviewShape =
  | { kind: "change"; id: string; now: string }
  | { kind: "forget"; id: string }
  | { kind: "newSkill"; name: string; what: string }
  | { kind: "skillChange"; name: string }
  | { kind: "other" };

export function reviewShape(payload: Readonly<Record<string, unknown>>): ReviewShape {
  const str = (k: string) => (typeof payload[k] === "string" ? payload[k] : "");
  switch (str("_method")) {
    case "memory.edit":
    case "memory.supersede":
      return str("id") ? { kind: "change", id: str("id"), now: str("text") } : { kind: "other" };
    case "memory.remove":
      return str("id") ? { kind: "forget", id: str("id") } : { kind: "other" };
    case "skills.create":
      return { kind: "newSkill", name: str("name"), what: str("description") };
    case "skills.edit":
      return { kind: "skillChange", name: str("name") };
    default:
      return { kind: "other" };
  }
}

/** How a review reads: what it does in words, what it was, and whether Approve is offered. */
export type ReviewView =
  | { kind: "change"; now: string; was: string | undefined; state: "loading" | "ready" | "gone" }
  | { kind: "forget"; was: string | undefined; state: "loading" | "ready" | "gone" }
  | { kind: "newSkill"; name: string; what: string }
  | { kind: "replaceSkill"; name: string; was: string; now: string }
  | { kind: "skillChange"; name: string }
  | { kind: "other" };

/**
 * A review as the person reads it. A memory change or forget reads the memory from Core first
 * (Approve waits for it; a memory already gone offers only Not now). A new skill whose folder
 * name is taken would overwrite that skill, so it reads as a replacement with what it was. Core
 * can't apply a skill change (no `skills.edit`): only Not now.
 */
export function useReview(payload: Readonly<Record<string, unknown>>): { view: ReviewView; canApply: boolean } {
  const shape = reviewShape(payload);
  const memId = shape.kind === "change" || shape.kind === "forget" ? shape.id : undefined;
  const mem = useMemoryOne(memId);
  const isSkill = shape.kind === "newSkill";
  const active = useSkills(isSkill);
  const archived = useArchivedSkills(isSkill);
  switch (shape.kind) {
    case "change":
      return { view: { kind: "change", now: shape.now, was: mem.row?.text, state: mem.state }, canApply: mem.state !== "gone" };
    case "forget":
      return { view: { kind: "forget", was: mem.row?.text, state: mem.state }, canApply: mem.state === "ready" };
    case "newSkill": {
      const rows = [...active.rows, ...archived.rows];
      const had = takenBy(shape.name, rows.map((k) => k.name));
      const old = had === undefined ? undefined : rows.find((k) => k.name === had);
      return old
        ? { view: { kind: "replaceSkill", name: shape.name, was: old.description, now: shape.what }, canApply: true }
        : { view: { kind: "newSkill", name: shape.name, what: shape.what }, canApply: true };
    }
    case "skillChange":
      return { view: { kind: "skillChange", name: shape.name }, canApply: false };
    case "other":
      return { view: { kind: "other" }, canApply: true };
  }
}

// ------------------------------------------------------------------ what Cindro knows about you

export function useLife(): { groups: Record<string, MemoryRow[]>; loaded: boolean } {
  const q = useCoreQuery(qk.memoryLife(), (link) => link.call("memory.life", {}));
  return { groups: q.data?.life ?? {}, loaded: q.data !== undefined };
}

export function useSetLife() {
  const { link } = useServices();
  const client = useQueryClient();
  const undo = useUndo();
  const { state, begin, done } = useMemoryCall();
  /** Change (`replaces` the line whose words were `before`) or Add; Undo puts the old line back or forgets the new one. */
  const save = useCallback(async (text: string, kind: string, replaces?: { id: string; before: string }): Promise<boolean> => {
    if (!link || !text.trim()) return false;
    begin();
    try {
      const { id } = await link.call("memory.life.set", { text: text.trim(), kind, ...(replaces ? { replaces: replaces.id } : {}) });
      // A replaced line sends no event.
      void client.invalidateQueries({ queryKey: qk.memoryMore() });
      void client.invalidateQueries({ queryKey: qk.memory() });
      if (replaces) undo(t.lifeChanged, () => link.call("memory.life.set", { text: replaces.before, kind, replaces: id }));
      else undo(t.lifeAdded, () => link.call("memory.remove", { id }));
      done();
      return true;
    } catch (e) {
      done(memoryRefusal(e));
      return false;
    }
  }, [link, client, begin, done, undo]);
  return { ...state, save };
}

export function useMemorySettings() {
  const { link } = useServices();
  const client = useQueryClient();
  const q = useCoreQuery(qk.memorySettings(), (l) => l.call("memory.settings.get", {}));
  const { show } = useToasts();
  const { state, begin, done } = useMemoryCall();
  /** `undo` (the settings as they were) offers an Undo toast: the Never keep words. */
  const set = useCallback(async (patch: Partial<MemorySettings>, undo?: Partial<MemorySettings>): Promise<boolean> => {
    if (!link) return false;
    begin();
    try {
      // The answer holds worker paths: it is dropped, and the two settings are read again.
      await link.call("memory.settings.set", patch);
      client.setQueryData<MemorySettings>(qk.memorySettings(), (d) => (d ? { ...d, ...patch } : d));
      void client.invalidateQueries({ queryKey: qk.memorySettings() });
      // A new "Forget after" sweeps old memories at once, and Core says nothing about it: every
      // memory list (each bot's, searches, the life profile) is read again.
      if (patch.retention_days !== undefined) {
        void client.invalidateQueries({ queryKey: qk.memory() });
        void client.invalidateQueries({ queryKey: qk.memoryMore() });
      }
      if (undo) {
        show(t.neverKeepSaved, {
          label: t.undo,
          run: () => {
            link.call("memory.settings.set", undo).then(
              () => { client.setQueryData<MemorySettings>(qk.memorySettings(), (d) => (d ? { ...d, ...undo } : d)); },
              () => { show(t.undoFailed); },
            );
          },
        });
      }
      done();
      return true;
    } catch {
      done(t.settingsFailed);
      return false;
    }
  }, [link, client, begin, done, show]);
  return { settings: q.data, ...state, set };
}

export type ExportState = "idle" | "saving" | "saved" | "error";

/** The copy's file name, dated by the person's own calendar (not UTC's). */
export function exportName(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `cindro-memories-${String(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}.json`;
}

/** Every memory, straight from Core's answer to a file: never cached, never sent with a request id. */
export function useMemoryExport() {
  const { link } = useServices();
  const [state, setState] = useState<ExportState>("idle");
  const save = useCallback(async () => {
    if (!link) return;
    setState("saving");
    try {
      const r = await link.call("memory.export", {});
      saveText(exportName(new Date()), JSON.stringify(r, null, 2), "application/json");
      setState("saved");
    } catch {
      setState("error");
    }
  }, [link]);
  return { state, save };
}

// ------------------------------------------------------------------ a chat's memory

export interface ChatMemory {
  used: UsageRow[];
  percent: number | undefined;
  squeezes: { id: string; ts: number; summary: string }[];
  episodes: { id: number; title: string; ts: number }[];
}

/** What the newest turn used (read again on `context.meter`, and when the chip opens). */
export function useChatMemoryUsed(sid: string | undefined): UsageRow[] {
  const q = useCoreQuery([...qk.memoryChat(sid ?? ""), "usage"], (link) => link.call("memory.usage", { session: sid ?? "" }), { when: !!sid });
  return useMemo(() => usedThisTurn(q.data?.usage ?? []), [q.data]);
}

/** How full the chat is, its squeezes and its episodes: read only while the chip is open. */
export function useChatMemory(sid: string | undefined, open: boolean): Omit<ChatMemory, "used"> {
  const when = !!sid && open;
  const s = sid ?? "";
  const budget = useCoreQuery([...qk.memoryChat(s), "budget"], (link) => link.call("context.budget", { session: s }), { when });
  const squeezes = useCoreQuery([...qk.memoryChat(s), "compactions"], (link) => link.call("memory.compactions", { session: s }), { when });
  const timeline = useCoreQuery([...qk.memoryChat(s), "timeline"], (link) => link.call("memory.timeline", { session: s, limit: 20 }), { when });
  return {
    percent: budget.data?.percent,
    squeezes: (squeezes.data?.compactions ?? []).map((c) => ({ id: String(c.id), ts: c.ts, summary: c.summary })),
    episodes: (timeline.data?.episodes ?? []).map((e) => ({ id: e.id, title: e.title, ts: e.ts })),
  };
}
