/**
 * Jobs (S07). Shapes as a live jarvisd answers them (ControlServerJobs jobs.get, jobs.cancel,
 * jobs.respond). `jobs.respond` answers a coding agent's permission only: a plain job is refused
 * `not_found` ("No such coding job."); a coding job with nothing waiting `stale`.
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

export const jobsGet = defineMethod(
  "jobs.get",
  z.object({ id: z.string(), last: z.number().optional() }).loose(),
  z.object({ job: z.object({ id: z.string(), steps: z.array(jobStep).default([]) }).loose() }).loose(),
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

declare module "../registry" {
  interface Methods {
    "jobs.get": typeof jobsGet;
    "jobs.cancel": typeof jobsCancel;
    "jobs.respond": typeof jobsRespond;
  }
}
