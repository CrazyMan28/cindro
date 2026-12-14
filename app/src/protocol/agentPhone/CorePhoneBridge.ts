/**
 * The desktop phone client (ARCHITECTURE 4.6). Core holds the agent-phone token and the
 * extension-100 socket: this bridge hears calls through `phone.event` and acts by writing
 * encodeOut frames on that socket with `phone.ws.send`, as the native path does (the REST call
 * verbs only write the database and never reach the other party). The server has no REST audio
 * stream, so push to talk records PCM16 here and sends it for speech to text on release.
 */
import "../contractA/methods/phone";
import type { CoreLink } from "../link/CoreLink";
import {
  httpData,
  messageList,
  messagePath,
  messagesFrom,
  messagesPath,
  PhoneError,
  PhoneStore,
  replyBody,
  toBase64,
  toPhoneError,
  type AgentPhoneClient,
  type HttpReply,
  type PhoneCapabilities,
  type PhoneHttpMethod,
  type ReplyInput,
} from "./AgentPhoneClient";
import { addMyLine, liveCallIds, putMessages, syncCall, type PhoneState } from "./callState";
import { asCallRecord, encodeOut, type CallRecord, type InFrame, type OutFrame, type PhoneMessage } from "./frames";

export type PhoneLink = Pick<CoreLink, "state" | "call" | "onEvent" | "onState">;

export interface CorePhoneOpts {
  /** This user's extension on the phone server (Core's socket is authed as 100, and Core only writes frames for 100). */
  extension?: string;
  /** The rate of the PCM16 given to pttChunk. */
  sampleRate?: number;
}

/**
 * The most PCM16 one push to talk may send. The phone server keeps Fastify's 1 MiB body limit
 * on /api/audio/stt and base64 grows the audio by a third: 760 KiB leaves room for the JSON
 * around it (about 24 s at 16 kHz mono).
 */
export const MAX_PTT_BYTES = 760 * 1024;

/** Core's own phone.event (not a hub frame): its socket to the phone server went up or down. */
function bridgeState(data: unknown): boolean | undefined {
  if (typeof data !== "object" || data === null || !("type" in data) || data.type !== "bridge_state") return undefined;
  return "connected" in data && data.connected === true;
}

export class CorePhoneBridge implements AgentPhoneClient {
  readonly kind = "core" as const;
  readonly capabilities: PhoneCapabilities = { ptt: "upload", screening: true, nativeAudio: false };
  private readonly me: string;
  private readonly sampleRate: number;
  private readonly store: PhoneStore;
  private readonly recording = new Map<string, { chunks: Uint8Array[]; bytes: number }>();
  private offs: (() => void)[] = [];

  constructor(
    private readonly link: PhoneLink,
    opts: CorePhoneOpts = {},
  ) {
    this.me = opts.extension ?? "100";
    this.sampleRate = opts.sampleRate ?? 16_000;
    this.store = new PhoneStore(this.me);
  }

  state(): PhoneState {
    return this.store.state;
  }

  subscribe(fn: (s: PhoneState) => void): () => void {
    return this.store.subscribe(fn);
  }

  events(fn: (f: InFrame) => void): () => void {
    return this.store.events(fn);
  }

  async start(): Promise<void> {
    if (this.offs.length > 0) return;
    this.offs = [
      this.link.onEvent((e) => {
        if (e.event === "phone.event") this.onPhoneEvent(e.data);
      }),
      // Core's subscriptions belong to the socket: subscribe again after every reconnect.
      this.link.onState((s) => {
        if (s === "connected") void this.subscribeCore();
        else this.store.setConnection("offline");
      }),
    ];
    if (this.link.state === "connected") await this.subscribeCore();
    else this.store.setConnection("offline");
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.recording.clear();
    this.store.setConnection("idle");
    if (this.link.state === "connected") this.link.call("phone.event.subscribe", { on: false }).catch(() => undefined);
  }

  private onPhoneEvent(data: unknown): void {
    const up = bridgeState(data);
    if (up !== undefined) {
      this.setOnline(up);
      return;
    }
    // A frame from the phone server proves Core's socket is up, whatever was said before.
    if (typeof data === "object" && data !== null) this.setOnline(true);
    this.store.ingestRaw(data);
  }

  private setOnline(up: boolean): void {
    const was = this.store.state.connection;
    this.store.setConnection(up ? "online" : "offline");
    if (up && was !== "online") void this.resync();
  }

  private async subscribeCore(): Promise<void> {
    this.store.setConnection("connecting");
    try {
      const r = await this.link.call("phone.event.subscribe", { on: true });
      this.setOnline(r.bridge_ready ?? r.bridge_connected);
    } catch {
      this.store.setConnection("offline");
    }
  }

  /** Frames missed while Core or its socket was down: check each live call with the server. */
  private async resync(): Promise<void> {
    for (const id of liveCallIds(this.store.state)) {
      let record: CallRecord | undefined;
      try {
        record = asCallRecord(await this.http("GET", `/api/calls/${encodeURIComponent(id)}`));
        if (!record) continue;
      } catch (e) {
        // Gone at the server: the call is over. Anything else: try again on the next reconnect.
        if (!(e instanceof PhoneError && e.code === "http_404")) continue;
      }
      this.store.update((s) => syncCall(s, id, record, this.me));
    }
  }

