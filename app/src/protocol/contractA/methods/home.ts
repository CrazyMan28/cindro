/**
 * What Home reads (S02): the routines (`schedule.list`; for a person it returns every row
 * `checkin.list` would, Core's briefing, recap and prep included), the setup objectives
 * (`onboarding.get`, each `open | addressed | skipped`), Home's summary (`home.summary`: the
 * executive's and the team's faces, the latest briefing and the suggestions waiting for review)
 * and the sign-ins' health (`auth.health`). Daemon: ControlServer handleScheduleList,
 * ControlServerOnboarding, ControlServerUi (home.summary), ControlServerIntel (auth.health).
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();

/** One routine or check-in. `next_run` is epoch ms; 0 means it isn't scheduled. */
export const scheduleRow = z
  .object({
    id: z.string(),
    name: z.string().optional(),
    kind: z.string().optional(),
    bot_id: z.string().optional(),
    enabled: z.boolean().optional(),
    next_run: z.number().optional(),
    next_run_display: z.string().optional(),
  })
  .loose();
export type ScheduleRow = z.infer<typeof scheduleRow>;

export const scheduleList = defineMethod("schedule.list", empty, z.object({ schedules: z.array(scheduleRow).default([]) }).loose());

export const onboardingState = z
  .object({ done: z.boolean().optional(), objectives: z.record(z.string(), z.string()).optional() })
  .loose();
export type OnboardingState = z.infer<typeof onboardingState>;

export const onboardingGet = defineMethod("onboarding.get", empty, onboardingState);

/** A bot's face as Core sends it (ControlServerTeam botFaceJson). */
export const botFace = z.object({ body: z.string().optional(), colour: z.string().optional(), state: z.string().optional() }).loose();

/** A suggestion waiting for the user's review (core Proposal::toJson): a memory, a skill or a calendar event. */
export const proposal = z
  .object({
    id: z.number(),
    kind: z.string(),
    by: z.string().optional(),
    session_id: z.string().optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
    state: z.string().optional(),
    created: z.number().optional(),
  })
  .loose();
export type Proposal = z.infer<typeof proposal>;

/** The latest briefing (ProactiveStore::briefing): its body plus id and created (epoch ms). */
export const briefing = z
  .object({ id: z.number(), kind: z.string().optional(), title: z.string().optional(), text: z.string().optional(), created: z.number().optional() })
  .loose();
export type Briefing = z.infer<typeof briefing>;

export const homeSummary = z
  .object({
    executive: z.object({ name: z.string().optional(), face: botFace.optional() }).loose().optional(),
    team: z.array(z.object({ id: z.string(), name: z.string().optional(), face: botFace.optional() }).loose()).default([]),
    briefing: briefing.optional(),
    proposals: z.array(proposal).default([]),
    mode: z.object({ mode: z.string().optional() }).loose().optional(),
  })
  .loose();
export type HomeSummary = z.infer<typeof homeSummary>;

export const homeSummaryGet = defineMethod("home.summary", empty, homeSummary);

/**
 * Each sign-in's state, by name (`{ok, unknown?, detail?}`): `ok:false` and not `unknown` is a
 * problem Core knows of. Read leniently (model.ts problemItems), so one odd entry costs nothing.
 */
export const authHealth = defineMethod("auth.health", empty, z.record(z.string(), z.unknown()));

declare module "../registry" {
  interface Methods {
    "schedule.list": typeof scheduleList;
    "onboarding.get": typeof onboardingGet;
    "home.summary": typeof homeSummaryGet;
    "auth.health": typeof authHealth;
  }
}
