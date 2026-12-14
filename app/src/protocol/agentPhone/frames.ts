/**
 * The agent-phone server's /ws frames (ARCHITECTURE 4.6): flat `{type, …}` JSON, not Contract A.
 * Shapes follow phone/server/src (websocket/{hub,protocol}.ts, audio/audioGateway.ts,
 * twilio/screeningService.ts, messaging/warRoom.ts, mcp/tools.ts) and are pinned by
 * tests/vectors/agent-phone-frames.json. `auth` is deliberately not encodable here: the device
 * token never enters JS, so the native plugin authenticates by itself.
 */
import "../zodConfig";
import { z } from "zod";

/** Core's call states (phone/server/src/types.ts CallState); the last five are terminal. */
export const CALL_STATES = [
  "created", "ringing", "accepted", "active", "listening", "transcribing", "agent_thinking", "speaking", "waiting_for_user",
  "ended", "missed", "rejected", "failed", "timeout",
] as const;
export type CallState = (typeof CALL_STATES)[number];

const ext = z.string().regex(/^\d{2,8}$/);
const id = z.string().min(1);
/** A call state as the server sends it: Core's 14, or one added later (kept, see knownCallState). */
const anyState = z.string().min(1);

const KNOWN_STATES: ReadonlySet<string> = new Set(CALL_STATES);
/** The state when it is one of Core's 14, else undefined (a state added after this app). */
export const knownCallState = (s: string): CallState | undefined => (KNOWN_STATES.has(s) ? (s as CallState) : undefined);

// ── Outbound: exactly what this app may send (strict objects). ──────────────────────────────

const callVerb = <T extends string>(type: T) =>
  z.strictObject({ type: z.literal(type), callId: id, extension: ext, reason: z.string().optional() });

const outSchemas = {
  presence_update: z.strictObject({
    type: z.literal("presence_update"),
    extension: ext,
    online: z.boolean(),
    status: z.string().optional(),
    currentTask: z.string().optional(),
  }),
  ping: z.strictObject({ type: z.literal("ping") }),
  dial: z.strictObject({
    type: z.literal("dial"),
    fromExtension: ext,
    toExtension: ext,
    reason: z.string().optional(),
    urgency: z.string().optional(),
    sessionId: z.string().optional(),
  }),
  call_accept: z.strictObject({ type: z.literal("call_accept"), callId: id, extension: ext }),
  call_reject: callVerb("call_reject"),
  call_end: callVerb("call_end"),
  call_message: z.strictObject({
    type: z.literal("call_message"),
    callId: id,
    fromExtension: ext,
    toExtension: ext.optional(),
    content: z.string().min(1),
  }),
  audio_start: z.strictObject({
    type: z.literal("audio_start"),
    callId: id,
    fromExtension: ext,
    audioFormat: z.string().min(1),
    sampleRate: z.number().int().positive(),
    channels: z.number().int().positive(),
  }),
  audio_chunk: z.strictObject({ type: z.literal("audio_chunk"), callId: id, fromExtension: ext, audioBase64: z.string() }),
  audio_end: z.strictObject({ type: z.literal("audio_end"), callId: id, fromExtension: ext }),
  screening_take_over: z.strictObject({ type: z.literal("screening_take_over"), callId: id, extension: ext }),
  screening_end: z.strictObject({ type: z.literal("screening_end"), callId: id, extension: ext }),
  device_message_ack: z.strictObject({ type: z.literal("device_message_ack"), messageId: id }),
  device_message_read: z.strictObject({ type: z.literal("device_message_read"), messageId: id }),
  device_message_reply: z
    .strictObject({
      type: z.literal("device_message_reply"),
      messageId: id,
      responseText: z.string().optional(),
      selectedOption: z.string().optional(),
    })
    .refine((f) => Boolean(f.responseText) || Boolean(f.selectedOption), "a reply needs text or an option"),
};

type OutSchemas = typeof outSchemas;
export type OutType = keyof OutSchemas;
export type OutFrame = { [K in OutType]: z.infer<OutSchemas[K]> }[OutType];
export const OUT_TYPES = Object.keys(outSchemas) as OutType[];

export class PhoneFrameError extends Error {
  override name = "PhoneFrameError";
  constructor(
    readonly reason: "type" | "fields",
    message: string,
  ) {
    super(message);
  }
}

const isOutType = (t: unknown): t is OutType => typeof t === "string" && Object.hasOwn(outSchemas, t);

