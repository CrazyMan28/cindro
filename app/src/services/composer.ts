/**
 * The composer's data (S05): drafts kept per chat, sends through F06's outbox with bubbles that
 * follow the outbox until Core echoes the message, the `/` menu's sources and what a sent
 * `/word` runs, plan mode, a co-worker session, and whether the running brain sees images.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pages } from "../copy/strings";
import { platformOf } from "../native/connect";
import type { OutboxItem } from "../protocol/outbox";
import { qk } from "../query/keys";
import type { SlashAction, SlashSources } from "../screens/chat/slash";
import type { Row } from "../store/ingest";
import { useBotRows } from "./bots";
import { useCoreQuery } from "./coreQuery";
import { haptic } from "./haptics";
import type { PreparedImage } from "./images";
import { useConnection, useServices, useToasts } from "./services";

// ------------------------------------------------------------------ drafts

const drafts = new Map<string, string>();
const draftListeners = new Set<() => void>();

/**
 * Puts text in a chat's composer from elsewhere (S08: the panel's "Tell Forge something"), and
 * focuses that composer if it is on screen.
 */
export function setDraft(sid: string, text: string): void {
  if (text) drafts.set(sid, text);
  else drafts.delete(sid);
  for (const l of draftListeners) l();
}

/** The chat (by its early key, `bot:<id>`) whose composer should take focus once it is on screen. */
let focusFor: string | undefined;

/**
 * Asks something in a bot's chat from elsewhere (S12: Ask Cindro from the sheet). The words go
 * under what is already typed there, on a new line, so a half-written message is never lost; the
 * chat's composer takes focus when it shows. Before the session is known they wait under `early`.
 */
export function askInDraft(sid: string | undefined, early: string, text: string): void {
  const prior = (sid ? drafts.get(sid) : undefined) || drafts.get(early) || "";
  const next = prior.trim() ? `${prior.trimEnd()}\n${text}` : text;
  if (sid) drafts.delete(early);
  drafts.set(sid ?? early, next);
  focusFor = early;
  for (const l of draftListeners) l();
}

/** Whether the chat with this early key should take focus now (see askInDraft). */
export function useFocusRequest(early: string): boolean {
  return useSyncExternalStore(subscribeDrafts, () => focusFor === early);
}

/** The composer took the focus it was asked to. */
export function focusTaken(early: string): void {
  if (focusFor !== early) return;
  focusFor = undefined;
  for (const l of draftListeners) l();
}

/**
 * What was typed before a chat's session was known (kept under `pending`) moves to the session
 * once it is. They win over an older draft there: they are the words on screen (S11: typing early
 * lost the words).
 */
export function adoptDraft(pending: string, sid: string | undefined): void {
  if (!sid) return;
  const early = drafts.get(pending);
  if (!early) return;
  drafts.delete(pending);
  drafts.set(sid, early);
  for (const l of draftListeners) l();
}

/**
 * A chat's draft before and after its session is known: the early words (under `early`) stay on
 * screen until they move to the session, so nothing flickers or is lost (S11).
 */
export function useChatDraft(sid: string | undefined, early: string): [string, (text: string) => void] {
  const pending = useSyncExternalStore(subscribeDrafts, () => (drafts.get(early) ?? ""));
  const own = useSyncExternalStore(subscribeDrafts, () => (sid ? (drafts.get(sid) ?? "") : ""));
  const key = sid && !pending ? sid : early;
  useEffect(() => { adoptDraft(early, sid); }, [early, sid]);
  const set = useCallback((next: string) => { setDraft(key, next); }, [key]);
  return [key === early ? pending : own, set];
}

function subscribeDrafts(on: () => void): () => void {
  draftListeners.add(on);
  return () => { draftListeners.delete(on); };
}

/** This chat's draft, kept in memory while the app runs (leaving and coming back keeps it). */
export function useDraft(sid: string | undefined): [string, (text: string) => void] {
  const key = sid ?? "";
  const text = useSyncExternalStore(
    useCallback((on: () => void) => {
      draftListeners.add(on);
      return () => { draftListeners.delete(on); };
    }, []),
    () => drafts.get(key) ?? "",
  );
  const set = useCallback((next: string) => { setDraft(key, next); }, [key]);
  return [text, set];
}

// ------------------------------------------------------------------ sends and their bubbles

interface Pending {
  /** The outbox request_id (= client_message_id). */
  id: string;
  sid: string;
  text: string;
  /** The session's last seq when it was sent: the echo is a user message after it. */
  after: number;
  /** Sent while a turn ran: "Will send after this step". */
  queued: boolean;
}

