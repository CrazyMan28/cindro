/**
 * The phone's state, reduced from inbound frames (ARCHITECTURE 4.6). Pure: every change makes
 * new objects and a frame that changes nothing returns the same state. The local changes the
 * bridges make (my own lines, listed messages, a resync after a gap) are pure functions here too.
 */
import { CALL_STATES, knownCallState, type CallRecord, type CallState, type InFrame, type PhoneMessage } from "./frames";

export { CALL_STATES, type CallState, type PhoneMessage };

export const TERMINAL_STATES: ReadonlySet<CallState> = new Set<CallState>(["ended", "missed", "rejected", "failed", "timeout"]);
export const isTerminal = (s: CallState): boolean => TERMINAL_STATES.has(s);
const RINGING: ReadonlySet<CallState> = new Set<CallState>(["created", "ringing"]);
const MAX_LINES = 200;
/** Calls kept (live ones are never dropped; the oldest ended go first). */
export const MAX_CALLS = 100;
/** Messages kept, oldest dropped. */
export const MAX_MESSAGES = 500;
/** Screening sessions kept, oldest dropped. */
export const MAX_SCREENING = 50;

export interface CallLine {
  from: string;
  text: string;
  mine: boolean;
}

export interface PhoneCall {
  id: string;
  state: CallState;
  /** `in` when the call was addressed to this extension. */
  direction: "in" | "out";
  /** The other side's extension. */
  peer: string;
  reason?: string;
  urgency?: string;
  lines: CallLine[];
}

export interface ScreeningLine {
  seq: number;
  speaker: string;
  text: string;
}

export interface ScreeningSession {
  callId: string;
  callerNumber?: string;
  status: "live" | "taken_over" | "ended";
  lastSeq: number;
  lines: ScreeningLine[];
}

export type PhoneLinkState = "idle" | "connecting" | "online" | "offline";

/** The hub's last `{type:"error"}`: it refused one of this client's frames (they are not correlated). */
export interface PhoneHubError {
  code?: string;
  message: string;
}

export interface PhoneState {
  connection: PhoneLinkState;
  calls: Readonly<Record<string, PhoneCall>>;
  /** Call ids, oldest first. */
  order: readonly string[];
  /** The newest call ringing for this extension. */
  incoming?: string;
  /** The newest call that is up (accepted and not ended). */
  active?: string;
  screening: Readonly<Record<string, ScreeningSession>>;
  /** By id, oldest first. */
  messages: Readonly<Record<string, PhoneMessage>>;
  lastError?: PhoneHubError;
}

export const emptyPhone = (): PhoneState => ({ connection: "idle", calls: {}, order: [], screening: {}, messages: {} });

/** Frames that end a call, and the state each ends it with (the record may lag behind). */
const ENDS: Partial<Record<InFrame["type"], CallState>> = {
  call_end: "ended",
  call_timeout: "timeout",
  call_failed: "failed",
  call_reject: "rejected",
  missed_call: "missed",
};

function fromRecord(r: CallRecord, me: string): PhoneCall {
  const direction = r.to_extension === me ? "in" : "out";
  // A state added to the server after this app is some live in-call state.
  const state = knownCallState(r.state) ?? "active";
  const call: PhoneCall = { id: r.id, state, direction, peer: direction === "in" ? r.from_extension : r.to_extension, lines: [] };
  if (typeof r.reason === "string") call.reason = r.reason;
  if (typeof r.urgency === "string") call.urgency = r.urgency;
  return call;
}

/** Recomputes `incoming` and `active` from the calls, newest first. */
function derive(s: PhoneState): PhoneState {
  const out: PhoneState = { connection: s.connection, calls: s.calls, order: s.order, screening: s.screening, messages: s.messages };
  if (s.lastError) out.lastError = s.lastError;
  for (let i = s.order.length - 1; i >= 0; i--) {
    const key = s.order[i];
    const c = key === undefined ? undefined : s.calls[key];
    if (!c) continue;
    if (out.incoming === undefined && c.direction === "in" && RINGING.has(c.state)) out.incoming = c.id;
    if (out.active === undefined && !RINGING.has(c.state) && !isTerminal(c.state)) out.active = c.id;
  }
  return out;
}

/** Drops the oldest ended calls while there are more than MAX_CALLS. */
function bound(calls: Record<string, PhoneCall>, order: string[]): { calls: Record<string, PhoneCall>; order: string[] } {
  let extra = order.length - MAX_CALLS;
  if (extra <= 0) return { calls, order };
  const kept: string[] = [];
  const next: Record<string, PhoneCall> = {};
  for (const id of order) {
    const c = calls[id];
    if (!c) continue;
    if (extra > 0 && isTerminal(c.state)) {
      extra--;
      continue;
    }
    kept.push(id);
    next[id] = c;
  }
  return { calls: next, order: kept };
}

function putCall(s: PhoneState, call: PhoneCall): PhoneState {
  const isNew = !s.calls[call.id];
  const { calls, order } = isNew ? bound({ ...s.calls, [call.id]: call }, [...s.order, call.id]) : { calls: { ...s.calls, [call.id]: call }, order: [...s.order] };
  return derive({ ...s, calls, order });
}

const sameCall = (a: PhoneCall, b: PhoneCall) => a.state === b.state && a.reason === b.reason;