/** Validates an outbound frame and returns its JSON; throws PhoneFrameError. */
export function encodeOut(frame: OutFrame): string {
  const type: unknown = (frame as { type?: unknown }).type;
  if (!isOutType(type)) throw new PhoneFrameError("type", `not a frame this app sends: ${String(type)}`);
  const got = outSchemas[type].safeParse(frame);
  if (!got.success) throw new PhoneFrameError("fields", `${type}: ${got.error.issues.map((i) => i.message).join("; ")}`);
  return JSON.stringify(got.data);
}

// ── Inbound: what the server sends (loose objects: the server adds fields). ──────────────────

const nullableText = z.string().nullable().optional();
/** The server's CallRecord row. `state` may be one this app does not know yet (knownCallState). */
const callRecord = z.looseObject({
  id,
  from_extension: z.string(),
  to_extension: z.string(),
  state: anyState,
  reason: nullableText,
  urgency: nullableText,
  session_id: nullableText,
  failure_reason: nullableText,
});
export type CallRecord = z.infer<typeof callRecord>;

/** The server's MessageRow (messaging/messageService.ts). Only `id` is required: a merge may be partial. */
const messageRecord = z.looseObject({
  id,
  thread_id: z.string().optional(),
  call_id: nullableText,
  from_extension: z.string().optional(),
  to_extension: z.string().optional(),
  from_type: z.string().optional(),
  to_type: z.string().optional(),
  title: z.string().optional(),
  body: z.string().optional(),
  /** low | normal | urgent | critical */
  priority: z.string().optional(),
  /** queued | delivered | read | replied | expired */
  status: z.string().optional(),
  /** 0 or 1 */
  requires_response: z.number().optional(),
  /** A JSON array of strings, as text: read it with responseOptions. */
  response_options: z.string().optional(),
  response_text: nullableText,
  selected_option: nullableText,
  created_at: z.string().optional(),
});
export type PhoneMessage = z.infer<typeof messageRecord>;

/** A call row from the REST API (GET /api/calls/:id adds fields; they are kept), or undefined. */
export function asCallRecord(data: unknown): CallRecord | undefined {
  const got = callRecord.safeParse(data);
  return got.success ? got.data : undefined;
}

/** A message row from the REST API, or undefined. */
export function asPhoneMessage(data: unknown): PhoneMessage | undefined {
  const got = messageRecord.safeParse(data);
  return got.success ? got.data : undefined;
}

/** A message's answer buttons (its `response_options` JSON text); [] when none or unreadable. */
export function responseOptions(m: PhoneMessage): string[] {
  if (typeof m.response_options !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(m.response_options);
    return Array.isArray(parsed) ? parsed.filter((o): o is string => typeof o === "string") : [];
  } catch {
    return [];
  }
}

const inn = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.looseObject({ type: z.literal(type), ...shape });
const withCall = { callId: id, call: callRecord };
const aboutCall = { callId: id, call: callRecord.optional() };
const audioEcho = { callId: id, fromExtension: z.string(), bytes: z.number().optional(), audioFormat: z.string().optional(), sampleRate: z.number().optional(), channels: z.number().optional() };
const extensions = z.array(z.string());

