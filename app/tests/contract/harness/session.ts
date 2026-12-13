/**
 * Live-turn helpers (F07): open the talker chat on the api brain, wait for what Core does, and
 * allow an approval the way the admin app does without a phone (the recovery PIN).
 */
import type { CoreEvent, CoreLink } from "../../../src/protocol/link/CoreLink";

export type SessionEv = Record<string, unknown> & { kind?: string; role?: string; text?: unknown };

/** The model name the api brain sends; the mock brain answers any. */
export const MOCK_MODEL = "mock-model";
/** The PIN the harness sets on a fresh Core (the same one the repo's smokes use). */
export const RECOVERY_PIN = "482913";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The admin events a link has seen since apiChat (or the first wait) and no wait has taken yet,
 * so none is missed and none is handed out twice.
 */
const seen = new WeakMap<CoreLink, CoreEvent[]>();
function record(link: CoreLink): CoreEvent[] {
  let list = seen.get(link);
  if (!list) {
    const events: CoreEvent[] = [];
    list = events;
    seen.set(link, events);
    link.onEvent((e) => { events.push(e); });
  }
  return list;
}

/**
 * The Cindro (exec) chat with its talker tools, on the api brain, so turns go to the mock
 * brain. (A plain `session.create {brain:"api"}` only gets the router tool.)
 */
export async function apiChat(link: CoreLink): Promise<string> {
  record(link);
  const standing = (await link.callRaw("bots.standing", { id: "exec" })) as { session_id?: string };
  const sid = standing.session_id;
  if (!sid) throw new Error(`bots.standing gave no session_id: ${JSON.stringify(standing)}`);
  await link.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
  return sid;
}

/** The session's stored events, oldest first, each with its row's `seq` (F06 compares them with live ones). */
export async function history(link: CoreLink, sid: string): Promise<SessionEv[]> {
  const r = (await link.callRaw("session.history", { session_id: sid })) as { events?: { ev?: SessionEv; seq?: number }[] };
  return (r.events ?? []).map((e) => (typeof e.seq === "number" ? { ...(e.ev ?? {}), seq: e.seq } : (e.ev ?? {})));
}

/** Calls `fn` until `pred` holds on its result; the last result is in the timeout message. */
export async function untilCalled<T>(fn: () => Promise<T>, pred: (r: T) => boolean, ms: number): Promise<T> {
  const end = Date.now() + ms;
  let last: T | undefined;
  for (;;) {
    last = await fn();
    if (pred(last)) return last;
    if (Date.now() > end) throw new Error(`not within ${String(ms)} ms; last: ${JSON.stringify(last).slice(0, 1500)}`);
    await sleep(200);
  }
}

/** Waits until the session's history satisfies `pred`, and returns it. */
export const untilEvents = (link: CoreLink, sid: string, pred: (evs: SessionEv[]) => boolean, ms: number) =>
  untilCalled(() => history(link, sid), pred, ms);

/**
 * The oldest admin event `name` whose data satisfies `pred`, seen before or after this call and
 * not yet taken by an earlier wait. It is taken: the next wait for `name` gets a newer event.
 */
export async function untilEvent(
  link: CoreLink,
  name: string,
  pred: (data: Record<string, unknown>) => boolean,
  ms: number,
): Promise<Record<string, unknown>> {
  const events = record(link);
  const end = Date.now() + ms;
  for (;;) {
    const at = events.findIndex((e) => e.event === name && pred((e.data ?? {}) as Record<string, unknown>));
    if (at >= 0) {
      const [hit] = events.splice(at, 1);
      return (hit?.data ?? {}) as Record<string, unknown>;
    }
    if (Date.now() > end) {
      throw new Error(`no ${name} within ${String(ms)} ms; saw: ${events.map((e) => e.event).join(", ") || "nothing"}`);
    }
    await sleep(100);
  }
}

/** Allows an approval from the admin app with the recovery PIN, setting the PIN on first use. */
export async function allowWithPin(link: CoreLink, approvalId: string): Promise<unknown> {
  const st = (await link.callRaw("recovery_pin.status", {})) as { set?: boolean };
  if (!st.set) await link.callRaw("recovery_pin.set", { pin: RECOVERY_PIN });
  return link.callRaw("approval.respond", { approval_id: approvalId, decision: "allow", recovery_pin: RECOVERY_PIN });
}
