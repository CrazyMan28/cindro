/**
 * The bot panel (S08). Shapes as a live jarvisd answers them (PLAN S08 build notes):
 * ControlServerTeam (bots.panel, bots.suggestion.hide, ledger.list), ControlServerJobs (notes.*),
 * ControlServerWorkspace (workspace.* on the desktop, workspace.mobile.* on the phone only),
 * ControlServerActions (action.*), ControlServer dispatchTaskMethod (task.*), ControlServerMemory
 * (memory.list). Every row is loose: Core adds fields over time.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
const obj = z.object({}).loose();

export const suggestion = z
  .object({ id: z.string(), kind: z.string().default("message"), text: z.string().default("") })
  .loose();
export type Suggestion = z.infer<typeof suggestion>;

export const panelResult = z
  .object({
    bot: obj.default({}),
    standing_session_id: z.string().default(""),
    activity: z.object({ label: z.string().default(""), session_id: z.string().optional() }).loose().default({ label: "" }),
    computer: z.object({ state: z.string().default("none"), session_id: z.string().optional(), app: z.string().optional() }).loose().default({ state: "none" }),
    tasks: z.array(z.object({ id: z.string(), title: z.string().default(""), status: z.string().default("") }).loose()).default([]),
    library: z
      .object({ root: z.string().default(""), memories: z.number().default(0), skills: z.array(z.string()).default([]) })
      .loose()
      .default({ root: "", memories: 0, skills: [] }),
    voice_brain: z
      .object({ provider: z.string().default(""), model: z.string().default(""), voice: z.string().default("") })
      .loose()
      .default({ provider: "", model: "", voice: "" }),
    suggestions: z.array(suggestion).default([]),
  })
  .loose();
export type Panel = z.infer<typeof panelResult>;

export const botsPanel = defineMethod("bots.panel", z.object({ id: z.string() }), panelResult);
export const botsSuggestionHide = defineMethod(
  "bots.suggestion.hide",
  z.object({ id: z.string(), suggestion_id: z.string() }),
  z.object({ ok: z.boolean().optional() }).loose(),
  { mutating: true },
);

// ------------------------------------------------------------------ notes (one shared list)

export const note = z
  .object({ id: z.string(), title: z.string().default(""), body: z.string().default(""), updated: z.number().default(0), updated_by: z.string().optional() })
  .loose();
export type Note = z.infer<typeof note>;

export const notesList = defineMethod(
  "notes.list",
  empty,
  z.object({ notes: z.array(note).default([]), size: z.number().default(0), max: z.number().default(0), version: z.string().optional() }).loose(),
);
export const notesPut = defineMethod(
  "notes.put",
  z.object({ id: z.string().optional(), title: z.string(), body: z.string() }),
  z.object({ id: z.string() }).loose(),
  { mutating: true },
);
export const notesRemove = defineMethod("notes.remove", z.object({ id: z.string() }), z.object({ removed: z.boolean().optional() }).loose(), { mutating: true });

// ------------------------------------------------------------------ files

export const workspaceRoot = z
  .object({ id: z.string(), name: z.string().default(""), owner: z.string().default(""), owner_access: z.string().optional() })
  .loose();
export const workspaceList = defineMethod(
  "workspace.list",
  z.object({ bot: z.string().optional() }).loose(),
  z.object({ roots: z.array(workspaceRoot).default([]) }).loose(),
);
export const manifestFile = z
  .object({ path: z.string(), size: z.number().default(0), mtime: z.number().default(0), sha256: z.string().default("") })
  .loose();
export type ManifestFile = z.infer<typeof manifestFile>;
/**
 * The whole tree, up to 5000 files (`truncated` past that). A paired client device that is a
 * Syncthing peer gets `{root, transport: "syncthing", truncated: true}` and no files.
 */
export const workspaceManifest = defineMethod(
  "workspace.manifest",
  z.object({ bot: z.string(), root_id: z.string().optional() }).loose(),
  z
    .object({ files: z.array(manifestFile).default([]), truncated: z.boolean().default(false), transport: z.string().optional(), skipped: z.array(z.unknown()).default([]) })
    .loose(),
);
/** A file moves whole (up to 16 MiB as base64): no family timeout, a slow uplink still finishes. */
const TRANSFER = { timeoutMs: null } as const;
export const workspaceRead = defineMethod(
  "workspace.read",
  z.object({ bot: z.string(), path: z.string(), root_id: z.string().optional() }).loose(),
  z.object({ data_b64: z.string(), sha256: z.string() }).loose(),
  TRANSFER,
);
export const workspaceWrite = defineMethod(
  "workspace.write",
  z.object({ bot: z.string(), path: z.string(), data_b64: z.string(), base_sha: z.string().optional(), root_id: z.string().optional() }).loose(),
  z.object({ path: z.string().optional(), sha256: z.string().optional() }).loose(),
  { ...TRANSFER, mutating: true },
);

export const mobileRoot = z
  .object({ id: z.string(), name: z.string().default(""), owner: z.string().default(""), can_upload: z.boolean().default(false) })
  .loose();
