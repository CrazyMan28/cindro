/**
 * P08: skills and / commands on a bot's page (PLAN P08 build notes). `skills.create` is Core's
 * only save and it overwrites, so a save always sends the skill's own group, description and tags,
 * and a new skill whose name is taken (by Core's folder slug) is refused here. Core keeps no skill
 * history, so the app's stand-in is an Undo that saves the previous skill back. No skill or command event exists: every
 * change reads the lists again.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { memoryWords as t } from "../copy/strings";
import type { CommandRow, SkillRow } from "../protocol/contractA/methods/composer";
import type { SkillPage } from "../protocol/contractA/methods/memory";
import { CoreError } from "../protocol/contractA/errors";
import { skillSlug } from "../protocol/contractA/skillSlug";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useServices, useToasts } from "./services";

export interface DiffLine {
  op: "same" | "add" | "del";
  text: string;
}

const lines = (s: string) => (s === "" ? [] : s.split("\n"));

/** A diff with long unchanged runs folded into a count, so the changes show without scrolling. */
export type FoldedLine = DiffLine | { op: "fold"; count: number };

/**
 * Folds every unchanged run, keeping `context` lines next to each change. A fold of two lines
 * or fewer would save nothing, so those stay.
 */
export function foldSame(diff: readonly DiffLine[], context = 1): FoldedLine[] {
  const out: FoldedLine[] = [];
  let i = 0;
  while (i < diff.length) {
    const d = diff[i];
    if (d === undefined) break;
    if (d.op !== "same") {
      out.push(d);
      i++;
      continue;
    }
    let j = i;
    while (diff[j]?.op === "same") j++;
    const run = diff.slice(i, j);
    const lead = i === 0 ? 0 : context;
    const tail = j === diff.length ? 0 : context;
    const hidden = run.length - lead - tail;
    if (hidden > 2) out.push(...run.slice(0, lead), { op: "fold", count: hidden }, ...run.slice(run.length - tail));
    else out.push(...run);
    i = j;
  }
  return out;
}

/** Line-by-line changes from `before` to `after` (longest common subsequence). */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = lines(before);
  const b = lines(after);
  // lcs[i][j] = the longest common run of a[i..] and b[j..].
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lcs[i] as number[];
      const next = lcs[i + 1] as number[];
      row[j] = a[i] === b[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const ai = a[i];
    const bj = b[j];
    if (ai !== undefined && bj !== undefined && ai === bj) {
      out.push({ op: "same", text: ai });
      i++;
      j++;
    } else if (bj !== undefined && (ai === undefined || (lcs[i]?.[j + 1] ?? 0) > (lcs[i + 1]?.[j] ?? 0))) {
      out.push({ op: "add", text: bj });
      j++;
    } else if (ai !== undefined) {
      out.push({ op: "del", text: ai });
      i++;
    }
  }
  return out;
}

export { skillSlug };

/** The existing skill Core would overwrite with a skill named `name`, if any. */
export function takenBy(name: string, names: readonly string[]): string | undefined {
  const slug = skillSlug(name.trim());
  return names.find((n) => skillSlug(n) === slug);
}

const skillRefusal = (e: unknown): string => (e instanceof CoreError ? t.skillRefused[e.code] : undefined) ?? t.skillFailed;

export function useSkills(when = true): { rows: SkillRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.skills(), (link) => link.call("skills.list", {}), { when });
  return { rows: q.data?.skills ?? [], loaded: q.data !== undefined };
}

export function useArchivedSkills(open: boolean): { rows: SkillRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.skillsArchived(), (link) => link.call("skills.list_archived", {}), { when: open });
  return { rows: q.data?.skills ?? [], loaded: q.data !== undefined };
}

/** A skill's page: read, still reading, or refused (said in the app's words, with a retry). */
export function useSkillPage(name: string, open: boolean): { page: SkillPage | undefined; error: string | undefined; retry: () => void } {
  const q = useCoreQuery(qk.skillPage(name), (link) => link.call("skills.get", { name }), { when: open });
  const { refetch } = q;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { page: q.data, error: q.isError && !q.isFetching ? skillRefusal(q.error) : undefined, retry };
}

export interface SkillDraft {
  name: string;
  group: string;
  description: string;
  tags: string[];
  body: string;
}

