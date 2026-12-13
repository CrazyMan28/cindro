/**
 * One phone client for the UI (L06 calls, P09 phone settings; ARCHITECTURE 4.6), whatever holds
 * the agent-phone socket: Core on the desktop (CorePhoneBridge), the cindro-phone plugin on
 * Android (NativePhoneBridge). Both feed the same PhoneStore through decodeIn and reducePhone.
 */
import { emptyPhone, reducePhone, type PhoneLinkState, type PhoneState } from "./callState";
import { decodeIn, PhoneFrameError, type InFrame, type PhoneMessage } from "./frames";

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
}

/** Codes: phone_not_configured, phone_unreachable, http_<status>, unsupported, bad_frame, bad_state. */
export class PhoneError extends Error {
  override name = "PhoneError";
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Keeps a thrown error's `code` (CoreError, a plugin rejection); anything else is unreachable. */
export function toPhoneError(e: unknown): PhoneError {
  if (e instanceof PhoneError) return e;
  if (e instanceof PhoneFrameError) return new PhoneError("bad_frame", e.message);
  const message = e instanceof Error ? e.message : String(e);
  const code = typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : "phone_unreachable";
  return new PhoneError(code, message);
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

export function replyBody(input: ReplyInput): Record<string, string> {
  const body: Record<string, string> = {};
  if (input.text !== undefined) body.response_text = input.text;
  if (input.option !== undefined) body.selected_option = input.option;
  return body;
}

/** The message list from GET /api/messages (an array, or `{messages}`). */
export function messageList(data: unknown): PhoneMessage[] {
  const list: unknown = Array.isArray(data) ? data : typeof data === "object" && data !== null && "messages" in data ? data.messages : [];
  return Array.isArray(list) ? list.filter((m): m is PhoneMessage => typeof m === "object" && m !== null && typeof (m as { id?: unknown }).id === "string") : [];
}

/** State + listeners shared by both bridges. */
export class PhoneStore {
  private s: PhoneState = emptyPhone();
  private readonly stateFns = new Set<(s: PhoneState) => void>();
  private readonly frameFns = new Set<(f: InFrame) => void>();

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
    for (const fn of [...this.frameFns]) fn(f);
  }

  setConnection(c: PhoneLinkState): void {
    if (this.s.connection !== c) this.set({ ...this.s, connection: c });
  }

  private set(next: PhoneState): void {
    if (next === this.s) return;
    this.s = next;
    for (const fn of [...this.stateFns]) fn(next);
  }
}

/** Base64 of bytes, in chunks so a long recording does not overflow the argument list. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
