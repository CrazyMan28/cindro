/**
 * What the composer calls (S05): the `/` menu's sources and picks, plan mode, the image hint's
 * model capabilities, goals, brain switch and a co-worker session. Shapes as a live jarvisd
 * answers them (ControlServer ui.manifest.get, command.*, skills.*, agents.list, model.list,
 * models.capabilities, plan.*, session.set_goals/switch_brain/create).
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const none = z.object({}).loose();
const named = z.object({ name: z.string(), description: z.string().optional() }).loose();

export const manifestCommand = z
  .object({ name: z.string(), kind: z.string(), description: z.string().optional(), target: z.string().optional(), alias_of: z.string().optional() })
  .loose();

/**
 * A manifest page. Core sends its built-in (old desktop) page set first, with no `source`, then
 * the pages the user added with `tui.layout.*`, marked `source: "custom"`: only those are listed
 * by Ask (S10) and drawn by L08.
 */
export const manifestPage = z
  .object({ id: z.string(), title: z.string().default(""), kind: z.string().optional(), section: z.string().optional(), source: z.string().default("") })
  .loose();

export const uiManifestGet = defineMethod(
  "ui.manifest.get",
  none,
  z.object({ commands: z.array(manifestCommand).default([]), pages: z.array(manifestPage).default([]) }).loose(),
);
export const commandList = defineMethod("command.list", none, z.object({ commands: z.array(named).default([]) }).loose());
export const commandInvoke = defineMethod(
  "command.invoke",
  z.object({ name: z.string(), args: z.string().optional() }).loose(),
  z.object({ prompt: z.string() }).loose(),
);
export const skillsList = defineMethod("skills.list", none, z.object({ skills: z.array(named).default([]) }).loose());
export const skillsInvoke = defineMethod(
  "skills.invoke",
  z.object({ name: z.string(), args: z.string().optional() }).loose(),
  z.object({ message: z.string() }).loose(),
);
export const agentsList = defineMethod("agents.list", none, z.object({ agents: z.array(named).default([]) }).loose());
export const modelList = defineMethod(
  "model.list",
  z.object({ brain: z.string().optional() }).loose(),
  z.object({ brain: z.string(), models: z.array(z.union([z.string(), z.object({ id: z.string() }).loose()])).default([]) }).loose(),
);
export const modelsCapabilities = defineMethod(
  "models.capabilities",
  none,
  z.object({ models: z.array(z.object({ id: z.string(), provider: z.string().optional(), vision: z.boolean().optional(), tools: z.boolean().optional() }).loose()).default([]) }).loose(),
);

const planParams = z.object({ session_id: z.string() }).loose();
export const planStatus = defineMethod("plan.status", planParams, z.object({ restricted: z.boolean(), source: z.string().optional() }).loose());
export const planEnter = defineMethod("plan.enter", planParams, none, { mutating: true });
export const planExit = defineMethod("plan.exit", planParams, none, { mutating: true });

export const sessionSetGoals = defineMethod(
  "session.set_goals",
  z.object({ session_id: z.string(), goals: z.string() }).loose(),
  none,
  { mutating: true },
);
export const sessionSwitchBrain = defineMethod(
  "session.switch_brain",
  z.object({ session_id: z.string(), brain: z.string(), model: z.string().optional() }).loose(),
  none,
  { mutating: true },
);
export const sessionCreate = defineMethod(
  "session.create",
  z.object({ profile: z.string().optional(), target: z.string().optional(), brain: z.string().optional(), model: z.string().optional() }).loose(),
  z.object({ session_id: z.string() }).loose(),
  { mutating: true },
);

declare module "../registry" {
  interface Methods {
    "ui.manifest.get": typeof uiManifestGet;
    "command.list": typeof commandList;
    "command.invoke": typeof commandInvoke;
    "skills.list": typeof skillsList;
    "skills.invoke": typeof skillsInvoke;
    "agents.list": typeof agentsList;
    "model.list": typeof modelList;
    "models.capabilities": typeof modelsCapabilities;
    "plan.status": typeof planStatus;
    "plan.enter": typeof planEnter;
    "plan.exit": typeof planExit;
    "session.set_goals": typeof sessionSetGoals;
    "session.switch_brain": typeof sessionSwitchBrain;
    "session.create": typeof sessionCreate;
  }
}
