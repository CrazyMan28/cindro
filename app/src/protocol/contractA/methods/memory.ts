/**
 * P08: memory, a chat's memory, skills and / commands, as a live jarvisd answers them
 * (ControlServerMemory, SkillStore, the command handlers; PLAN P08 build notes).
 *
 * What the app must never show or keep is left out of each answer here: skill paths, a command's
 * target, an episode's evidence and session, Core's memory settings internals and the worker paths
 * `memory.settings.set` answers with. Reads are never `mutating`: Core keeps any answer that
 * carries a request id. Only adds that a retry would repeat carry one.
 */
import { z } from "zod";
import { defineMethod } from "../registry";
import { saveMakesCopy } from "../skillSlug";
import { memoryRow } from "./panel";

const none = z.object({}).loose();
const ok = z.object({ ok: z.boolean().optional() });

// ------------------------------------------------------------------ memories

export const memoryGet = defineMethod("memory.get", z.object({ id: z.string() }), memoryRow, { strips: true });
export const memoryAdd = defineMethod(
  "memory.add",
  z.object({ text: z.string(), owner: z.string().optional(), kind: z.string().optional(), private: z.boolean().optional() }),
  z.object({ id: z.string() }),
  { mutating: true },
);
export const memoryEdit = defineMethod("memory.edit", z.object({ id: z.string(), text: z.string() }), ok);
export const memorySupersede = defineMethod(
  "memory.supersede",
  z.object({ id: z.string(), text: z.string() }),
  z.object({ id: z.string(), superseded: z.string() }),
  { mutating: true },
);
export const revision = z.object({
  /** Which row of the supersede chain this wording belongs to. */
  memory_id: z.string().default(""),
  text: z.string().default(""),
  at: z.number().default(0),
  /** user, model, import or a bot's id; absent for a replaced version. */
  by: z.string().optional(),
  /** edit or superseded: how this version was replaced. */
  kind: z.string().default(""),
});
export type Revision = z.infer<typeof revision>;
export const memoryRevisions = defineMethod("memory.revisions", z.object({ id: z.string() }), z.object({ revisions: z.array(revision).default([]) }));
export const memoryPin = defineMethod("memory.pin", z.object({ id: z.string(), pinned: z.boolean() }), ok);
export const memoryShare = defineMethod("memory.share", z.object({ id: z.string(), shared: z.boolean() }), ok);
export const memoryRemove = defineMethod("memory.remove", z.object({ id: z.string() }), ok);

// ------------------------------------------------------------------ the life profile and settings

export const LIFE_KINDS = ["preference", "goal", "project", "responsibility", "deadline"] as const;
export const memoryLife = defineMethod(
  "memory.life",
  none,
  z.object({ life: z.record(z.string(), z.array(memoryRow)).default({}) }),
  { strips: true },
);
export const memoryLifeSet = defineMethod(
  "memory.life.set",
  z.object({ text: z.string(), kind: z.string(), replaces: z.string().optional() }),
  z.object({ id: z.string() }),
  { mutating: true },
);
/** Only the person's two settings: `epochs`, `session_profiles` and the rest are Core's own. */
export const memorySettings = z.object({ retention_days: z.number().default(0), never_store: z.array(z.string()).default([]) });
export type MemorySettings = z.infer<typeof memorySettings>;
export const memorySettingsGet = defineMethod("memory.settings.get", none, memorySettings, { strips: true });
/** Its answer holds worker paths: nothing of it is kept. Sweeping old memories can take a while. */
export const memorySettingsSet = defineMethod(
  "memory.settings.set",
  z.object({ retention_days: z.number().optional(), never_store: z.array(z.string()).optional() }),
  z.object({}),
  { timeoutMs: 120_000, strips: true },
);
/** Every memory and episode, for a file only: never cached, never sent with a request id. */
export const memoryExport = defineMethod(
  "memory.export",
  none,
  z.object({ version: z.number(), exported_at: z.number().default(0), memories: z.array(z.unknown()).default([]), episodes: z.array(z.unknown()).default([]) }).loose(),
  { timeoutMs: 120_000 },
);

// ------------------------------------------------------------------ a chat's memory

/**
 * One thing a turn used. `epoch` is Core's opaque `<brain>:<generation>` (plus a boot nonce for
 * the api brain): never ordered. `turn` restarts at 1 when Core restarts. Core lists the newest
 * row first, so only that order says which turn is newest.
 */