  async http(method: PhoneHttpMethod, path: string, body?: Record<string, unknown>): Promise<unknown> {
    let r: HttpReply;
    try {
      r = await this.link.call("phone.http", body === undefined ? { method, path } : { method, path, body });
    } catch (e) {
      throw toPhoneError(e);
    }
    return httpData(r);
  }

  /** Validates the frame here, then has Core write it on its socket (Core checks it again). */
  private async send(frame: OutFrame): Promise<void> {
    let json: string;
    try {
      json = encodeOut(frame);
    } catch (e) {
      throw toPhoneError(e);
    }
    try {
      await this.link.call("phone.ws.send", { frame: JSON.parse(json) as Record<string, unknown> });
    } catch (e) {
      throw toPhoneError(e);
    }
  }

  dial(toExtension: string, reason?: string): Promise<void> {
    return this.send(reason === undefined ? { type: "dial", fromExtension: this.me, toExtension } : { type: "dial", fromExtension: this.me, toExtension, reason });
  }

  accept(callId: string): Promise<void> {
    return this.send({ type: "call_accept", callId, extension: this.me });
  }

  reject(callId: string, reason?: string): Promise<void> {
    return this.send(reason === undefined ? { type: "call_reject", callId, extension: this.me } : { type: "call_reject", callId, extension: this.me, reason });
  }

  end(callId: string): Promise<void> {
    return this.send({ type: "call_end", callId, extension: this.me });
  }

  /** Text into a call. The hub sends it only to the other side, so my line is added here. */
  async say(callId: string, text: string): Promise<void> {
    const words = text.trim();
    if (words === "") throw new PhoneError("bad_frame", "nothing to say");
    await this.send({ type: "call_message", callId, fromExtension: this.me, content: words });
    this.store.update((s) => addMyLine(s, callId, this.me, words));
  }

  pttStart(callId: string): Promise<void> {
    this.recording.set(callId, { chunks: [], bytes: 0 });
    return Promise.resolve();
  }

  /** Over MAX_PTT_BYTES the chunk is refused (ptt_too_long) and what was recorded is kept. */
  pttChunk(callId: string, pcm16: Uint8Array): Promise<void> {
    const rec = this.recording.get(callId);
    if (!rec) return Promise.reject(new PhoneError("bad_state", "push to talk has not started"));
    if (rec.bytes + pcm16.length > MAX_PTT_BYTES) {
      return Promise.reject(new PhoneError("ptt_too_long", `push to talk is limited to ${String(MAX_PTT_BYTES)} bytes of audio; release to send what was recorded`));
    }
    rec.chunks.push(pcm16.slice());
    rec.bytes += pcm16.length;
    return Promise.resolve();
  }

  /** Sends the recording for speech to text and says the words. If saying them fails, the error carries them as `heard`. */
  async pttEnd(callId: string): Promise<string> {
    const rec = this.recording.get(callId);
    if (!rec) throw new PhoneError("bad_state", "push to talk has not started");
    this.recording.delete(callId);
    const bytes = new Uint8Array(rec.bytes);
    let at = 0;
    for (const c of rec.chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    const data = await this.http("POST", "/api/audio/stt", {
      callId,
      fromExtension: this.me,
      audioBase64: toBase64(bytes),
      audioFormat: "pcm_s16le",
      sampleRate: this.sampleRate,
      channels: 1,
    });
    const text = heard(data);
    if (!text) return text;
    try {
      await this.say(callId, text);
    } catch (e) {
      const err = toPhoneError(e);
      err.heard = text;
      throw err;
    }
    return text;
  }

  screeningTakeOver(callId: string): Promise<void> {
    return this.send({ type: "screening_take_over", callId, extension: this.me });
  }

  screeningEnd(callId: string): Promise<void> {
    return this.send({ type: "screening_end", callId, extension: this.me });
  }

  /** Lists my messages into the store (a local change: no events). */
  async messages(): Promise<PhoneMessage[]> {
    const list = messageList(await this.http("GET", messagesPath(this.me)));
    this.store.update((s) => putMessages(s, list));
    return list;
  }

  /**
   * REST, not a frame: the REST reply wakes an offline agent. Core does not forward message_*
   * frames, so the answer is applied here.
   */
  async reply(messageId: string, input: ReplyInput): Promise<void> {
    const rows = messagesFrom(await this.http("POST", messagePath(messageId, "reply"), replyBody(input)));
    this.store.update((s) => putMessages(s, rows));
  }

  async markRead(messageId: string): Promise<void> {
    const rows = messagesFrom(await this.http("POST", messagePath(messageId, "read"), {}));
    this.store.update((s) => putMessages(s, rows));
  }
}

/** The words from /api/audio/stt (`{transcript, stt:{text}}`), trimmed. */
function heard(data: unknown): string {
  if (typeof data !== "object" || data === null) return "";
  const stt = "stt" in data ? data.stt : undefined;
  const text = typeof stt === "object" && stt !== null && "text" in stt && typeof stt.text === "string" ? stt.text : "";
  return text.trim();
}
