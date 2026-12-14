/**
 * Folders (P05): Core's shared folders, how each syncs, its conflicts and what was removed.
 * Shapes as a live jarvisd answers them (PLAN P05 build notes): daemon ControlServerWorkspace.
 * `workspace.list` is declared in panel.ts; its root is read loosely here (`folderRoot`).
 *
 * `workspace.folder.set` is held for an OK on an exposed host (`needs_approval` + `approval_id`,
 * then `security.configuration_applied`); `request_root` and `grant.request` always ask, and
 * land on `workspace.roots.changed` once you say yes.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

/** A root as `workspace.list` has it: where it lives on Core and on each computer, who shares it. */
export const folderRoot = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    owner: z.string().default(""),
    server_path: z.string().default(""),
    device_paths: z.record(z.string(), z.string()).default({}),
    owner_access: z.string().default("read_write"),
    shares: z.record(z.string(), z.string()).default({}),
  })
  .loose();
export type FolderRoot = z.infer<typeof folderRoot>;

const which = z.object({ bot: z.string().optional(), root_id: z.string().optional() }).loose();

const held = {
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
};

export const folderGet = defineMethod(
  "workspace.folder.get",
  z.object({ bot: z.string().optional() }).loose(),
  z.object({ folders: z.record(z.string(), z.record(z.string(), z.string())).default({}) }).loose(),
);
export const folderSet = defineMethod(
  "workspace.folder.set",
  z.object({ bot: z.string(), host: z.string(), os: z.string(), path: z.string() }),
  z.object({ folders: z.record(z.string(), z.string()).optional(), root: z.string().optional(), ...held }).loose(),
);

export const syncStatus = z
  .object({
    transport: z.string().default("native"),
    configuration: z.string().optional(),
    health: z.string().optional(),
    pending: z.number().optional(),
    pending_bytes: z.number().optional(),
    last_verified_sync_ms: z.number().optional(),
    error: z.string().optional(),
  })
  .loose();
export type SyncStatus = z.infer<typeof syncStatus>;
export const workspaceSyncStatus = defineMethod("workspace.sync_status", which, syncStatus);

export const conflict = z.object({ path: z.string(), copy: z.string(), size: z.number().default(0), modified_ms: z.number().default(0) }).loose();
export type Conflict = z.infer<typeof conflict>;
export const workspaceConflicts = defineMethod(
  "workspace.conflicts",
  z.object({ bot: z.string().optional(), root_id: z.string().optional(), next: z.string().optional() }).loose(),
  z
    .object({
      conflicts: z.array(conflict).default([]),
      can_save_merge: z.boolean().default(false),
      truncated: z.boolean().default(false),
      next: z.string().default(""),
    })
    .loose(),
);

const side = z
  .object({ present: z.boolean().default(false), size: z.number().optional(), modified_ms: z.number().optional(), revision: z.string().default(""), text: z.string().optional() })
  .loose();
export type ConflictSide = z.infer<typeof side>;
export const conflictInspect = defineMethod(
  "workspace.conflict.inspect",
  z.object({ copy: z.string() }),
  z.object({ path: z.string().default(""), copy_path: z.string().default(""), original: side, copy: side }).loose(),
);
export type Inspected = z.infer<typeof conflictInspect.result>;

export const resolveConflict = defineMethod(
  "workspace.resolve_conflict",
  z.object({
    copy: z.string(),
    original_revision: z.string(),
    copy_revision: z.string(),
    choice: z.enum(["keep_both", "save_merge"]),
    path: z.string().optional(),
    text: z.string().optional(),
  }),
  z.object({ resolved: z.boolean().optional(), saved_path: z.string().optional() }).loose(),
);

export const removedFile = z.object({ path: z.string(), size: z.number().default(0), retained_ms: z.number().default(0) }).loose();
export const retentionList = defineMethod(
  "workspace.retention.list",
  which,
  z.object({ entries: z.array(removedFile).default([]), retention_days: z.number().default(30) }).loose(),
);

/** An ask Core holds: `expires_at` (ms) when it says; workspace asks run out after 15 min. */
const asks = z.object({ ...held, expires_at: z.number().optional() }).loose();
export const requestRoot = defineMethod(
  "workspace.request_root",
  z.object({ bot: z.string(), name: z.string(), access: z.string().optional() }),
  asks,
  { mutating: true },
);
export const grantRequest = defineMethod(
  "workspace.grant.request",
  z.object({ bot: z.string(), root_id: z.string(), recipient: z.string(), access: z.enum(["read", "read_write"]) }),
  asks,
  { mutating: true },
);

declare module "../registry" {
  interface Methods {
    "workspace.folder.get": typeof folderGet;
    "workspace.folder.set": typeof folderSet;
    "workspace.sync_status": typeof workspaceSyncStatus;
    "workspace.conflicts": typeof workspaceConflicts;
    "workspace.conflict.inspect": typeof conflictInspect;
    "workspace.resolve_conflict": typeof resolveConflict;
    "workspace.retention.list": typeof retentionList;
    "workspace.request_root": typeof requestRoot;
    "workspace.grant.request": typeof grantRequest;
  }
}