/** Every skill change: save (with Undo), new, keep, bring back, delete. */
export function useSkillActions() {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const reread = useCallback((name?: string) => {
    void client.invalidateQueries({ queryKey: qk.skills() });
    if (name) void client.invalidateQueries({ queryKey: qk.skillPage(name) });
  }, [client]);
  const run = useCallback(async (call: () => Promise<unknown>, name?: string): Promise<boolean> => {
    setBusy(true);
    setError(undefined);
    try {
      await call();
      reread(name);
      return true;
    } catch (e) {
      setError(skillRefusal(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, [reread]);
  const write = useCallback((d: SkillDraft) => {
    if (!link) return Promise.reject(new Error("no link"));
    return link.call("skills.create", { name: d.name, group: d.group, description: d.description, tags: d.tags, body: d.body });
  }, [link]);
  /** Saves an edit; Undo writes the whole skill as it was (`before`) back. */
  const save = useCallback(async (d: SkillDraft, before: SkillDraft): Promise<boolean> => {
    const ok = await run(() => write(d), d.name);
    if (ok) {
      show(t.skillSaved, {
        label: t.undo,
        run: () => { void write(before).then(() => { reread(before.name); }, () => { show(t.skillFailed); }); },
      });
    }
    return ok;
  }, [run, write, show, reread]);
  const create = useCallback(async (d: Omit<SkillDraft, "group" | "tags">, taken: readonly string[]): Promise<boolean> => {
    const name = d.name.trim();
    // Core writes the skill to its folder name and overwrites what is there: refuse here.
    const had = takenBy(name, taken);
    if (had !== undefined) {
      setError(t.taken(had));
      return false;
    }
    const ok = await run(() => write({ ...d, name, group: "self", tags: [] }), name);
    if (ok && link) {
      show(t.skillMade(name), {
        label: t.undo,
        run: () => { link.call("skills.remove", { name }).then(() => { reread(name); }, () => { show(t.undoFailed); }); },
      });
    }
    return ok;
  }, [run, write, link, show, reread]);
  const keep = useCallback((name: string, pinned: boolean) => run(() => (link ? link.call("skills.pin", { name, pinned }) : Promise.reject(new Error("no link")))), [run, link]);
  const remove = useCallback((name: string) => run(() => (link ? link.call("skills.remove", { name }) : Promise.reject(new Error("no link"))), name), [run, link]);
  const bringBack = useCallback(async (name: string) => {
    const ok = await run(() => (link ? link.call("skills.unarchive", { name }) : Promise.reject(new Error("no link"))));
    if (ok) void client.invalidateQueries({ queryKey: qk.skillsArchived() });
    return ok;
  }, [run, link, client]);
  const clear = useCallback(() => { setError(undefined); }, []);
  return { busy, error, clear, save, create, keep, remove, bringBack };
}

/**
 * Use now: Core turns the skill into a message for the chat. The bot needs all of it (it names the
 * skill's folder on Core's computer); the chat shows it only as "Used the skill …" (thread.ts).
 */
export function useSkillNow(send: (text: string) => void): (name: string) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((name: string) => {
    if (!link) return;
    link.call("skills.invoke", { name }).then((r) => { send(r.message); }, () => { show(t.skillFailed); });
  }, [link, send, show]);
}

// ------------------------------------------------------------------ / commands

export function useCommands(): { rows: CommandRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.commands(), (link) => link.call("command.list", {}));
  return { rows: q.data?.commands ?? [], loaded: q.data !== undefined };
}

/** Core tells only its own computer about a command change, so the lists are read again here. */
export function useCommandActions() {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const run = useCallback(async (call: () => Promise<unknown>): Promise<boolean> => {
    if (!link) return false;
    setBusy(true);
    setError(undefined);
    try {
      await call();
      void client.invalidateQueries({ queryKey: qk.commands() });
      void client.invalidateQueries({ queryKey: qk.manifest() });
      return true;
    } catch (e) {
      setError(e instanceof CoreError && e.code === "invalid_command" ? t.commandTaken : t.commandFailed);
      return false;
    } finally {
      setBusy(false);
    }
  }, [link, client]);
  const create = useCallback(async (d: { name: string; description: string; body: string }) => {
    const name = d.name.trim();
    const ok = await run(() => (link ? link.call("command.create", { name, description: d.description.trim(), action_kind: "prompt", body: d.body }) : Promise.resolve()));
    if (ok && link) {
      // Core names the command by its slug; removing by the name typed finds it the same way.
      show(t.commandMade(name), {
        label: t.undo,
        run: () => { link.call("command.remove", { name }).then(() => { void client.invalidateQueries({ queryKey: qk.commands() }); }, () => { show(t.undoFailed); }); },
      });
    }
    return ok;
  }, [run, link, show, client]);
  const remove = useCallback((name: string) => run(() => (link ? link.call("command.remove", { name }) : Promise.resolve())), [run, link]);
  const clear = useCallback(() => { setError(undefined); }, []);
  return { busy, error, clear, create, remove };
}
