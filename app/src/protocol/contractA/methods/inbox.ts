/**
 * The Inbox (S09). Shapes as a live jarvisd answers them (PLAN S09 build notes):
 * core/Proactive.cpp (notify.*), core/ProactiveLedger.cpp (proactive.items.*), the review queue
 * (review.*), ControlServerTeam (inbox.*: what bots sent the user, `sender_name` added for the
 * user's own mailbox) and ControlServerPhoneCalls (phone.calls.list). Every row is loose: Core
 * adds fields over time. Core's idempotency cache (E05.02) answers any method that carries a
 * `request_id` from its cache on a retry, so the writes that are not safe to repeat are marked
 * mutating: `inbox.send` (a user's message has no dedupe key), `review.approve`/`reject` (a second
 * answer is not_found) and `proactive.items.act`. Acks are safe to repeat.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const ok = z.object({ ok: z.boolean().optional() }).loose();
const obj = z.object({}).loose();

// ------------------------------------------------------------------ notify (briefs and alerts)

export const notification = z
  .object({
    id: z.number(),
    agent: z.string().default(""),
    kind: z.string().default(""),
    urgency: z.string().default("normal"),
    title: z.string().default(""),
    body: z.string().default(""),
    /** queued (not yet due), sent, acked. */
    state: z.string().default(""),
    created: z.number().default(0),
    deliver_after: z.number().default(0),
    sent_at: z.number().default(0),
    payload: obj.default({}),
  })
  .loose();
export type Notification = z.infer<typeof notification>;

export const notifyList = defineMethod(
  "notify.list",
  z.object({ limit: z.number().optional() }),
  z.object({ notifications: z.array(notification).default([]) }).loose(),
);
export const notifyAck = defineMethod("notify.ack", z.object({ id: z.number() }), ok);

// ------------------------------------------------------------------ proactive items (what Cindro told you)

export const ITEM_ACTIONS = ["later", "dismiss", "not_important", "done", "mute_sender", "important_sender"] as const;
export type ItemAction = (typeof ITEM_ACTIONS)[number];

export const proactiveItem = z
  .object({
    id: z.number(),
    source: z.string().default(""),
    kind: z.string().default(""),
    ref: z.string().default(""),
    sender: z.string().default(""),
    subject: z.string().default(""),
    summary: z.string().default(""),
    level: z.string().default(""),
    urgency: z.string().default(""),
    reason: z.string().default(""),
    /** new, held, told, acted, dismissed. */
    state: z.string().default(""),
    created: z.number().default(0),
    told_at: z.number().default(0),
    payload: obj.default({}),
  })
  .loose();
export type ProactiveItem = z.infer<typeof proactiveItem>;

export const proactiveItemsList = defineMethod(
  "proactive.items.list",
  z.object({ state: z.string().optional(), limit: z.number().optional() }),
  z.object({ items: z.array(proactiveItem).default([]) }).loose(),
);
export const proactiveItemsAct = defineMethod(
  "proactive.items.act",
  z.object({ id: z.number(), action: z.enum(ITEM_ACTIONS) }),
  ok,
  { mutating: true },
);

// ------------------------------------------------------------------ reviews (what a bot wants to keep)

export const proposal = z
  .object({
    id: z.number(),
    /** memory, skill, calendar. */
    kind: z.string().default(""),
    by: z.string().default(""),
    session_id: z.string().default(""),
    payload: obj.default({}),
    state: z.string().default(""),
    created: z.number().default(0),
  })
  .loose();
export type Proposal = z.infer<typeof proposal>;

export const reviewList = defineMethod(
  "review.list",
  z.object({ state: z.string().optional() }),
  z.object({ proposals: z.array(proposal).default([]) }).loose(),
);
/**
 * Approving a calendar proposal starts a real write through the connector, which may itself need
 * your OK: Core answers `{state: "needs_approval", approval_id}` (ControlServerConnectors).
 */
export const reviewApprove = defineMethod(
  "review.approve",
  z.object({ id: z.number() }),
  z.object({ ok: z.boolean().optional(), state: z.string().optional(), approval_id: z.string().optional() }).loose(),
  { mutating: true },
);
export const reviewReject = defineMethod("review.reject", z.object({ id: z.number() }), ok, { mutating: true });

