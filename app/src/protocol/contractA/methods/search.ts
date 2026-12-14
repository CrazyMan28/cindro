/**
 * What the Ask dialog searches (S10): chats (`session.search`, `session.list`) and memories
 * (`memory.search`). Shapes as a live jarvisd answers them (PLAN S10 build notes); every row is
 * loose, with defaults for what an old Core leaves out. Nothing here changes Core.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const searchEv = z.object({ kind: z.string().default(""), role: z.string().optional(), text: z.string().default("") }).loose();

export const sessionHit = z
  .object({
    session_id: z.string(),
    session_title: z.string().default(""),
    seq: z.number().default(0),
    ts: z.number().optional(),
    score: z.number().optional(),
    ev: searchEv.default({ kind: "", text: "" }),
  })
  .loose();

export const sessionSearch = defineMethod(
  "session.search",
  z.object({ q: z.string(), limit: z.number().optional(), session_id: z.string().optional() }).loose(),
  z.object({ hits: z.array(sessionHit).default([]) }).loose(),
);

export const foundMemory = z
  .object({ id: z.string(), text: z.string().default(""), kind: z.string().optional(), owner: z.string().default(""), pinned: z.boolean().optional(), score: z.number().optional() })
  .loose();

export const memorySearch = defineMethod(
  "memory.search",
  z.object({ q: z.string(), limit: z.number().optional(), kinds: z.array(z.string()).optional() }).loose(),
  z.object({ memories: z.array(foundMemory).default([]) }).loose(),
);

/** A chat as `session.list` gives it; a subagent has its parent, a job or agent run its agent. */
export const sessionSummary = z
  .object({
    id: z.string(),
    title: z.string().default(""),
    standing_bot_id: z.string().default(""),
    parent_session_id: z.string().default(""),
    agent: z.string().default(""),
    updated: z.number().default(0),
  })
  .loose();

export const sessionList = defineMethod("session.list", z.object({}).loose(), z.object({ sessions: z.array(sessionSummary).default([]) }).loose());

declare module "../registry" {
  interface Methods {
    "session.search": typeof sessionSearch;
    "memory.search": typeof memorySearch;
    "session.list": typeof sessionList;
  }
}
