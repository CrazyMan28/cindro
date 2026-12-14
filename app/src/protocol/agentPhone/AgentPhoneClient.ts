/**
 * One phone client for the UI (L06 calls, P09 phone settings; ARCHITECTURE 4.6), whatever holds
 * the agent-phone socket: Core on the desktop (CorePhoneBridge), the cindro-phone plugin on
 * Android (NativePhoneBridge). Both feed the same PhoneStore through decodeIn and reducePhone.
 */
import { emptyPhone, liveCallIds, reducePhone, syncCall, type PhoneLinkState, type PhoneState } from "./callState";
import { asCallRecord, asPhoneMessage, decodeIn, PhoneFrameError, type InFrame, type PhoneMessage } from "./frames";

export interface PhoneCapabilities {
  /** `upload`: PCM16 from JS, sent for speech to text on release. `native`: the device's own mic. */
  ptt: "upload" | "native";
  screening: boolean;
  /** Call audio is played by native code (no tts_* playback in JS). */
  nativeAudio: boolean;
}

export interface ReplyInput {
  text?: string;
  option?: string;
}

export type PhoneHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Actions (dial, accept, reject, end, say, screening) resolve once the frame is written: the hub
 * answers with frames (dial_result, call_accept, call_end), and refuses with an uncorrelated
 * `{type:"error"}` that lands in `state().lastError`. Every rejection is a PhoneError whose code
 * is one of PHONE_ERROR_CODES or `http_<status>`.
 */
export interface AgentPhoneClient {
  readonly kind: "core" | "native";
  readonly capabilities: PhoneCapabilities;
  state(): PhoneState;
  subscribe(fn: (s: PhoneState) => void): () => void;
  /** Every decoded inbound frame, after it has been applied to the state. */
  events(fn: (f: InFrame) => void): () => void;
  start(): Promise<void>;
  stop(): void;
  dial(toExtension: string, reason?: string): Promise<void>;
  accept(callId: string): Promise<void>;
  reject(callId: string, reason?: string): Promise<void>;
  end(callId: string): Promise<void>;
  /** Text into a call (the bot hears it as words). */
  say(callId: string, text: string): Promise<void>;
  pttStart(callId: string): Promise<void>;
  pttChunk(callId: string, pcm16: Uint8Array): Promise<void>;
  /** Ends push to talk; resolves with the words heard ("" for none). */
  pttEnd(callId: string): Promise<string>;
  screeningTakeOver(callId: string): Promise<void>;
  screeningEnd(callId: string): Promise<void>;
  messages(): Promise<PhoneMessage[]>;
  reply(messageId: string, input: ReplyInput): Promise<void>;
  markRead(messageId: string): Promise<void>;
  /**
   * The phone server's REST for the screens F13 does not wrap (L06 call history, P09 phone
   * settings, S09 threads). The token stays in Core or the plugin; Core allows only its route
   * list (`forbidden` otherwise). Resolves with a 2xx reply's data, else an http_<status> error.
   */
  http(method: PhoneHttpMethod, path: string, body?: Record<string, unknown>): Promise<unknown>;
}

/**
 * Every code a PhoneError carries, plus `http_<status>` for a phone server REST answer:
 * - bad_frame: this client built something the server would refuse (a blank reply, a bad frame).
 * - bad_request: Core refused the frame (not on the phone.ws.send allow-list).
 * - bad_state: the action does not fit the call's state.
 * - blocked_by_phone_policy, phone_tool_error: Core's phone policy, or the phone server's tool refused.
 * - forbidden: Core's phone.http allow-list refused the route.
 * - offline: the device socket is down (Android).
 * - phone_not_configured, phone_not_connected, phone_unreachable: no phone, the socket is not
 *   up yet, or the server could not be reached.
 * - ptt_too_long: a push to talk recording over the upload cap.
 * - timeout, unsupported: no answer in time, or this Core or plugin lacks the method.
 */
export const PHONE_ERROR_CODES = [
  "bad_frame",
  "bad_request",
  "bad_state",
  "blocked_by_phone_policy",
  "forbidden",
  "offline",
  "phone_not_configured",
  "phone_not_connected",
  "phone_tool_error",
  "phone_unreachable",
  "ptt_too_long",
  "timeout",
  "unsupported",
] as const;
export type PhoneErrorCode = (typeof PHONE_ERROR_CODES)[number] | `http_${string}`;

const KNOWN_CODES: ReadonlySet<string> = new Set(PHONE_ERROR_CODES);
const isKnownCode = (code: string): code is PhoneErrorCode => KNOWN_CODES.has(code) || /^http_\d{3}$/.test(code);

