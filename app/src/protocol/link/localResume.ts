/**
 * The outbox and resume steps run in TS (ARCHITECTURE 4.4): WsLink and FakeLink use it through
 * BaseLink, and tests/contract/fakeTauri.ts uses it to stand in for the Rust link. On every
 * connect: subscribe to the union (with since_seq), catch up by events.since, then flush the
 * outbox. Duplicate session.events are dropped before anyone sees them, and session.replayed
 * carries how many new events came back.
 */
import { CoreError, type LinkRole } from "../contractA/errors";
import { messageId, Outbox, type OutboxItem, type OutboxMessage, type OutboxStore, type SendReply } from "../outbox";
import { newRequestId } from "../requestId";
import { eventsSince, ReplayCounter, subscribeParams, SubscriptionUnion, type SeqMap } from "../resume";
import type { CallOpts, CoreEvent, Params } from "./CoreLink";

export interface SendOutcome {
  status: "sent" | "queued";
  request_id: string;
}

export interface ResumeHost {
  /** One call to Core; rejects with a CoreError-like `{code}` when it fails or the link is down. */
  call(method: string, params: Params, opts?: CallOpts): Promise<unknown>;
  /** Hands an event on to listeners. */
  emit(e: CoreEvent): void;
  connected(): boolean;
  role(): LinkRole;
}

const codeOf = (e: unknown): { code: string; message: string } => {
  if (e && typeof e === "object") {
    const { code, message } = e as { code?: unknown; message?: unknown };
    if (typeof code === "string") return { code, message: typeof message === "string" ? message : "" };
  }
  return { code: "unknown", message: e instanceof Error ? e.message : "" };
};

/** Waits before sending again after a retryable stop while connected (in_progress, timeout…). */
export const REFLUSH_DELAYS_MS: readonly number[] = [1000, 2000, 5000, 10_000, 30_000];

export const offlineSecure = (role: LinkRole) =>
  new CoreError("offline_secure", "a secure call is never queued: connect to Cindro Core first", { role });

export class LocalResume {
  readonly box: Outbox;
  private readonly subs = new SubscriptionUnion();
  private readonly counter = new ReplayCounter();
  private resuming: Promise<void> | undefined;
  private resumed = false;
  /** Bumped on every connect and drop: a resume from an older connection stops. */
  private epoch = 0;
  private unionVersion = 0;
  private subscribedVersion = -1;
  private subTimer: ReturnType<typeof setTimeout> | undefined;
  private reflushTimer: ReturnType<typeof setTimeout> | undefined;
  private reflushAttempt = 0;

  constructor(
    store: OutboxStore,
    private readonly host: ResumeHost,
  ) {
    this.box = new Outbox(store);
  }

  /**
   * One holder's share of the union. `seen` is what the holder already holds (a loaded page):
   * Core is asked again to replay after it, even when the union did not change.
   */
  watch(holder: string, ids: readonly string[], seen?: SeqMap) {
    if (seen) this.box.cursor.replayFrom(seen);
    if (this.subs.set(holder, ids) || seen) this.unionChanged();
  }

  drop(holder: string) {
    if (this.subs.drop(holder)) this.unionChanged();
  }

  /** An event from Core: undefined when it is a duplicate to drop. */
  incoming(e: CoreEvent): CoreEvent | undefined {
    let verdict: ReturnType<typeof this.box.cursor.note> | undefined;
    if (e.event === "session.event") {
      const d = e.data as { session_id?: unknown; seq?: unknown } | null;
      if (d && typeof d === "object" && typeof d.session_id === "string") {
        verdict = this.box.cursor.note(d.session_id, typeof d.seq === "number" ? d.seq : undefined);
        if (verdict === "duplicate") return undefined;
      }
    }
    return this.counter.note(e, verdict);
  }

  /** The link just reached `connected`. */
  connected() {
    const epoch = ++this.epoch;
    this.resumed = false;
    this.reflushAttempt = 0;
    const run = this.resume(epoch).finally(() => {
      if (this.resuming === run) this.resuming = undefined;
    });
    this.resuming = run;
  }

  /** The link left `connected`. */
  disconnected() {
    this.epoch++;
    this.resumed = false;
    clearTimeout(this.reflushTimer);
    this.reflushTimer = undefined;
    this.box.flushSaves();
  }

