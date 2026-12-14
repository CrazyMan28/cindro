/**
 * What Team reads and writes (S03): the bots, a bot's standing chat (the panel is S08's, `panel.ts`), the running
 * subagents and the pins. Daemon: ControlServerTeam (bots.*), ControlServer handleAgentsDispatch
 * and agents.running, ControlServerUi (ui.prefs.set). `ui.prefs.set` takes the whole pin list, so
 * a repeat is harmless and it needs no request_id.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
const obj = z.object({}).loose();

export const botsList = defineMethod("bots.list", empty, z.object({ bots: z.array(obj).default([]) }).loose());

export const botsStanding = defineMethod(
  "bots.standing",
  z.object({ id: z.string() }),
  z.object({ bot_id: z.string().optional(), session_id: z.string() }).loose(),
);

/**
 * An agent session (SessionStore row plus `live` and `running`). Core lists every session ever
 * made with an agent name, ended ones too, and a specialist's own standing chat
 * (`standing_bot_id` set): Team's model filters those out.
 */
export const agentRow = z
  .object({
    id: z.string(),
    title: z.string().optional(),
    agent: z.string().optional(),
    parent_session_id: z.string().optional(),
    standing_bot_id: z.string().optional(),
    live: z.boolean().optional(),
    running: z.boolean().optional(),
    state: z.string().optional(),
    created: z.number().optional(),
  })
  .loose();

export const agentsRunning = defineMethod("agents.running", empty, z.object({ agents: z.array(agentRow).default([]) }).loose());

export const agentsDispatch = defineMethod(
  "agents.dispatch",
  z
    .object({ parent_session_id: z.string().optional(), task: z.string(), system_prompt: z.string().optional(), agent: z.string().optional() })
    .loose(),
  z.object({ session_id: z.string(), parent_session_id: z.string().optional(), agent: z.string().optional() }).loose(),
);

/** Always windowed by the app (`compact`, `limit`, `max_field_chars`): unwindowed is the whole log. */
export const sessionHistory = defineMethod(
  "session.history",
  z
    .object({ session_id: z.string(), compact: z.boolean().optional(), limit: z.number().optional(), max_field_chars: z.number().optional(), before_seq: z.number().optional() })
    .loose(),
  z.object({ events: z.array(z.unknown()).default([]) }).loose(),
);

export const uiPrefsSet = defineMethod(
  "ui.prefs.set",
  z
    .object({
      pins: z.array(z.string()).optional(),
      theme: z.enum(["dark", "light", "system"]).optional(),
      detail: z.enum(["simple", "detailed"]).optional(),
      motion: z.enum(["full", "reduced"]).optional(),
    })
    .loose(),
  z.object({ pins: z.array(z.string()).optional(), rev: z.number().optional() }).loose(),
);

declare module "../registry" {
  interface Methods {
    "bots.list": typeof botsList;
    "bots.standing": typeof botsStanding;
    "agents.running": typeof agentsRunning;
    "agents.dispatch": typeof agentsDispatch;
    "session.history": typeof sessionHistory;
    "ui.prefs.set": typeof uiPrefsSet;
  }
}
