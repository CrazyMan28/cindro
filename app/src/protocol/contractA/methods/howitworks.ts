/**
 * A bot's How it works tab (P02). Shapes as a live jarvisd answers them (PLAN P02 build notes):
 * ControlServerIntel + core/src/Intelligence (profile.*), ControlServerTeam (bots.identity/voice/
 * stage/archive/restore), ControlServerJobs (bots.architecture.*), ControlServer + core/src/Scheduler
 * (schedule.*), ControlServerProactive + ControlServerChief (proactive.*). Rows are loose: Core
 * adds fields over time.
 *
 * `mutating` (X4) only where a retry would do it twice: making a routine, a loop or an order, and
 * running something now. Core replays the first answer for a repeated request_id.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
const okResult = z.object({ ok: z.boolean().optional() }).loose();

/**
 * A change Core may hold for an OK: the host-security hold (`needs_approval:true`) or a bound
 * ask (`state:"needs_approval"`). Both carry the approval's id.
 */
const held = {
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
};

// ------------------------------------------------------------------ Brain (profile.*)

export const brainProfile = z
  .object({
    role_key: z.string(),
    provider: z.string().default(""),
    model: z.string().default(""),
    effort: z.string().default(""),
    fallback: z.array(z.string()).default([]),
    unsupported: z.string().optional(),
  })
  .loose();
export type BrainProfile = z.infer<typeof brainProfile>;

export const profileList = defineMethod(
  "profile.list",
  empty,
  z
    .object({
      profiles: z.array(brainProfile).default([]),
      roles: z.array(z.string()).default([]),
      providers: z.array(z.string()).default([]),
      efforts: z.record(z.string(), z.array(z.string())).default({}),
    })
    .loose(),
);

export const profileSet = defineMethod(
  "profile.set",
  z.object({ profile: z.object({ role_key: z.string(), provider: z.string(), model: z.string(), effort: z.string() }).loose(), force: z.boolean().optional() }),
  z.object({ ok: z.boolean().optional(), warning: z.string().optional(), ...held }).loose(),
);
export const profileRemove = defineMethod("profile.remove", z.object({ role_key: z.string() }), z.object({ ok: z.boolean().optional(), ...held }).loose());
export const profileTest = defineMethod(
  "profile.test",
  z.object({ provider: z.string(), model: z.string().optional() }),
  z.object({ state: z.string().optional() }).loose(),
);

// ------------------------------------------------------------------ the bot itself (bots.*)

export const botIdentity = z.object({ name: z.string(), body: z.string(), colour: z.string(), personality: z.string() });
export type BotIdentity = z.infer<typeof botIdentity>;

export const botsIdentitySet = defineMethod(
  "bots.identity.set",
  z.object({ id: z.string(), identity: botIdentity.partial() }),
  z.object({ id: z.string().optional(), ...held }).loose(),
);
export const botsVoiceSet = defineMethod("bots.voice.set", z.object({ id: z.string(), voice_id: z.string() }), z.object({ id: z.string().optional() }).loose());

export const STAGES = ["observe", "supervised", "inherit"] as const;
export type Stage = (typeof STAGES)[number];
export const botsStageSet = defineMethod(
  "bots.stage.set",
  z.object({ id: z.string(), stage: z.enum(STAGES) }),
  z.object({ stage: z.string().optional(), ...held }).loose(),
);

export const ARCHITECTURES = ["talker", "classic"] as const;
export type Architecture = (typeof ARCHITECTURES)[number];
export const botsArchitectureGet = defineMethod(
  "bots.architecture.get",
  z.object({ id: z.string() }),
  z.object({ id: z.string().optional(), architecture: z.string().default("talker") }).loose(),
);
export const botsArchitectureSet = defineMethod(
  "bots.architecture.set",
  z.object({ id: z.string(), architecture: z.enum(ARCHITECTURES) }),
  z.object({ id: z.string().optional(), architecture: z.string().optional() }).loose(),
);
export const botsArchive = defineMethod("bots.archive", z.object({ id: z.string() }), okResult);
export const botsRestore = defineMethod("bots.restore", z.object({ id: z.string() }), okResult);

