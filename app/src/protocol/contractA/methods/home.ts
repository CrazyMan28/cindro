/**
 * What Home reads (S02): the routines (`schedule.list`; for a person it returns every row
 * `checkin.list` would, Core's briefing, recap and prep included) and the setup objectives
 * (`onboarding.get`, each `open | addressed | skipped`). Daemon: ControlServer handleScheduleList,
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

export const onboardingState = z
  .object({ done: z.boolean().optional(), objectives: z.record(z.string(), z.string()).optional() })
  .loose();
export type OnboardingState = z.infer<typeof onboardingState>;

export const onboardingGet = defineMethod("onboarding.get", empty, onboardingState);

declare module "../registry" {
  interface Methods {
    "schedule.list": typeof scheduleList;
    "onboarding.get": typeof onboardingGet;
  }
}
