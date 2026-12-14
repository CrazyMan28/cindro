/**
 * Jobs (S07, L02). Shapes as a live jarvisd answers them (ControlServerJobs jobs.get, jobs.cancel,
 * jobs.respond, jobs.message, jobs.list). `jobs.respond` answers a coding agent's permission only; with nothing waiting
 * Core refuses it `stale`.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

export const jobStep = z
  .object({
    seq: z.number().default(0),
    call_id: z.string().default(""),
    tool: z.string().default(""),
    status: z.string().default(""),
    ok: z.boolean().optional(),
    started: z.number().default(0),
    ended: z.number().default(0),
  })
  .loose();
export type JobStep = z.infer<typeof jobStep>;

/** Host internals Core sends with a job that the app never shows or keeps (the prompt, device and worker ids, the worktree). */
const HOST_ONLY: ReadonlySet<string> = new Set(["instructions", "device_id", "external_session", "worker_session_id", "worktree"]);
const withoutHost = <T extends Record<string, unknown>>(j: T): T => Object.fromEntries(Object.entries(j).filter(([k]) => !HOST_ONLY.has(k))) as T;

export const jobsGet = defineMethod(
  "jobs.get",
  z.object({ id: z.string(), last: z.number().optional() }).loose(),
  z.object({ job: z.object({ id: z.string(), steps: z.array(jobStep).default([]) }).loose().transform(withoutHost) }).loose(),
);
export const jobsCancel = defineMethod(
  "jobs.cancel",
  z.object({ id: z.string() }).loose(),
  z.object({ cancelled: z.boolean(), id: z.string().optional(), state: z.string().optional() }).loose(),
);
export const jobsRespond = defineMethod(
  "jobs.respond",
  z.object({ id: z.string(), allow: z.boolean(), message: z.string().optional() }).loose(),
  z.object({}).loose(),
);

/** L02: tell a coding agent something. `sent` means Core took it, not that the agent has it. */
export const jobsMessage = defineMethod(
  "jobs.message",
  z.object({ id: z.string(), text: z.string().min(1).max(8000) }),
  z.object({ sent: z.boolean().default(true), id: z.string().optional() }),
  { mutating: true },
);
/** A chat's jobs (or every active one); `instructions` (the prompt) is never kept. */
export const jobsList = defineMethod(
  "jobs.list",
  z.object({ session_id: z.string().optional(), active_only: z.boolean().optional() }),
  z.object({ jobs: z.array(z.object({ id: z.string() }).loose().transform((j) => Object.fromEntries(Object.entries(j).filter(([k]) => k !== "instructions")) as { id: string } & Record<string, unknown>)).default([]) }),
);

declare module "../registry" {
  interface Methods {
    "jobs.message": typeof jobsMessage;
    "jobs.list": typeof jobsList;
    "jobs.get": typeof jobsGet;
    "jobs.cancel": typeof jobsCancel;
    "jobs.respond": typeof jobsRespond;
  }
}
