/** Core basics: liveness and status (daemon ControlServer handlePing / handleStatusGet). */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();

export const ping = defineMethod("ping", empty, z.object({ pong: z.boolean(), ts: z.number().optional() }));

export const statusGet = defineMethod(
  "status.get",
  z.object({ boot: z.boolean().optional() }),
  z
    .object({
      version: z.string(),
      git_sha: z.string().optional(),
      default_brain: z.string().optional(),
      mcp: z.object({ total: z.number(), enabled: z.number() }).optional(),
      agents_running: z.number().optional(),
      sessions_live: z.number().optional(),
      boot: z.record(z.string(), z.unknown()).optional(),
    })
    .loose(),
);

declare module "../registry" {
  interface Methods {
    ping: typeof ping;
    "status.get": typeof statusGet;
  }
}
