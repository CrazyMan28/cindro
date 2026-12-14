/**
 * The phone's state, reduced from inbound frames (ARCHITECTURE 4.6). Pure: every change makes
 * new objects and a frame that changes nothing returns the same state.
 */
import { CALL_STATES, knownCallState, type CallRecord, type CallState, type InFrame, type PhoneMessage } from "./frames";

export { CALL_STATES, type CallState, type PhoneMessage };

export const TERMINAL_STATES: ReadonlySet<CallState> = new Set<CallState>(["ended", "missed", "rejected", "failed", "timeout"]);
export const isTerminal = (s: CallState): boolean => TERMINAL_STATES.has(s);
const RINGING: ReadonlySet<CallState> = new Set<CallState>(["created", "ringing"]);
const MAX_LINES = 200;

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
  messages: Readonly<Record<string, PhoneMessage>>;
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
function derive(s: Omit<PhoneState, "incoming" | "active">): PhoneState {
  const out: PhoneState = { connection: s.connection, calls: s.calls, order: s.order, screening: s.screening, messages: s.messages };
  for (let i = s.order.length - 1; i >= 0; i--) {
    const key = s.order[i];
    const c = key === undefined ? undefined : s.calls[key];
    if (!c) continue;
    if (out.incoming === undefined && c.direction === "in" && RINGING.has(c.state)) out.incoming = c.id;
    if (out.active === undefined && !RINGING.has(c.state) && !isTerminal(c.state)) out.active = c.id;
  }
  return out;
}

function putCall(s: PhoneState, call: PhoneCall): PhoneState {
  const order = s.calls[call.id] ? s.order : [...s.order, call.id];
  return derive({ ...s, calls: { ...s.calls, [call.id]: call }, order });
}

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
  if (existing === next) return s;
  return putCall(s, next);
}

function addLine(s: PhoneState, callId: string, line: CallLine, echo: boolean): PhoneState {
  const c = s.calls[callId];
  if (!c) return s;
  const last = c.lines.at(-1);
  // Speech to text arrives twice (transcript_final and a call_message with source "stt").
  if (echo && last?.from === line.from && last.text === line.text) return s;
  const lines = [...c.lines, line].slice(-MAX_LINES);
  return { ...s, calls: { ...s.calls, [callId]: { ...c, lines } } };
}

function putMessage(s: PhoneState, m: PhoneMessage): PhoneState {
  return { ...s, messages: { ...s.messages, [m.id]: { ...s.messages[m.id], ...m } } };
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
      return addLine(s, f.callId, { from: f.fromExtension, text: f.content, mine: f.fromExtension === me }, f.source === "stt");
    case "transcript_final":
      return addLine(s, f.callId, { from: f.fromExtension, text: f.text, mine: f.fromExtension === me }, true);
    case "screening_started": {
      const session: ScreeningSession = { callId: f.callId, status: "live", lastSeq: f.seq, lines: [] };
      if (typeof f.callerNumber === "string") session.callerNumber = f.callerNumber;
      return { ...s, screening: { ...s.screening, [f.callId]: session } };
    }
    case "screening_update": {
      const cur = s.screening[f.callId] ?? { callId: f.callId, status: "live", lastSeq: -1, lines: [] };
      if (f.seq <= cur.lastSeq) return s;
      const session: ScreeningSession = { ...cur, lastSeq: f.seq, lines: [...cur.lines, { seq: f.seq, speaker: f.speaker, text: f.text }] };
      return { ...s, screening: { ...s.screening, [f.callId]: session } };
    }
    case "screening_ended": {
      const cur = s.screening[f.callId] ?? { callId: f.callId, status: "live", lastSeq: -1, lines: [] };
      const session: ScreeningSession = { ...cur, lastSeq: Math.max(cur.lastSeq, f.seq), status: f.outcome === "taken_over" ? "taken_over" : "ended" };
      return { ...s, screening: { ...s.screening, [f.callId]: session } };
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
