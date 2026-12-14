/**
 * What Home reads (S02): the routines (`schedule.list`), the check-ins (`checkin.list`, which
 * also returns Core's built-in briefing, recap and prep rows), the briefings, and the setup
 * objectives (`onboarding.get`). Daemon: ControlServer handleScheduleList, ControlServerProactive,
 * ControlServerOnboarding.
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
export const checkinList = defineMethod("checkin.list", empty, z.object({ checkins: z.array(scheduleRow).default([]) }).loose());
export const briefingList = defineMethod("briefing.list", empty, z.object({ briefings: z.array(z.unknown()).default([]) }).loose());

export const onboardingState = z
  .object({ done: z.boolean().optional(), objectives: z.record(z.string(), z.string()).optional() })
  .loose();
export type OnboardingState = z.infer<typeof onboardingState>;

export const onboardingGet = defineMethod("onboarding.get", empty, onboardingState);

declare module "../registry" {
  interface Methods {
    "schedule.list": typeof scheduleList;
    "checkin.list": typeof checkinList;
    "briefing.list": typeof briefingList;
    "onboarding.get": typeof onboardingGet;
  }
}
