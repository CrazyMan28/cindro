/**
 * The composer's data (S05): drafts kept per chat, sends through F06's outbox with bubbles that
 * follow the outbox until Core echoes the message, the `/` menu's sources and what a sent
 * `/word` runs, plan mode, a co-worker session, and whether the running brain sees images.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pages } from "../copy/strings";
import { platformOf } from "../native/connect";
import type { CoreLink } from "../protocol/link/CoreLink";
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
/** Chats whose composer should take focus once it is on screen (S10: a pick in Ask). */
const focusWanted = new Set<string>();

/**
 * Puts text in a chat's composer from elsewhere (S08: the panel's "Tell Forge something"; S10:
 * an Ask pick). With `focus`, that composer takes focus once it is on screen (useDraftFocus).
 */
export function setDraft(sid: string, text: string, { focus = false }: { focus?: boolean } = {}): void {
  if (text) drafts.set(sid, text);
  else drafts.delete(sid);
  if (focus) focusWanted.add(sid);
  for (const l of draftListeners) l();
}

/** Focuses that chat's composer once it is on screen (S10: after Ask sends to it). */
export function focusComposer(sid: string): void {
  focusWanted.add(sid);
  for (const l of draftListeners) l();
}

/** The chat's draft now (for adding to it rather than replacing it). */
export const draftOf = (sid: string): string => drafts.get(sid) ?? "";

/**
 * Adds `text` to what is half written in a chat's composer, never losing it: a `/word ` goes in
 * front (it is what runs), anything else goes on a new line after it.
 */
export const mergeDraft = (existing: string, text: string): string => {
  const had = existing.trim();
  if (!had) return text;
  return text.startsWith("/") ? `${text.trimEnd()} ${had}` : `${had}\n${text}`;
};

/** Focuses the composer field `ref` when a pick asked for it (setDraft `focus`), now or later. */
export function useDraftFocus(sid: string | undefined, ref: { readonly current: HTMLElement | null }): void {
  useEffect(() => {
    if (!sid) return;
    const take = () => {
      const el = ref.current;
      if (!focusWanted.has(sid) || !el) return;
      focusWanted.delete(sid);
      el.focus();
    };
    take();
    draftListeners.add(take);
    return () => { draftListeners.delete(take); };
  }, [sid, ref]);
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

export interface QueuedSend {
  sid: string;
  text: string;
  /** The session's last seq now: the echo is a user message after it. */
  lastSeq: number;
  /** A turn is running ("Will send after this step"). */
  working: boolean;
  images?: readonly PreparedImage[] | undefined;
}

/**
 * Sends a message through the outbox with a bubble that follows it until Core echoes it: the
 * composer's send, and Ask's "Ask Cindro" (S10), which is not in a chat when it sends. A refusal
 * stays in the outbox and its bubble says why; anything else calls `lost`.
 */
export function queueSend(link: CoreLink, m: QueuedSend, lost: () => void): void {
  const id = crypto.randomUUID();
  setPending([...readPending(), { id, sid: m.sid, text: m.text, after: m.lastSeq, queued: m.working }]);
  haptic("send");
  const msg = { session_id: m.sid, text: m.text, client_message_id: id, ...(m.images && m.images.length > 0 ? { images: m.images.map((i) => ({ mime: i.mime, b64: i.b64 })) } : {}) };
  link.send(msg).catch(() => {
    if (!link.outbox().some((i) => i.request_id === id)) {
      setPending(readPending().filter((p) => p.id !== id));
      lost();
    }
  });
}

/** Sends a message (and images) through the outbox; its bubble shows until Core echoes it. */
export function useSendMessage(sid: string | undefined, lastSeq: number, working: boolean): (text: string, images?: readonly PreparedImage[]) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((text: string, images?: readonly PreparedImage[]) => {
    if (!link || !sid) return;
    queueSend(link, { sid, text, lastSeq, working, images }, () => { show(pages.chat.sendFailed); });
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
