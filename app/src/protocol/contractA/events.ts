/**
 * Core's events, typed (ARCHITECTURE 4.1). Each event is declared once with a zod schema for its
 * data; parseEvent never throws: anything it does not know (a new Core, a wrong shape) comes back
 * as `known: false` so the UI can show a NoticeCard instead of crashing.
 */
import { z } from "zod";

/** Every NormalizedBrainEvent kind Core sends (core/src/Protocol.cpp kindToString). */
export const BRAIN_EVENT_KINDS = [
  "thread_started", "turn_started", "thinking", "message", "message_delta", "tool_call", "tool_result",
  "approval", "chat_card", "widget_state", "attachment", "diff", "usage", "final", "error", "driving.state", "unknown",
] as const;
export type BrainEventKind = (typeof BRAIN_EVENT_KINDS)[number];
const KINDS: ReadonlySet<string> = new Set(BRAIN_EVENT_KINDS);

const brainEvent = z.looseObject({ kind: z.string() });

/** A brain event in a session. Ephemeral ones (deltas) have no seq. */
const sessionEvent = z.looseObject({
  session_id: z.string(),
  ev: brainEvent,
  seq: z.number().optional(),
  ts: z.number().optional(),
});

const EVENTS = {
  "session.event": sessionEvent,
  /** After a subscribe's replay; `count` is added by the link (new events delivered). */
  "session.replayed": z.looseObject({ session_id: z.string(), last_seq: z.number(), count: z.number().optional() }),
  "approval.requested": z.looseObject({}),
  "approval.resolved": z.looseObject({}),
  "question.asked": z.looseObject({ question_id: z.string(), session_id: z.string().optional(), question: z.string().optional() }),
  "question.resolved": z.looseObject({}),
  "device.state": z.looseObject({}),
  "judge.verdict": z.looseObject({}),
  "policy.decision": z.looseObject({}),
  /** P04: a device paired, left, went on- or offline, or what bots may use on it changed. */
  "devices.changed": z.looseObject({ device_id: z.string().optional() }),
  "coding.changed": z.looseObject({ device_id: z.string().optional() }),
  /** P04: an install or sign-in's progress on a computer. */
  "coding.install": z.looseObject({ device_id: z.string(), agent: z.string(), state: z.string(), action: z.string().optional(), message: z.string().optional() }),
  /** A host-security change was applied (or failed) after its OK. */
  "security.configuration_applied": z.looseObject({ approval_id: z.string().optional(), method: z.string().optional(), ok: z.boolean().optional(), error: z.string().optional() }),
  /** P05: a folder's files, where it lives on a computer, its roots (after your OK), a new conflict. */
  "workspace.changed": z.looseObject({ bot: z.string().optional(), path: z.string().optional() }),
  "workspace.folders.changed": z.looseObject({ bot: z.string().optional() }),
  "workspace.roots.changed": z.looseObject({ root_id: z.string().optional(), approval_id: z.string().optional(), applied: z.boolean().optional(), error: z.string().optional() }),
  "workspace.conflict.detected": z.looseObject({ root_id: z.string().optional() }),
  /** A Brain test's answer (P02): `profile.test` returns `testing`, then this. */
  "profile.test.result": z.looseObject({ provider: z.string(), model: z.string().optional(), ok: z.boolean(), detail: z.string().optional() }),
} as const;

type Events = typeof EVENTS;
export type EventName = keyof Events;
export type EventData<E extends EventName> = z.infer<Events[E]>;

export type ParsedEvent =
  | { known: true; event: "session.event"; data: EventData<"session.event">; unknownKind: boolean }
  | { [E in Exclude<EventName, "session.event">]: { known: true; event: E; data: EventData<E>; unknownKind?: undefined } }[Exclude<EventName, "session.event">]
  | { known: false; event: string; data: unknown };

export function eventNames(): EventName[] {
  return Object.keys(EVENTS) as EventName[];
}

const isName = (e: string): e is EventName => Object.hasOwn(EVENTS, e);

export function parseEvent(e: { event: string; data: unknown }): ParsedEvent {
  const unknown: ParsedEvent = { known: false, event: e.event, data: e.data };
  if (!isName(e.event)) return unknown;
  const r = EVENTS[e.event].safeParse(e.data);
  if (!r.success) return unknown;
  if (e.event === "session.event") {
    const data = r.data as EventData<"session.event">;
    return { known: true, event: "session.event", data, unknownKind: !KINDS.has(data.ev.kind) };
  }
  return { known: true, event: e.event, data: r.data } as ParsedEvent;
}