// ------------------------------------------------------------------ Routines (schedule.*)

const routineFields = {
  name: z.string().optional(),
  cron: z.string().optional(),
  prompt: z.string().optional(),
  tz: z.string().optional(),
  enabled: z.boolean().optional(),
};

export const scheduleCreate = defineMethod(
  "schedule.create",
  z.object({ ...routineFields, cron: z.string(), prompt: z.string() }).loose(),
  z.object({ id: z.string() }).loose(),
  { mutating: true },
);
export const scheduleUpdate = defineMethod("schedule.update", z.object({ id: z.string(), ...routineFields }).loose(), okResult);
export const scheduleSetEnabled = defineMethod("schedule.set_enabled", z.object({ id: z.string(), enabled: z.boolean() }), okResult);
export const scheduleRemove = defineMethod("schedule.remove", z.object({ id: z.string() }), okResult);
export const scheduleRunNow = defineMethod(
  "schedule.run_now",
  z.object({ id: z.string() }),
  z.object({ ok: z.boolean().default(false), session_id: z.string().optional() }).loose(),
  { mutating: true },
);
/** Whether STOP is on, and whether it paused routines (`emergency.status`, read tier). */
export const emergencyStatus = defineMethod(
  "emergency.status",
  empty,
  z.object({ engaged: z.boolean().optional(), schedules_paused: z.boolean().optional(), queue_paused: z.boolean().optional() }).loose(),
);
/** Host only: Core refuses a remote desktop client, and the phone channel never has it. */
export const scheduleWebhookToken = defineMethod(
  "schedule.webhook_token",
  z.object({ id: z.string() }),
  z.object({ token: z.string().default(""), enabled: z.boolean().optional() }).loose(),
  { hostOnly: true },
);

// ------------------------------------------------------------------ Chief of staff (proactive.*)

export const proactiveSettings = z
  .object({
    tz: z.string().optional(),
    briefing_time: z.string().optional(),
    briefing_days: z.string().optional(),
    /** The briefing moves with the end of quiet hours (Core's default); setting a time turns it off. */
    briefing_follow_quiet: z.boolean().optional(),
    quiet_start: z.string().optional(),
    quiet_end: z.string().optional(),
    vips: z.array(z.string()).optional(),
    break_quiet: z.string().optional(),
    alert_levels: z.record(z.string(), z.string()).optional(),
  })
  .loose();
export type ProactiveSettings = z.infer<typeof proactiveSettings>;

export const proactiveGet = defineMethod("proactive.get", empty, proactiveSettings);
export const proactiveSet = defineMethod("proactive.set", proactiveSettings, z.object({ ...held }).loose());

export const openLoop = z
  .object({ id: z.number(), title: z.string().default(""), owner: z.string().optional(), due_at: z.number().optional(), state: z.string().default("open") })
  .loose();
export type OpenLoop = z.infer<typeof openLoop>;
export const loopsList = defineMethod("proactive.loops.list", z.object({ state: z.string().optional() }), z.object({ loops: z.array(openLoop).default([]) }).loose());
export const loopsAdd = defineMethod(
  "proactive.loops.add",
  z.object({ title: z.string(), due_at: z.number().optional() }),
  z.object({ id: z.number().optional() }).loose(),
  { mutating: true },
);
export const loopsClose = defineMethod("proactive.loops.close", z.object({ id: z.number(), state: z.enum(["done", "dropped"]) }), okResult);

export const triageRule = z.object({ id: z.number(), field: z.string().default(""), pattern: z.string().default(""), level: z.string().default("") }).loose();
export const rulesList = defineMethod("proactive.rules.list", empty, z.object({ rules: z.array(triageRule).default([]) }).loose());
export const rulesSet = defineMethod(
  "proactive.rules.set",
  z.object({ field: z.string(), pattern: z.string(), level: z.string() }),
  z.object({ id: z.number().optional() }).loose(),
);
export const rulesRemove = defineMethod("proactive.rules.remove", z.object({ id: z.number() }), okResult);