function callFrame(s: PhoneState, f: InFrame & { callId: string; call?: CallRecord | undefined }, me: string): PhoneState {
  const existing = s.calls[f.callId];
  if (existing && isTerminal(existing.state)) return s;
  const record = f.call;
  const base = existing ?? (record ? fromRecord(record, me) : undefined);
  if (!base) return s;
  let state: CallState;
  const ends = ENDS[f.type];
  if (ends) state = ends;
  else if (f.type === "call_state") state = knownCallState(f.state) ?? base.state;
  else if (record) state = knownCallState(record.state) ?? base.state;
  else if (f.type === "call_accept") state = "accepted";
  else return s;
  const next: PhoneCall = { ...base, state };
  if (record && typeof record.reason === "string") next.reason = record.reason;
  if (existing && sameCall(existing, next)) return s;
  return putCall(s, next);
}

function addLine(s: PhoneState, callId: string, line: CallLine): PhoneState {
  const c = s.calls[callId];
  if (!c) return s;
  const lines = [...c.lines, line].slice(-MAX_LINES);
  return { ...s, calls: { ...s.calls, [callId]: { ...c, lines } } };
}

/** My own words in a call (the hub sends them only to the other side). Blank text adds nothing. */
export function addMyLine(s: PhoneState, callId: string, me: string, text: string): PhoneState {
  const words = text.trim();
  return words === "" ? s : addLine(s, callId, { from: me, text: words, mine: true });
}

/** Keeps the newest `max` keys of a record (insertion order is age). */
function newest<T>(r: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(r);
  if (keys.length <= max) return r;
  const out: Record<string, T> = {};
  for (const k of keys.slice(-max)) {
    const v = r[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function putMessage(s: PhoneState, m: PhoneMessage): PhoneState {
  return { ...s, messages: newest({ ...s.messages, [m.id]: { ...s.messages[m.id], ...m } }, MAX_MESSAGES) };
}

/** Merges listed (or REST-returned) messages; never an event. */
export function putMessages(s: PhoneState, list: readonly PhoneMessage[]): PhoneState {
  return list.reduce(putMessage, s);
}

function putScreening(s: PhoneState, session: ScreeningSession): PhoneState {
  return { ...s, screening: newest({ ...s.screening, [session.callId]: session }, MAX_SCREENING) };
}

/** The calls that are not over, oldest first (to resync after a gap). */
export function liveCallIds(s: PhoneState): string[] {
  return s.order.filter((id) => {
    const c = s.calls[id];
    return c !== undefined && !isTerminal(c.state);
  });
}

/**
 * Brings one call in line with the server's record after a gap (GET /api/calls/:id). A record
 * that is over ends the call here too; `undefined` (the server has no such call) fails it.
 */
export function syncCall(s: PhoneState, callId: string, record: CallRecord | undefined, me: string): PhoneState {
  const existing = s.calls[callId];
  if (!existing || isTerminal(existing.state)) return s;
  const state = record ? (knownCallState(record.state) ?? existing.state) : "failed";
  if (state === existing.state) return s;
  const base = record ? { ...fromRecord(record, me), lines: existing.lines } : existing;
  return putCall(s, { ...base, state });
}

/** Applies one inbound frame for extension `me`. */
export function reducePhone(s: PhoneState, f: InFrame, me: string): PhoneState {
  switch (f.type) {
    case "incoming_call":
    case "dial_result":
    case "missed_call":
    case "call_accept":
    case "call_reject":
    case "call_end":
    case "call_state":
    case "call_timeout":
      return callFrame(s, f, me);
    case "call_failed":
      // A dial the hub refused before any call existed names no call.
      return f.callId === undefined ? s : callFrame(s, { ...f, callId: f.callId }, me);
    case "call_message":
      // Speech to text comes twice: transcript_final (kept) and a call_message with source
      // "stt" (dropped, as Core's bridge does). Never dedupe by text: words can repeat.
      if (f.source === "stt") return s;
      return addLine(s, f.callId, { from: f.fromExtension, text: f.content, mine: f.fromExtension === me });
    case "transcript_final":
      return addLine(s, f.callId, { from: f.fromExtension, text: f.text, mine: f.fromExtension === me });
    case "error": {
      const lastError: PhoneHubError = { message: f.message ?? f.code ?? "the phone server refused a request" };
      if (f.code !== undefined) lastError.code = f.code;
      return { ...s, lastError };
    }
    case "screening_started": {
      const cur = s.screening[f.callId];
      const session: ScreeningSession = cur ? { ...cur, status: "live", lastSeq: Math.max(cur.lastSeq, f.seq) } : { callId: f.callId, status: "live", lastSeq: f.seq, lines: [] };
      if (typeof f.callerNumber === "string") session.callerNumber = f.callerNumber;
      return putScreening(s, session);
    }
    case "screening_update": {
      const cur = s.screening[f.callId] ?? { callId: f.callId, status: "live", lastSeq: -1, lines: [] };
      if (f.seq <= cur.lastSeq) return s;
      return putScreening(s, { ...cur, lastSeq: f.seq, lines: [...cur.lines, { seq: f.seq, speaker: f.speaker, text: f.text }] });
    }
    case "screening_ended": {
      const cur = s.screening[f.callId] ?? { callId: f.callId, status: "live", lastSeq: -1, lines: [] };
      return putScreening(s, { ...cur, lastSeq: Math.max(cur.lastSeq, f.seq), status: f.outcome === "taken_over" ? "taken_over" : "ended" });
    }
    case "message_new":
    case "message_updated":
    case "message_read":
    case "missed_call_fallback":
      return putMessage(s, f.message);
    case "message_reply":
      return putMessage(putMessage(s, f.message), f.reply);
    default:
      return s;
  }
}
