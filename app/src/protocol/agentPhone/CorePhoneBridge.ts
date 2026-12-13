/**
 * The desktop phone client (ARCHITECTURE 4.6). Core holds the agent-phone token and socket: this
 * bridge hears calls through `phone.event` and acts through `phone.http` (REST) and `phone.mcp`
 * (the server's tools, for text into a call and screening). The server has no REST audio stream,
 * so push to talk records PCM16 here and sends it for speech to text on release.
 */
import "../contractA/methods/phone";
import type { CoreLink } from "../link/CoreLink";
import {
  callPath,
  httpData,
  messageList,
  messagePath,
  messagesPath,
  PhoneError,
  PhoneStore,
  replyBody,
  toBase64,
  toPhoneError,
  type AgentPhoneClient,
  type HttpReply,
  type PhoneCapabilities,
  type ReplyInput,
} from "./AgentPhoneClient";
import type { PhoneState } from "./callState";
import type { InFrame, PhoneMessage } from "./frames";

export type PhoneLink = Pick<CoreLink, "state" | "call" | "onEvent" | "onState">;

export interface CorePhoneOpts {
  /** This user's extension on the phone server (Core's socket is authed as 100). */
  extension?: string;
  /** The rate of the PCM16 given to pttChunk. */
  sampleRate?: number;
}

type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";

export class CorePhoneBridge implements AgentPhoneClient {
  readonly kind = "core" as const;
  readonly capabilities: PhoneCapabilities = { ptt: "upload", screening: true, nativeAudio: false };
  private readonly me: string;
  private readonly sampleRate: number;
  private readonly store: PhoneStore;
  private readonly recording = new Map<string, Uint8Array[]>();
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
        if (e.event === "phone.event") this.store.ingestRaw(e.data);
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
    if (this.link.state === "connected") this.link.call("phone.event.subscribe", { on: false }).catch(() => undefined);
  }

  private async subscribeCore(): Promise<void> {
    this.store.setConnection("connecting");
    try {
      const r = await this.link.call("phone.event.subscribe", { on: true });
      this.store.setConnection(r.bridge_connected ? "online" : "offline");
    } catch {
      this.store.setConnection("offline");
    }
  }

  private async http(method: HttpMethod, path: string, body?: Record<string, unknown>): Promise<unknown> {
    let r: HttpReply;
    try {
      r = await this.link.call("phone.http", body === undefined ? { method, path } : { method, path, body });
    } catch (e) {
      throw toPhoneError(e);
    }
    return httpData(r);
  }

  private async tool(name: string, args: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.link.call("phone.mcp", { name, arguments: args });
    } catch (e) {
      throw toPhoneError(e);
    }
  }

  async dial(toExtension: string, reason?: string): Promise<void> {
    const body: Record<string, unknown> = { fromExtension: this.me, toExtension };
    if (reason !== undefined) body.reason = reason;
    const call = await this.http("POST", "/api/dial", body);
    this.store.ingestRaw({ type: "dial_result", call });
  }

  async accept(callId: string): Promise<void> {
    await this.http("POST", callPath(callId, "accept"), { extension: this.me });
  }

  async reject(callId: string, reason?: string): Promise<void> {
    await this.http("POST", callPath(callId, "reject"), reason === undefined ? { extension: this.me } : { extension: this.me, reason });
  }

  async end(callId: string): Promise<void> {
    await this.http("POST", callPath(callId, "end"), { extension: this.me });
  }

  async say(callId: string, text: string): Promise<void> {
    if (text.trim() === "") throw new PhoneError("bad_frame", "nothing to say");
    await this.tool("send_call_message", { call_id: callId, message: text, from_extension: this.me });
  }

  pttStart(callId: string): Promise<void> {
    this.recording.set(callId, []);
    return Promise.resolve();
  }

  pttChunk(callId: string, pcm16: Uint8Array): Promise<void> {
    const chunks = this.recording.get(callId);
    if (!chunks) return Promise.reject(new PhoneError("bad_state", "push to talk has not started"));
    chunks.push(pcm16.slice());
    return Promise.resolve();
  }

  async pttEnd(callId: string): Promise<string> {
    const chunks = this.recording.get(callId);
    if (!chunks) throw new PhoneError("bad_state", "push to talk has not started");
    this.recording.delete(callId);
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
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
    if (text) await this.say(callId, text);
    return text;
  }

  async screeningTakeOver(callId: string): Promise<void> {
    await this.tool("twilio_screening_take_over", { call_id: callId });
  }

  async screeningEnd(callId: string): Promise<void> {
    await this.tool("twilio_screening_end", { call_id: callId });
  }

  async messages(): Promise<PhoneMessage[]> {
    const list = messageList(await this.http("GET", messagesPath(this.me)));
    for (const message of list) this.store.ingestRaw({ type: "message_updated", message });
    return list;
  }

  async reply(messageId: string, input: ReplyInput): Promise<void> {
    await this.http("POST", messagePath(messageId, "reply"), replyBody(input));
  }

  async markRead(messageId: string): Promise<void> {
    await this.http("POST", messagePath(messageId, "read"), {});
  }
}

/** The words from /api/audio/stt (`{transcript, stt:{text}}`), trimmed. */
function heard(data: unknown): string {
  if (typeof data !== "object" || data === null) return "";
  const stt = "stt" in data ? data.stt : undefined;
  const text = typeof stt === "object" && stt !== null && "text" in stt && typeof stt.text === "string" ? stt.text : "";
  return text.trim();
}