export const standingOrder = z
  .object({
    id: z.string(),
    title: z.string().default(""),
    kind: z.string().default("prompt"),
    every_min: z.number().default(60),
    instructions: z.string().default(""),
    repo: z.string().optional(),
    state: z.string().default("pending"),
    approval_id: z.string().optional(),
    last_note: z.string().optional(),
  })
  .loose();
export type StandingOrder = z.infer<typeof standingOrder>;

export const ordersList = defineMethod("proactive.orders.list", empty, z.object({ orders: z.array(standingOrder).default([]) }).loose());
export const ordersPut = defineMethod(
  "proactive.orders.put",
  z.object({ id: z.string().optional(), title: z.string(), kind: z.string(), instructions: z.string(), every_min: z.number(), repo: z.string().optional() }).loose(),
  standingOrder,
  { mutating: true },
);
const orderId = z.object({ id: z.string() });
export const ordersApprove = defineMethod("proactive.orders.approve", orderId, z.object({ state: z.string().optional(), approval_id: z.string().optional() }).loose());
export const ordersPause = defineMethod("proactive.orders.pause", orderId, standingOrder);
export const ordersResume = defineMethod("proactive.orders.resume", orderId, standingOrder);
export const ordersRemove = defineMethod("proactive.orders.remove", orderId, okResult);
export const ordersRunNow = defineMethod("proactive.orders.run_now", orderId, okResult, { mutating: true });

// ------------------------------------------------------------------ Teammates (P06 review fixes)

/** Which bots may hand work to which (`team.links.*`): a link works both ways. Cindro and a bot's parent or helpers always may. */
export const teamLink = z.object({ a: z.string(), b: z.string(), created: z.number().optional() }).loose();
export const teamLinksList = defineMethod("team.links.list", empty, z.object({ links: z.array(teamLink).default([]) }).loose());
export const teamLinksSet = defineMethod("team.links.set", z.object({ a: z.string(), b: z.string(), linked: z.boolean() }), okResult, { mutating: true });

declare module "../registry" {
  interface Methods {
    "profile.list": typeof profileList;
    "profile.set": typeof profileSet;
    "profile.remove": typeof profileRemove;
    "profile.test": typeof profileTest;
    "bots.identity.set": typeof botsIdentitySet;
    "bots.voice.set": typeof botsVoiceSet;
    "bots.stage.set": typeof botsStageSet;
    "team.links.list": typeof teamLinksList;
    "team.links.set": typeof teamLinksSet;
    "bots.architecture.get": typeof botsArchitectureGet;
    "bots.architecture.set": typeof botsArchitectureSet;
    "bots.archive": typeof botsArchive;
    "bots.restore": typeof botsRestore;
    "schedule.create": typeof scheduleCreate;
    "schedule.update": typeof scheduleUpdate;
    "schedule.set_enabled": typeof scheduleSetEnabled;
    "schedule.remove": typeof scheduleRemove;
    "schedule.run_now": typeof scheduleRunNow;
    "schedule.webhook_token": typeof scheduleWebhookToken;
    "emergency.status": typeof emergencyStatus;
    "proactive.get": typeof proactiveGet;
    "proactive.set": typeof proactiveSet;
    "proactive.loops.list": typeof loopsList;
    "proactive.loops.add": typeof loopsAdd;
    "proactive.loops.close": typeof loopsClose;
    "proactive.rules.list": typeof rulesList;
    "proactive.rules.set": typeof rulesSet;
    "proactive.rules.remove": typeof rulesRemove;
    "proactive.orders.list": typeof ordersList;
    "proactive.orders.put": typeof ordersPut;
    "proactive.orders.approve": typeof ordersApprove;
    "proactive.orders.pause": typeof ordersPause;
    "proactive.orders.resume": typeof ordersResume;
    "proactive.orders.remove": typeof ordersRemove;
    "proactive.orders.run_now": typeof ordersRunNow;
  }
}
