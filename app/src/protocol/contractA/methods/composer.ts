/**
 * What the composer calls (S05): the `/` menu's sources and picks, plan mode, the image hint's
 * model capabilities, goals, brain switch and a co-worker session. Shapes as a live jarvisd
 * answers them (ControlServer ui.manifest.get, command.*, skills.*, agents.list, model.list,
 * models.capabilities, plan.*, session.set_goals/switch_brain/create).
 */
import { z } from "zod";
import { defineMethod } from "../registry";
import { isCliSkillPath } from "../skillSlug";

const none = z.object({}).loose();
const named = z.object({ name: z.string(), description: z.string().optional() }).loose();

export const manifestCommand = z
  .object({ name: z.string(), kind: z.string(), description: z.string().optional(), target: z.string().optional(), alias_of: z.string().optional() })
  .loose();

/** A page Core lets the user add (`tui.layout.*`); listed by Ask (S10), drawn by L08. */
export const manifestPage = z.object({ id: z.string(), title: z.string().default(""), kind: z.string().optional() }).loose();

export const uiManifestGet = defineMethod(
  "ui.manifest.get",
  none,
  z.object({ commands: z.array(manifestCommand).default([]), pages: z.array(manifestPage).default([]) }).loose(),
);
/** A / command without its target (a script path or a tool name): never shown (P08). */
export const commandRow = z.object({ name: z.string(), description: z.string().default(""), action_kind: z.string().default(""), self_authored: z.boolean().default(false) });
export type CommandRow = z.infer<typeof commandRow>;
export const commandList = defineMethod("command.list", none, z.object({ commands: z.array(commandRow).default([]) }), { strips: true });
export const commandInvoke = defineMethod(
  "command.invoke",
  z.object({ name: z.string(), args: z.string().optional() }).loose(),
  z.object({ prompt: z.string() }).loose(),
);
/**
 * A skill without its path on Core's computer: never shown, never saved (P08). Only whether it is
 * kept with a CLI's own skills (`cli`: Core can't pin or edit those) is read from the path.
 */
export const skillRow = z
  .object({
    name: z.string(),
    group: z.string().default("self"),
    description: z.string().default(""),
    tags: z.array(z.string()).default([]),
    self_authored: z.boolean().default(false),
    use_count: z.number().default(0),
    last_used_at: z.number().default(0),
    pinned: z.boolean().default(false),
    path: z.string().default(""),
  })
  .transform(({ path, ...row }) => ({ ...row, cli: isCliSkillPath(path) }));
export type SkillRow = z.infer<typeof skillRow>;
export const skillsList = defineMethod("skills.list", none, z.object({ skills: z.array(skillRow).default([]) }), { strips: true });
export const skillsListArchived = defineMethod("skills.list_archived", none, z.object({ skills: z.array(skillRow).default([]) }), { strips: true });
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
    "skills.list_archived": typeof skillsListArchived;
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