let pending: readonly Pending[] = [];
const listeners = new Set<() => void>();
const setPending = (next: readonly Pending[]) => {
  pending = next;
  for (const fn of listeners) fn();
};
const subscribePending = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const readPending = () => pending;

export type BubbleStatus = "sending" | "queued" | "waiting" | "failed";
export interface Bubble {
  key: string;
  text: string;
  status: BubbleStatus;
  why?: string;
  retry: () => void;
  remove: () => void;
}

function useOutboxItems(): readonly OutboxItem[] {
  const { link } = useServices();
  // Each update is tagged with its link, so a new link reads its own outbox until it reports.
  const [seen, setSeen] = useState<{ link: typeof link; items: readonly OutboxItem[] }>(() => ({ link, items: link ? link.outbox() : [] }));
  useEffect(() => (link ? link.onOutbox((items) => { setSeen({ link, items }); }) : undefined), [link]);
  return seen.link === link ? seen.items : (link ? link.outbox() : []);
}

/** The ids of sends Core has echoed: each user message after a send's seq, matched in order by text. */
function echoedIds(list: readonly Pending[], rows: readonly Row[]): Set<string> {
  const used = new Set<number>();
  const out = new Set<string>();
  for (const p of list) {
    const hit = rows.find((r) => r.seq > p.after && !used.has(r.seq) && r.ev.kind === "message" && r.ev.role === "user" && r.ev.text === p.text);
    if (hit) {
      used.add(hit.seq);
      out.add(p.id);
    }
  }
  return out;
}

/** This chat's bubbles for what you sent and Core hasn't echoed yet. */
export function useBubbles(sid: string | undefined, rows: readonly Row[]): Bubble[] {
  const { link } = useServices();
  const { state } = useConnection();
  const all = useSyncExternalStore(subscribePending, readPending);
  const items = useOutboxItems();
  const mine = useMemo(() => all.filter((p) => p.sid === sid), [all, sid]);
  const echoed = useMemo(() => echoedIds(mine, rows), [mine, rows]);
  useEffect(() => {
    if (echoed.size > 0) setPending(readPending().filter((p) => !echoed.has(p.id)));
  }, [echoed]);
  return mine.filter((p) => !echoed.has(p.id)).map((p) => {
    const item = items.find((i) => i.request_id === p.id);
    const status: BubbleStatus = item?.failed ? "failed" : state !== "connected" ? "waiting" : p.queued ? "queued" : "sending";
    return {
      key: p.id,
      text: p.text,
      status,
      ...(item?.failed ? { why: item.failed.message || item.failed.code } : {}),
      retry: () => { void link?.retrySend(p.id); },
      remove: () => {
        link?.discardSend(p.id);
        setPending(readPending().filter((x) => x.id !== p.id));
      },
    };
  });
}

/** Sends a message (and images) through the outbox; its bubble shows until Core echoes it. */
export function useSendMessage(sid: string | undefined, lastSeq: number, working: boolean): (text: string, images?: readonly PreparedImage[]) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((text: string, images?: readonly PreparedImage[]) => {
    if (!link || !sid) return;
    const id = crypto.randomUUID();
    setPending([...readPending(), { id, sid, text, after: lastSeq, queued: working }]);
    haptic("send");
    const msg = { session_id: sid, text, client_message_id: id, ...(images && images.length > 0 ? { images: images.map((i) => ({ mime: i.mime, b64: i.b64 })) } : {}) };
    link.send(msg).catch(() => {
      // A refusal stays in the outbox and its bubble says why; anything else is a toast.
      if (!link.outbox().some((i) => i.request_id === id)) {
        setPending(readPending().filter((p) => p.id !== id));
        show(pages.chat.sendFailed);
      }
    });
  }, [link, sid, lastSeq, working, show]);
}

// ------------------------------------------------------------------ the / menu

const NO_SOURCES: SlashSources = { manifest: [], commands: [], skills: [], agents: [], bots: [], brains: undefined };
const modelId = (m: string | { id: string }) => (typeof m === "string" ? m : m.id);