export const usageRow = z.object({
  turn: z.number().default(0),
  epoch: z.union([z.string(), z.number()]).default("").transform(String),
  id: z.string().default(""),
  reason: z.string().default(""),
  text: z.string().optional(),
});
export const memoryUsage = defineMethod("memory.usage", z.object({ session: z.string() }), z.object({ usage: z.array(usageRow).default([]) }));
export const contextBudget = defineMethod(
  "context.budget",
  z.object({ session: z.string() }),
  z.object({ percent: z.number().default(0), used_tokens: z.number().default(0), window: z.number().default(0), compactions: z.number().default(0) }),
);
export const compaction = z.object({ id: z.union([z.string(), z.number()]), ts: z.number().default(0), summary: z.string().default(""), dropped: z.number().default(0) });
export const memoryCompactions = defineMethod("memory.compactions", z.object({ session: z.string() }), z.object({ compactions: z.array(compaction).default([]) }));
/** An episode without its evidence and session: refs to sessions, files and links are not shown. */
export const episode = z.object({ id: z.number(), kind: z.string().default(""), title: z.string().default(""), summary: z.string().default(""), ts: z.number().default(0) });
export type Episode = z.infer<typeof episode>;
export const memoryTimeline = defineMethod(
  "memory.timeline",
  z.object({ session: z.string(), limit: z.number().optional() }),
  z.object({ episodes: z.array(episode).default([]) }),
  { strips: true },
);

// ------------------------------------------------------------------ skills

/** The frontmatter keys `skills.create` can write back; any other key is lost on a save (Core gap). */
const SAVED_KEYS = new Set(["name", "description", "tags", "group", "self_authored"]);
/**
 * A skill's page without its path. What a save would lose is read here and kept as two flags:
 * `extra` (frontmatter keys `skills.create` drops) and `copies` (a save writes elsewhere: a CLI
 * skill, or folders that aren't the skill's slug, so it makes a second skill).
 */
export const skillPage = z
  .object({
    frontmatter: z
      .object({ name: z.string().default(""), description: z.string().default(""), tags: z.array(z.string()).default([]), group: z.string().default("self") })
      .loose(),
    body: z.string().default(""),
    path: z.string().default(""),
  })
  .transform(({ frontmatter, body, path }) => ({
    frontmatter: { description: frontmatter.description, tags: frontmatter.tags, group: frontmatter.group },
    body,
    extra: Object.keys(frontmatter).some((k) => !SAVED_KEYS.has(k)),
    copies: saveMakesCopy(path, frontmatter.name, frontmatter.group),
  }));
export type SkillPage = z.infer<typeof skillPage>;
export const skillsGet = defineMethod("skills.get", z.object({ name: z.string() }), skillPage, { strips: true });
/** The only save: it overwrites, so a save sends the skill's group, description and tags. Never `scripts`. */
export const skillsCreate = defineMethod(
  "skills.create",
  z.object({ name: z.string(), group: z.string(), description: z.string(), tags: z.array(z.string()), body: z.string() }),
  ok,
  { strips: true },
);
export const skillsPin = defineMethod("skills.pin", z.object({ name: z.string(), pinned: z.boolean() }), ok);
export const skillsUnarchive = defineMethod("skills.unarchive", z.object({ name: z.string() }), ok);
export const skillsRemove = defineMethod("skills.remove", z.object({ name: z.string() }), ok);

// ------------------------------------------------------------------ / commands

export const commandCreate = defineMethod(
  "command.create",
  z.object({ name: z.string(), description: z.string(), action_kind: z.literal("prompt"), body: z.string() }),
  ok,
  { mutating: true },
);
export const commandRemove = defineMethod("command.remove", z.object({ name: z.string() }), ok);

declare module "../registry" {
  interface Methods {
    "memory.get": typeof memoryGet;
    "memory.add": typeof memoryAdd;
    "memory.edit": typeof memoryEdit;
    "memory.supersede": typeof memorySupersede;
    "memory.revisions": typeof memoryRevisions;
    "memory.pin": typeof memoryPin;
    "memory.share": typeof memoryShare;
    "memory.remove": typeof memoryRemove;
    "memory.life": typeof memoryLife;
    "memory.life.set": typeof memoryLifeSet;
    "memory.settings.get": typeof memorySettingsGet;
    "memory.settings.set": typeof memorySettingsSet;
    "memory.export": typeof memoryExport;
    "memory.usage": typeof memoryUsage;
    "context.budget": typeof contextBudget;
    "memory.compactions": typeof memoryCompactions;
    "memory.timeline": typeof memoryTimeline;
    "skills.get": typeof skillsGet;
    "skills.create": typeof skillsCreate;
    "skills.pin": typeof skillsPin;
    "skills.unarchive": typeof skillsUnarchive;
    "skills.remove": typeof skillsRemove;
    "command.create": typeof commandCreate;
    "command.remove": typeof commandRemove;
  }
}
