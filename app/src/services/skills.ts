/**
 * P08: skills and / commands on a bot's page (PLAN P08 build notes). `skills.create` is Core's
 * only save and it overwrites, so a save always sends the skill's own group, description and tags,
 * and a new skill whose name is taken is refused here. Core keeps no skill history, so the app's
 * stand-in is an Undo that saves the previous body back. No skill or command event exists: every
 * change reads the lists again.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { memoryWords as t } from "../copy/strings";
import type { CommandRow, SkillRow } from "../protocol/contractA/methods/composer";
import type { SkillPage } from "../protocol/contractA/methods/memory";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useServices, useToasts } from "./services";

export interface DiffLine {
  op: "same" | "add" | "del";
  text: string;
}

const lines = (s: string) => (s === "" ? [] : s.split("\n"));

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

/**
 * The folder Core writes a skill to (SkillStore::slug over FrontmatterUtil's slugComponent):
 * letters and digits lower-cased, `-` and `_` kept, spaces and `/` as `-`, the rest dropped, runs
 * of `-` collapsed; nothing usable is "skill". Two names with one slug are one skill to Core.
 */
export function skillSlug(name: string): string {
  let out = "";
  for (const ch of name) {
    if (/[\p{L}\p{N}]/u.test(ch)) out += ch.toLowerCase();
    else if (ch === "-" || ch === "_") out += ch;
    else if (/\s/u.test(ch) || ch === "/") out += "-";
  }
  out = out.replace(/-{2,}/g, "-");
  return out || "skill";
}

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

export function useSkillPage(name: string, open: boolean): SkillPage | undefined {
  return useCoreQuery(qk.skillPage(name), (link) => link.call("skills.get", { name }), { when: open }).data;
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
  /** Saves an edit; Undo writes `before` back. */
  const save = useCallback(async (d: SkillDraft, before: string): Promise<boolean> => {
    const ok = await run(() => write(d), d.name);
    if (ok) {
      show(t.skillSaved, {
        label: t.undo,
        run: () => { void write({ ...d, body: before }).then(() => { reread(d.name); }, () => { show(t.skillFailed); }); },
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
    return run(() => write({ ...d, name, group: "self", tags: [] }), name);
  }, [run, write]);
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
 * Use now: Core turns the skill into a message for the chat. It names where the skill lives on
 * Core's computer, which the bot needs and the chat already shows as the person's own words (S05).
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
  const create = useCallback((d: { name: string; description: string; body: string }) => run(() => (link ? link.call("command.create", { name: d.name.trim(), description: d.description.trim(), action_kind: "prompt", body: d.body }) : Promise.resolve())), [run, link]);
  const remove = useCallback((name: string) => run(() => (link ? link.call("command.remove", { name }) : Promise.resolve())), [run, link]);
  const clear = useCallback(() => { setError(undefined); }, []);
  return { busy, error, clear, create, remove };
}