/** Everything the / menu lists, from cached reads. */
export function useSlashSources(): SlashSources {
  const manifest = useCoreQuery(qk.manifest(), (l) => l.call("ui.manifest.get", {}));
  const commands = useCoreQuery(qk.commands(), (l) => l.call("command.list", {}));
  const skills = useCoreQuery(qk.skills(), (l) => l.call("skills.list", {}));
  const agents = useCoreQuery(qk.agentDefs(), (l) => l.call("agents.list", {}));
  const brains = useCoreQuery(qk.brains(), (l) => l.call("model.list", {}));
  const bots = useBotRows();
  return useMemo(() => {
    if (!manifest.data && !commands.data && !skills.data && !agents.data && !brains.data && !bots) return NO_SOURCES;
    return {
      manifest: manifest.data?.commands ?? [],
      commands: commands.data?.commands ?? [],
      skills: skills.data?.skills ?? [],
      agents: agents.data?.agents ?? [],
      bots: (bots ?? []).map((b) => ({ id: b.id, name: b.name })),
      brains: brains.data ? { brain: brains.data.brain, models: brains.data.models.map(modelId) } : undefined,
    };
  }, [manifest.data, commands.data, skills.data, agents.data, brains.data, bots]);
}

/** Runs a sent `/word`: a command or skill sends what Core returns, an agent is dispatched. */
export function useRunSlash(sid: string | undefined, send: (text: string) => void, stop: () => void): (a: Exclude<SlashAction, { kind: "text" }>) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((a: Exclude<SlashAction, { kind: "text" }>) => {
    if (!link || !sid) return;
    const fail = () => { show(pages.chat.composer.actionFailed); };
    switch (a.kind) {
      case "stop":
        stop();
        return;
      case "goal":
        link.call("session.set_goals", { session_id: sid, goals: a.args }).catch(fail);
        return;
      case "command":
        link.call("command.invoke", { name: a.name, args: a.args }).then((r) => { send(r.prompt); }, fail);
        return;
      case "skill":
        link.call("skills.invoke", { name: a.name, args: a.args }).then((r) => { send(r.message); }, fail);
        return;
      case "agent":
        link.call("agents.dispatch", { agent: a.name, task: a.args, parent_session_id: sid }).catch(fail);
        return;
    }
  }, [link, sid, send, stop, show]);
}

/** Switches this chat's brain at once (a Brains pick in the / menu). */
export function useSwitchBrain(sid: string | undefined): (brain: string, model: string) => void {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  return useCallback((brain: string, model: string) => {
    if (!link || !sid) return;
    link.call("session.switch_brain", { session_id: sid, brain, model }).then(
      () => { void client.invalidateQueries({ queryKey: qk.history(sid) }); },
      () => { show(pages.chat.composer.actionFailed); },
    );
  }, [link, sid, client, show]);
}

// ------------------------------------------------------------------ mode pill

export type ChatMode = "chat" | "plan";

/** Plan mode for this chat: what Core says, and setting it (`plan.enter` / `plan.exit`). */
export function usePlanMode(sid: string | undefined): { mode: ChatMode; everywhere: boolean; set: (m: ChatMode) => void; busy: boolean } {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const q = useCoreQuery(qk.plan(sid ?? ""), (l) => l.call("plan.status", { session_id: sid ?? "" }), { when: !!sid });
  const change = useMutation({
    mutationFn: async (m: ChatMode) => {
      if (!link || !sid) return;
      if (m === "plan") await link.call("plan.enter", { session_id: sid });
      else await link.call("plan.exit", { session_id: sid });
    },
    onSettled: () => client.invalidateQueries({ queryKey: qk.plan(sid ?? "") }),
    onError: () => { show(pages.chat.composer.modeFailed); },
  });
  const restricted = q.data?.restricted === true;
  const everywhere = restricted && (q.data?.source ?? "self") !== "self";
  return { mode: restricted ? "plan" : "chat", everywhere, set: change.mutate, busy: change.isPending };
}

/** Starts a co-worker on its own desktop (`session.create{profile:coworker,target:agent}`). */
export function useStartCoworker(): (onStarted: (sid: string) => void) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((onStarted: (sid: string) => void) => {
    if (!link) return;
    link.call("session.create", { profile: "coworker", target: "agent" }).then(
      (r) => { onStarted(r.session_id); },
      () => { show(pages.chat.composer.coworkerFailed); },
    );
  }, [link, show]);
}

/** Co-worker runs on a desktop (Windows, Linux), not on the phone. */
export const hasDesktop = (): boolean => typeof navigator === "undefined" || platformOf(navigator.userAgent) !== "android";

// ------------------------------------------------------------------ images

/** Whether the running model sees images: false only when Core lists it with vision off. */
export function useSeesImages(model: string | undefined): boolean | undefined {
  const q = useCoreQuery(qk.capabilities(), (l) => l.call("models.capabilities", {}));
  const m = model ? q.data?.models.find((x) => x.id === model) : undefined;
  return m?.vision;
}