// ------------------------------------------------------------------ inbox (bots' messages to the user)

export const inboxMessage = z
  .object({
    id: z.number(),
    from: z.string().default(""),
    to_agent: z.string().default(""),
    kind: z.string().default("msg"),
    body: z.string().default(""),
    /** queued, delivered, acked, held. */
    state: z.string().default(""),
    thread: z.string().default(""),
    created: z.number().default(0),
    wake: z.string().default(""),
    sender_name: z.string().default(""),
    conversation_bot_id: z.string().default(""),
  })
  .loose();
export type InboxMessage = z.infer<typeof inboxMessage>;

export const inboxList = defineMethod(
  "inbox.list",
  z.object({ agent: z.string().optional(), state: z.string().optional(), limit: z.number().optional() }),
  z.object({ messages: z.array(inboxMessage).default([]) }).loose(),
);
export const inboxThread = defineMethod(
  "inbox.thread",
  z.object({ thread: z.string() }),
  z.object({ messages: z.array(inboxMessage).default([]) }).loose(),
);
export const inboxSend = defineMethod(
  "inbox.send",
  z.object({ to: z.string(), body: z.string(), thread: z.string().optional(), kind: z.string().optional() }),
  z.object({ id: z.number().default(0), thread: z.string().default(""), wake: z.string().default("") }).loose(),
  { mutating: true },
);
export const inboxAck = defineMethod("inbox.ack", z.object({ id: z.number() }), ok);

/** A bot's threads (`inbox.threads {agent}`, default exec): with whom it talked, not what was said. */
export const threadSummary = z
  .object({
    thread: z.string(),
    last_id: z.number().default(0),
    messages: z.number().default(0),
    queued: z.number().default(0),
  })
  .loose();
export type ThreadSummary = z.infer<typeof threadSummary>;

export const inboxThreads = defineMethod(
  "inbox.threads",
  z.object({ agent: z.string().optional() }),
  z.object({ threads: z.array(threadSummary).default([]) }).loose(),
);

// ------------------------------------------------------------------ phone calls (recents)

/**
 * One call as `PhoneCall::toJson` gives it: the transcript is a list of "Caller: …" and "Bot: …"
 * lines, `peer` is an extension and `peer_label` says who that is ("Phone line", "You").
 */
export const recentCall = z
  .object({
    call_id: z.string().optional(),
    id: z.union([z.string(), z.number()]).transform(String).optional(),
    bot_id: z.string().default(""),
    bot_name: z.string().default(""),
    direction: z.string().default(""),
    peer: z.string().default(""),
    peer_label: z.string().default(""),
    state: z.string().default(""),
    reason: z.string().default(""),
    outcome: z.string().default(""),
    started_at: z.number().default(0),
    ended_at: z.number().optional(),
    duration_s: z.number().default(0),
    transcript: z.array(z.string()).default([]),
  })
  .loose()
  .transform(({ id, ...c }) => ({ ...c, call_id: c.call_id ?? id ?? "" }));
export type RecentCall = z.infer<typeof recentCall>;

export const phoneCallsList = defineMethod(
  "phone.calls.list",
  z.object({}).loose(),
  z
    .object({
      live: z.array(obj).default([]),
      recent: z.array(recentCall).default([]),
      bots: z.array(obj).default([]),
      reachable: z.boolean().default(false),
    })
    .loose(),
);

declare module "../registry" {
  interface Methods {
    "notify.list": typeof notifyList;
    "notify.ack": typeof notifyAck;
    "proactive.items.list": typeof proactiveItemsList;
    "proactive.items.act": typeof proactiveItemsAct;
    "review.list": typeof reviewList;
    "review.approve": typeof reviewApprove;
    "review.reject": typeof reviewReject;
    "inbox.list": typeof inboxList;
    "inbox.thread": typeof inboxThread;
    "inbox.send": typeof inboxSend;
    "inbox.ack": typeof inboxAck;
    "phone.calls.list": typeof phoneCallsList;
    "inbox.threads": typeof inboxThreads;
  }
}