export const mobileRoots = defineMethod("workspace.mobile.roots", empty, z.object({ roots: z.array(mobileRoot).default([]) }).loose());
export const mobileEntry = z.object({ name: z.string(), directory: z.boolean().default(false), size: z.number().default(0) }).loose();
export const mobileEntries = defineMethod(
  "workspace.mobile.entries",
  z.object({ root_id: z.string(), directory: z.string(), after: z.string().optional() }),
  z.object({ entries: z.array(mobileEntry).default([]), next: z.string().default("") }).loose(),
);
export const mobileRead = defineMethod(
  "workspace.mobile.read",
  z.object({ root_id: z.string(), path: z.string() }),
  z.object({ data_b64: z.string(), sha256: z.string() }).loose(),
  TRANSFER,
);
export const mobileUpload = defineMethod(
  "workspace.mobile.upload",
  z.object({ root_id: z.string(), directory: z.string(), name: z.string(), data_b64: z.string() }),
  z.object({ sha256: z.string().optional() }).loose(),
  // Create-only, and exempt from request_id (FEATURES X4): a retry is Core's `conflict`.
  TRANSFER,
);

// ------------------------------------------------------------------ action history

export const actionRow = z
  .object({
    action_id: z.string(),
    status: z.string().default(""),
    tool: z.string().default(""),
    operation: z.string().optional(),
    label: z.string().optional(),
    target_label: z.string().optional(),
    reason: z.string().optional(),
    result_summary: z.string().optional(),
    can_cancel: z.boolean().default(false),
    error: z.string().default(""),
    created_at: z.number().default(0),
    updated_at: z.number().default(0),
  })
  .loose();
export type ActionRow = z.infer<typeof actionRow>;
export const actionList = defineMethod(
  "action.list",
  z.object({ session_id: z.string(), limit: z.number().optional() }),
  z.object({ actions: z.array(actionRow).default([]) }).loose(),
);
export const actionCancel = defineMethod(
  "action.cancel",
  z.object({ action_id: z.string() }),
  z.object({ action: actionRow.optional() }).loose(),
  { mutating: true },
);

// ------------------------------------------------------------------ tasks and holds

export const taskRow = z
  .object({
    id: z.string(),
    title: z.string().default(""),
    prompt: z.string().default(""),
    status: z.string().default(""),
    owner_agent: z.string().default(""),
    session_id: z.string().default(""),
    spec: obj.default({}),
    created: z.number().default(0),
  })
  .loose();
export type TaskRow = z.infer<typeof taskRow>;
export const taskCreate = defineMethod(
  "task.create",
  z
    .object({
      title: z.string(),
      prompt: z.string(),
      owner_agent: z.string().optional(),
      spec: z.object({ not_before: z.number().optional() }).loose().optional(),
      /** One per give: a retry of the same give is the same task (Core scopes it to the caller). */
      idempotency_key: z.string().optional(),
    })
    .loose(),
  z.object({ id: z.string(), existed: z.boolean().optional(), task: taskRow }).loose(),
  { mutating: true },
);
export const taskList = defineMethod(
  "task.list",
  z.object({ status: z.string().optional(), limit: z.number().optional() }).loose(),
  z.object({ tasks: z.array(taskRow).default([]) }).loose(),
);
export const taskCancel = defineMethod(
  "task.cancel",
  z.object({ id: z.string() }),
  z.object({ task: z.object({ id: z.string(), status: z.string() }).loose() }).loose(),
  { mutating: true },
);

export const holdRow = z
  .object({ id: z.union([z.number(), z.string()]), reason: z.string().default(""), until: z.number().default(0) })
  .loose();
export type HoldRow = z.infer<typeof holdRow>;
export const ledgerList = defineMethod("ledger.list", z.object({ target: z.string() }), z.object({ holds: z.array(holdRow).default([]) }).loose());

// ------------------------------------------------------------------ memory

export const memoryRow = z.object({ id: z.string(), text: z.string().default(""), kind: z.string().default(""), pinned: z.boolean().optional() }).loose();
export type MemoryRow = z.infer<typeof memoryRow>;
export const memoryList = defineMethod(
  "memory.list",
  z.object({ owner: z.string().optional(), limit: z.number().optional() }).loose(),
  z.object({ memories: z.array(memoryRow).default([]) }).loose(),
);

declare module "../registry" {
  interface Methods {
    "bots.panel": typeof botsPanel;
    "bots.suggestion.hide": typeof botsSuggestionHide;
    "notes.list": typeof notesList;
    "notes.put": typeof notesPut;
    "notes.remove": typeof notesRemove;
    "workspace.list": typeof workspaceList;
    "workspace.manifest": typeof workspaceManifest;
    "workspace.read": typeof workspaceRead;
    "workspace.write": typeof workspaceWrite;
    "workspace.mobile.roots": typeof mobileRoots;
    "workspace.mobile.entries": typeof mobileEntries;
    "workspace.mobile.read": typeof mobileRead;
    "workspace.mobile.upload": typeof mobileUpload;
    "action.list": typeof actionList;
    "action.cancel": typeof actionCancel;
    "task.create": typeof taskCreate;
    "task.list": typeof taskList;
    "task.cancel": typeof taskCancel;
    "ledger.list": typeof ledgerList;
    "memory.list": typeof memoryList;
  }
}