  private async resume(epoch: number) {
    const live = () => epoch === this.epoch && this.host.connected();
    if (this.host.role() === "admin") {
      await this.subscribe(true);
      if (!live()) return;
      const caught = await eventsSince((p) => this.host.call("events.since", p), this.box.cursor.gseq);
      if (!live()) return;
      for (const e of caught.emitted) this.host.emit(e);
      if (caught.gseq !== undefined) this.box.cursor.setGseq(caught.gseq);
    }
    if (!live()) return;
    this.resumed = true;
    if (this.subscribedVersion !== this.unionVersion && this.host.role() === "admin") this.scheduleSubscribe();
    await this.flush();
  }

  private unionChanged() {
    this.unionVersion++;
    this.scheduleSubscribe();
  }

  /** Changes in one tick coalesce into one session.subscribe; a resume in progress sends its own. */
  private scheduleSubscribe() {
    if (this.subTimer !== undefined) return;
    this.subTimer = setTimeout(() => {
      this.subTimer = undefined;
      const stale = this.subscribedVersion !== this.unionVersion;
      if (stale && this.resumed && this.host.connected() && this.host.role() === "admin") void this.subscribe(false);
    }, 0);
  }

  /** `resume`: the subscribe of a connect's resume, the only one counted for "Caught up". */
  private async subscribe(resume: boolean) {
    const union = this.subs.union();
    const params = subscribeParams(union, this.box.cursor);
    this.subscribedVersion = this.unionVersion;
    if (resume) this.counter.begin(params.since_seq);
    // An older Core without session.subscribe still gets the rest of the resume.
    await this.host.call("session.subscribe", params as unknown as Params).catch(() => undefined);
  }

  /** Flushes; a retryable stop while connected is tried again later, with backoff. */
  private async flush() {
    const r = await this.box.flush((item) => this.sendItem(item));
    if (r.stopped === undefined) this.reflushAttempt = 0;
    else this.scheduleReflush();
    return r;
  }

  private scheduleReflush() {
    if (this.reflushTimer !== undefined || !this.resumed || !this.host.connected()) return;
    const delay = REFLUSH_DELAYS_MS[Math.min(this.reflushAttempt, REFLUSH_DELAYS_MS.length - 1)] ?? 0;
    this.reflushAttempt++;
    const epoch = this.epoch;
    this.reflushTimer = setTimeout(() => {
      this.reflushTimer = undefined;
      if (epoch === this.epoch && this.resumed && this.host.connected()) void this.flush();
    }, delay);
  }

  private sendItem(item: OutboxItem): Promise<SendReply> {
    const params: Params = {
      session_id: item.session_id,
      text: item.text,
      time_zone: item.time_zone,
      client_message_id: item.client_message_id,
    };
    if (item.images !== undefined) params.images = item.images;
    return this.host.call("session.send", params, { requestId: item.request_id }).then(
      (result): SendReply => ({ ok: true, result }),
      (e: unknown): SendReply => ({ ok: false, ...codeOf(e) }),
    );
  }

  /**
   * session.send through the outbox: sent at once when connected, otherwise kept for the next
   * connect. Rejects with Core's error when Core refuses it for good (the item waits as failed).
   * A secure send is never kept: offline it is refused with offline_secure.
   */
  async send(msg: OutboxMessage, secure: boolean): Promise<SendOutcome> {
    if (secure) {
      if (!this.host.connected()) throw offlineSecure(this.host.role());
      const request_id = messageId(msg.client_message_id, () => newRequestId());
      const params: Params = {
        session_id: msg.session_id,
        text: msg.text,
        time_zone: this.box.timeZone(),
        client_message_id: request_id,
      };
      if (msg.images !== undefined) params.images = msg.images;
      await this.host.call("session.send", params, { requestId: request_id, secure: true });
      return { status: "sent", request_id };
    }
    const item = this.box.enqueue(msg);
    if (this.host.connected()) {
      if (this.resuming) await this.resuming;
      if (this.resumed && this.host.connected()) await this.flush();
    }
    return this.outcome(item.request_id);
  }

  private outcome(requestId: string): SendOutcome {
    const now = this.box.items().find((i) => i.request_id === requestId);
    if (!now) return { status: "sent", request_id: requestId };
    if (now.failed) throw new CoreError(now.failed.code, now.failed.message, { role: this.host.role() });
    return { status: "queued", request_id: requestId };
  }

  async retry(requestId: string) {
    if (!this.box.retry(requestId)) return;
    if (this.host.connected() && this.resumed) await this.flush();
  }

  discard(requestId: string) {
    this.box.discard(requestId);
  }

  /** The link was closed: no more timers, and a pending cursor save is written now. */
  stop() {
    clearTimeout(this.subTimer);
    this.subTimer = undefined;
    this.disconnected();
  }
}
