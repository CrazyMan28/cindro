/**
 * The Android phone client (ARCHITECTURE 4.6). The cindro-phone Kotlin plugin (A06) holds the
 * agent-phone socket, the device token (it authenticates by itself: no token ever reaches JS),
 * the mic and call audio. Every action here is one validated frame handed to the plugin.
 */
import {
  httpData,
  messageList,
  messagePath,
  messagesPath,
  PhoneError,
  PhoneStore,
  replyBody,
  toPhoneError,
  type AgentPhoneClient,
  type HttpReply,
  type PhoneCapabilities,
  type PhoneHttpMethod,
  type ReplyInput,
} from "./AgentPhoneClient";
import type { PhoneLinkState, PhoneState } from "./callState";
import { encodeOut, type InFrame, type OutFrame, type PhoneMessage } from "./frames";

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
        this.plugin.onFrame((json) => { this.store.ingestRaw(json); }),
        this.plugin.onConnection((c) => { this.store.setConnection(CONNECTION[c]); }),
      ];
    }
    this.store.setConnection("connecting");
    await this.plugin.start({ serverUrl: this.opts.serverUrl, extension: this.opts.extension });
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.plugin.stop().catch(() => undefined);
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

  say(callId: string, text: string): Promise<void> {
    return this.send({ type: "call_message", callId, fromExtension: this.me, content: text });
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

  async pttEnd(callId: string): Promise<string> {
    try {
      return await this.plugin.pttEnd({ callId });
    } catch (e) {
      throw toPhoneError(e);
    }
  }

  screeningTakeOver(callId: string): Promise<void> {
    return this.send({ type: "screening_take_over", callId, extension: this.me });
  }

  screeningEnd(callId: string): Promise<void> {
    return this.send({ type: "screening_end", callId, extension: this.me });
  }

  async messages(): Promise<PhoneMessage[]> {
    const list = messageList(await this.http("GET", messagesPath(this.me)));
    for (const message of list) this.store.ingestRaw({ type: "message_updated", message });
    return list;
  }

  async reply(messageId: string, input: ReplyInput): Promise<void> {
    await this.http("POST", messagePath(messageId, "reply"), replyBody(input));
  }

  markRead(messageId: string): Promise<void> {
    return this.send({ type: "device_message_read", messageId });
  }
}
