/**
 * The Android phone client (ARCHITECTURE 4.6). The cindro-phone Kotlin plugin (A06) holds the
 * agent-phone socket, the device token (it authenticates by itself: no token ever reaches JS),
 * the mic and call audio. Every call action here is one validated frame handed to the plugin.
 * Message replies use REST: the REST reply wakes an offline agent, the frame does not.
 */
import {
  httpData,
  messageList,
  messagePath,
  messagesFrom,
  messagesPath,
  PhoneError,
  PhoneStore,
  replyBody,
  resyncCalls,
  toPhoneError,
  type AgentPhoneClient,
  type HttpReply,
  type PhoneCapabilities,
  type PhoneHttpMethod,
  type ReplyInput,
} from "./AgentPhoneClient";
import { addMyLine, putMessages, type PhoneLinkState, type PhoneState } from "./callState";
import { decodeIn, encodeOut, type InFrame, type OutFrame, type PhoneMessage } from "./frames";

/** The plugin's socket state (the old Android client's ConnectionStatus). */
export type PhoneConnection = "connecting" | "authenticating" | "online" | "reconnecting" | "offline" | "error";

export interface PhonePlugin {
  start(cfg: { serverUrl: string; extension: string }): Promise<void>;
  stop(): Promise<void>;
  /** One outbound frame as JSON (already validated by encodeOut). */
  send(json: string): Promise<void>;
  /** The phone server's REST, with the plugin's own token. */
  http(req: { method: string; path: string; body?: unknown }): Promise<HttpReply>;
  onFrame(fn: (json: string) => void): () => void;
  onConnection(fn: (c: PhoneConnection) => void): () => void;
  /** Push to talk on the device mic; the plugin streams audio_* frames itself. */
  pttStart(req: { callId: string }): Promise<void>;
  /** Resolves with the words heard, when the plugin knows them ("" otherwise). */
  pttEnd(req: { callId: string }): Promise<string>;
}

const CONNECTION: Record<PhoneConnection, PhoneLinkState> = {
  connecting: "connecting",
  authenticating: "connecting",
  reconnecting: "connecting",
  online: "online",
  offline: "offline",
  error: "offline",
};

export class NativePhoneBridge implements AgentPhoneClient {
  readonly kind = "native" as const;
  readonly capabilities: PhoneCapabilities = { ptt: "native", screening: true, nativeAudio: true };
  private readonly store: PhoneStore;
  private readonly me: string;
  private offs: (() => void)[] = [];

  constructor(
    private readonly plugin: PhonePlugin,
    private readonly opts: { serverUrl: string; extension: string },
  ) {
    this.me = opts.extension;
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
    if (this.offs.length === 0) {
      this.offs = [
        this.plugin.onFrame((json) => { this.onFrame(json); }),
        this.plugin.onConnection((c) => { this.onConnection(CONNECTION[c]); }),
      ];
    }
    this.store.setConnection("connecting");
    try {
      await this.plugin.start({ serverUrl: this.opts.serverUrl, extension: this.opts.extension });
    } catch (e) {
      this.store.setConnection("offline");
      throw toPhoneError(e);
    }
  }

  /** Stops the plugin while its listeners are still attached, then lets go and goes idle. */
  stop(): void {
    this.plugin.stop().catch(() => undefined);
    for (const off of this.offs) off();
    this.offs = [];
    this.store.setConnection("idle");
  }

  private onConnection(c: PhoneLinkState): void {
    const was = this.store.state.connection;
    this.store.setConnection(c);
    if (c === "online" && was !== "online") void resyncCalls(this.store, this.me, (path) => this.http("GET", path));
  }

  private onFrame(json: string): void {
    const got = decodeIn(json);
    if (!got.ok) return;
    this.store.ingest(got.frame);
    // The ack marks it delivered and tells the sender (the old Android client did the same).
    const f = got.frame;
    if (f.type === "message_new" && f.message.to_extension === this.me) {
      this.send({ type: "device_message_ack", messageId: f.message.id }).catch(() => undefined);
    }
  }

  private async send(frame: OutFrame): Promise<void> {
    try {
      await this.plugin.send(encodeOut(frame));
    } catch (e) {
      throw toPhoneError(e);
    }
  }

  async http(method: PhoneHttpMethod, path: string, body?: Record<string, unknown>): Promise<unknown> {
    let r: HttpReply;
    try {
      r = await this.plugin.http(body === undefined ? { method, path } : { method, path, body });
    } catch (e) {
      throw toPhoneError(e);
    }
    return httpData(r);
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
    await this.send({ type: "call_message", callId, fromExtension: this.me, content: words });
    this.store.update((s) => addMyLine(s, callId, this.me, words));
  }

  async pttStart(callId: string): Promise<void> {
    try {
      await this.plugin.pttStart({ callId });
    } catch (e) {
      throw toPhoneError(e);
    }
  }

  pttChunk(callId: string, pcm16: Uint8Array): Promise<void> {
    return Promise.reject(new PhoneError("unsupported", `the device records push to talk itself (call ${callId}; ${String(pcm16.length)} bytes not sent)`));
  }

  /** The plugin streamed the audio; the words it heard become my line. */
  async pttEnd(callId: string): Promise<string> {
    let text: string;
    try {
      text = (await this.plugin.pttEnd({ callId })).trim();
    } catch (e) {
      throw toPhoneError(e);
    }
    this.store.update((s) => addMyLine(s, callId, this.me, text));
    return text;
  }

  screeningTakeOver(callId: string): Promise<void> {
    return this.send({ type: "screening_take_over", callId, extension: this.me });
  }

  screeningEnd(callId: string): Promise<void> {
    return this.send({ type: "screening_end", callId, extension: this.me });
  }

  async messages(): Promise<PhoneMessage[]> {
    const list = messageList(await this.http("GET", messagesPath(this.me)));
    this.store.update((s) => putMessages(s, list));
    return list;
  }

  async reply(messageId: string, input: ReplyInput): Promise<void> {
    const rows = messagesFrom(await this.http("POST", messagePath(messageId, "reply"), replyBody(input)));
    this.store.update((s) => putMessages(s, rows));
  }

  markRead(messageId: string): Promise<void> {
    return this.send({ type: "device_message_read", messageId });
  }
}