export class PhoneError extends Error {
  override name = "PhoneError";
  /** Set when push to talk heard words but sending them failed: the words are not lost. */
  heard?: string;
  constructor(
    readonly code: PhoneErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Maps any thrown error to a PhoneError with a documented code. A Core or plugin without the
 * method is `unsupported`; an unknown code is `phone_unreachable` and the message names it.
 */
export function toPhoneError(e: unknown): PhoneError {
  if (e instanceof PhoneError) return e;
  if (e instanceof PhoneFrameError) return new PhoneError("bad_frame", e.message);
  const message = e instanceof Error ? e.message : String(e);
  const code = typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : undefined;
  if (code === undefined) return new PhoneError("phone_unreachable", message);
  if (isKnownCode(code)) return new PhoneError(code, message);
  if (code === "unknown_method" || code === "not_implemented" || code === "unimplemented") return new PhoneError("unsupported", message);
  return new PhoneError("phone_unreachable", `${code}: ${message}`);
}

export interface HttpReply {
  status: number;
  data?: unknown;
  text?: string | undefined;
}

/** A 2xx reply's data; otherwise an http_<status> PhoneError with the server's `error`. */
export function httpData(r: HttpReply): unknown {
  if (r.status >= 200 && r.status < 300) return r.data;
  const d = r.data;
  const said = typeof d === "object" && d !== null && "error" in d && typeof d.error === "string" ? d.error : undefined;
  throw new PhoneError(`http_${String(r.status)}`, said ?? r.text ?? `phone server answered ${String(r.status)}`);
}

export const messagesPath = (extension: string) => `/api/messages?extension=${encodeURIComponent(extension)}&limit=100`;
export const callPath = (callId: string, verb: "accept" | "reject" | "end") => `/api/calls/${encodeURIComponent(callId)}/${verb}`;
export const messagePath = (messageId: string, verb: "reply" | "read") => `/api/messages/${encodeURIComponent(messageId)}/${verb}`;

/** The REST reply body: trimmed text and/or the chosen option; neither is refused. */
export function replyBody(input: ReplyInput): Record<string, string> {
  const body: Record<string, string> = {};
  const text = input.text?.trim() ?? "";
  const option = input.option?.trim() ?? "";
  if (text !== "") body.response_text = text;
  if (option !== "") body.selected_option = option;
  if (text === "" && option === "") throw new PhoneError("bad_frame", "a reply needs text or an option");
  return body;
}

/** The rows a REST reply (`{original, reply}`) or read (the message) returns, to keep the store current. */
export function messagesFrom(data: unknown): PhoneMessage[] {
  if (typeof data !== "object" || data === null) return [];
  const rows = "original" in data ? [data.original, "reply" in data ? data.reply : undefined] : [data];
  return rows.map(asPhoneMessage).filter((m): m is PhoneMessage => m !== undefined);
}

/** The message list from GET /api/messages (an array, or `{messages}`). */
export function messageList(data: unknown): PhoneMessage[] {
  const list: unknown = Array.isArray(data) ? data : typeof data === "object" && data !== null && "messages" in data ? data.messages : [];
  return Array.isArray(list) ? list.map(asPhoneMessage).filter((m): m is PhoneMessage => m !== undefined) : [];
}

/** State + listeners shared by both bridges. A listener that throws never breaks the others. */
export class PhoneStore {
  private s: PhoneState = emptyPhone();
  private readonly stateFns = new Set<(s: PhoneState) => void>();
  private readonly frameFns = new Set<(f: InFrame) => void>();
  /** Listener throws caught so far (a UI bug, never the phone's). */
  listenerErrors = 0;

  constructor(private readonly me: string) {}

  get state(): PhoneState {
    return this.s;
  }

  subscribe(fn: (s: PhoneState) => void): () => void {
    this.stateFns.add(fn);
    return () => { this.stateFns.delete(fn); };
  }

  events(fn: (f: InFrame) => void): () => void {
    this.frameFns.add(fn);
    return () => { this.frameFns.delete(fn); };
  }

  /** Decodes and applies a raw frame; a frame that does not decode is dropped. */
  ingestRaw(raw: unknown): void {
    const got = decodeIn(raw);
    if (got.ok) this.ingest(got.frame);
  }

  ingest(f: InFrame): void {
    this.set(reducePhone(this.s, f, this.me));
    for (const fn of [...this.frameFns]) this.call(fn, f);
  }

  /** A local change (my own line, a listed message, a resync): state listeners only, no event. */
  update(fn: (s: PhoneState) => PhoneState): void {
    this.set(fn(this.s));
  }

  setConnection(c: PhoneLinkState): void {
    if (this.s.connection !== c) this.set({ ...this.s, connection: c });
  }

  private set(next: PhoneState): void {
    if (next === this.s) return;
    this.s = next;
    for (const fn of [...this.stateFns]) this.call(fn, next);
  }

  private call<T>(fn: (v: T) => void, v: T): void {
    try {
      fn(v);
    } catch {
      this.listenerErrors++;
    }
  }
}

/**
 * After a gap (Core's socket or the plugin was down) frames were missed: checks every live call
 * with GET /api/calls/:id. Ended at the server ends it here; 404 (gone) fails it; any other
 * error leaves it for the next reconnect.
 */
export async function resyncCalls(store: PhoneStore, me: string, get: (path: string) => Promise<unknown>): Promise<void> {
  for (const id of liveCallIds(store.state)) {
    let data: unknown;
    try {
      data = await get(`/api/calls/${encodeURIComponent(id)}`);
    } catch (e) {
      if (e instanceof PhoneError && e.code === "http_404") store.update((s) => syncCall(s, id, undefined, me));
      continue;
    }
    const record = asCallRecord(data);
    if (record) store.update((s) => syncCall(s, id, record, me));
  }
}

/** Base64 of bytes, in chunks so a long recording does not overflow the argument list. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