const inSchemas = {
  hello: inn("hello", { requiresAuth: z.boolean().optional(), extension: z.string().optional(), role: z.string().optional(), protocol: z.string().optional() }),
  error: inn("error", { code: z.string().optional(), message: z.string().optional() }),
  pong: inn("pong", {}),
  incoming_call: inn("incoming_call", withCall),
  dial_result: inn("dial_result", withCall),
  missed_call: inn("missed_call", withCall),
  call_accept: inn("call_accept", { ...aboutCall, extension: z.string().optional(), conference_roster: extensions.optional() }),
  call_reject: inn("call_reject", { ...aboutCall, reason: z.string().optional() }),
  call_end: inn("call_end", { ...aboutCall, reason: z.string().optional() }),
  call_state: inn("call_state", { ...aboutCall, state: anyState }),
  call_timeout: inn("call_timeout", aboutCall),
  // A dial the hub refuses before any call exists (a group, an agent that cannot start) has no
  // call: only `reason` (cannot_direct_dial_group, agent_unavailable), `message` and maybe
  // `toExtension`. A failed call has its record and maybe `code`.
  call_failed: inn("call_failed", {
    callId: id.optional(),
    call: callRecord.optional(),
    code: z.string().optional(),
    reason: z.string().optional(),
    message: z.string().optional(),
    toExtension: z.string().optional(),
  }).refine((f) => f.callId !== undefined || f.reason !== undefined, "a call_failed names its call or a reason"),
  call_message: inn("call_message", {
    callId: id,
    fromExtension: z.string(),
    toExtension: z.string().optional(),
    content: z.string(),
    source: z.string().optional(),
  }),
  call_live_log: inn("call_live_log", { callId: id, message: messageRecord }),
  transcript_final: inn("transcript_final", { callId: id, fromExtension: z.string(), text: z.string() }),
  tts_start: inn("tts_start", { callId: id, messageId: id, text: z.string().optional(), audioFormat: z.string().optional(), mimeType: z.string().optional() }),
  tts_chunk: inn("tts_chunk", { callId: id, messageId: id, audioBase64: z.string(), audioFormat: z.string().optional(), mimeType: z.string().optional() }),
  tts_end: inn("tts_end", { callId: id, messageId: id, bytes: z.number().optional() }),
  tts_local: inn("tts_local", { callId: id, messageId: id, voiceId: z.string(), text: z.string(), sampleRate: z.number().optional(), speed: z.number().optional() }),
  audio_error: inn("audio_error", { callId: id, messageId: z.string().optional(), code: z.string().optional(), message: z.string().optional() }),
  audio_start: inn("audio_start", audioEcho),
  audio_chunk_ack: inn("audio_chunk_ack", audioEcho),
  audio_end: inn("audio_end", audioEcho),
  screening_started: inn("screening_started", { callId: id, seq: z.number(), callerNumber: z.string().nullable().optional(), callSid: z.string().optional() }),
  screening_update: inn("screening_update", { callId: id, seq: z.number(), speaker: z.string(), text: z.string() }),
  screening_ended: inn("screening_ended", { callId: id, seq: z.number(), reason: z.string().optional(), outcome: z.string().optional() }),
  message_new: inn("message_new", { message: messageRecord }),
  message_updated: inn("message_updated", { message: messageRecord }),
  message_read: inn("message_read", { message: messageRecord }),
  message_reply: inn("message_reply", { message: messageRecord, reply: messageRecord }),
  missed_call_fallback: inn("missed_call_fallback", { message: messageRecord }),
  callback_request: inn("callback_request", { from_extension: z.string(), to_extension: z.string().optional(), reason: z.string().optional() }),
  session_update: inn("session_update", { callId: id, state: z.string().optional(), sessionId: z.string().nullable().optional() }),
  presence_update: inn("presence_update", { extension: z.string(), online: z.boolean(), currentSessionId: z.string().nullable().optional() }),
  agent_status: inn("agent_status", { agent: z.looseObject({ id: z.string().optional(), extension: z.string().optional() }) }),
  approval_request: inn("approval_request", { approval: z.looseObject({ id }) }),
  approval_response: inn("approval_response", { approval: z.looseObject({ id }) }),
  red_alert: inn("red_alert", { group_id: z.string(), from: z.string(), message: z.string(), subject: z.string().optional(), alerted: extensions.optional() }),
  red_alert_ack: inn("red_alert_ack", {
    mode: z.string(),
    callId: z.string().nullable(),
    agents: z.array(z.looseObject({ extension: z.string(), name: z.string().optional() })),
    message: z.string().optional(),
  }),
  red_alert_empty: inn("red_alert_empty", { message: z.string().optional() }),
  war_room_join: inn("war_room_join", { callId: id, from: z.string(), subject: z.string().optional() }),
  conference_roster: inn("conference_roster", { callId: id, members: extensions, kicked: z.string().optional() }),
  send_sms: inn("send_sms", { number: z.string().min(1), body: z.string() }),
};

type InSchemas = typeof inSchemas;
export type InType = keyof InSchemas;
export type InFrame = { [K in InType]: z.infer<InSchemas[K]> }[InType];
export type InFrameOf<T extends InType> = z.infer<InSchemas[T]>;
export const IN_TYPES = Object.keys(inSchemas) as InType[];

export type DecodeError = "json" | "shape" | "unknown_type" | "fields";
export type Decoded = { ok: true; frame: InFrame } | { ok: false; error: DecodeError; type?: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInType = (t: string): t is InType => Object.hasOwn(inSchemas, t);

/** Parses one inbound frame (text or an already-parsed object). Never throws. */
export function decodeIn(input: unknown): Decoded {
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: "json" };
    }
  }
  if (!isObject(raw) || typeof raw.type !== "string") return { ok: false, error: "shape" };
  const type = raw.type;
  if (!isInType(type)) return { ok: false, error: "unknown_type", type };
  // A call's id comes as `callId` or inside the call record.
  const call = raw.call;
  const withId = raw.callId === undefined && isObject(call) && typeof call.id === "string" ? { ...raw, callId: call.id } : raw;
  const got = inSchemas[type].safeParse(withId);
  return got.success ? { ok: true, frame: got.data } : { ok: false, error: "fields", type };
}
