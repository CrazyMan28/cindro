/**
 * The composer's data (S05): drafts kept per chat, sends through F06's outbox with bubbles that
 * follow the outbox until Core echoes the message, the `/` menu's sources and what a sent
 * `/word` runs, plan mode, a co-worker session, and whether the running brain sees images.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { pages } from "../copy/strings";
import { platformOf } from "../native/connect";
import { qk } from "../query/keys";
import type { SlashAction, SlashSources } from "./slash";
import { useBotRows } from "./bots";
import { useCoreQuery } from "./coreQuery";
import { type BubbleImage, type BubbleStatus, ONE_QUEUED, statusOf } from "./bubbles";
import { type Sender, senderFor, type SenderSnapshot } from "./sender";
import { useAppData, useConnection, useServices, useToasts } from "./services";

// ------------------------------------------------------------------ drafts

/** Drafts are kept per chat across restarts (MOTION §4), in localStorage like the outbox file. */
export const DRAFTS_KEY = "cindro.composer.drafts";

function readDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : undefined;
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveDraft(sid: string, text: string) {
  const rest = Object.fromEntries(Object.entries(readDrafts()).filter(([k]) => k !== sid));
  const all = text ? { ...rest, [sid]: text } : rest;
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(all));
  } catch {
    // Full or blocked storage: the draft still lives for this run.
  }
}

const savedDraft = (sid: string): string => {
  const v = readDrafts()[sid];
  return typeof v === "string" ? v : "";
};

/**
 * This chat's draft, saved per session. Before the session is known nothing is saved (so it
 * can't show up in another chat); what you typed then carries over once it is.
 */
export function useDraft(sid: string | undefined): [string, (text: string) => void] {
  const [state, setState] = useState(() => ({ key: sid, text: sid ? savedDraft(sid) : "" }));
  let text = state.text;
  if (state.key !== sid) text = state.key === undefined && state.text ? state.text : sid ? savedDraft(sid) : "";
  const set = useCallback((next: string) => {
    if (sid) saveDraft(sid, next);
    setState({ key: sid, text: next });
  }, [sid]);
  return [text, set];
}

// ------------------------------------------------------------------ sends and their bubbles

export type { BubbleStatus };
export interface Bubble {
  key: string;
  text: string;
  images: readonly BubbleImage[];
  status: BubbleStatus;
  why?: string;
  /** A reply chip sent it (the chip morphs into the bubble). */
  fromChip: boolean;
  retry: () => void;
  remove: () => void;
}

const NO_SNAPSHOT: SenderSnapshot = { entries: [], items: [] };
const noSubscribe = () => () => undefined;
const noSnapshot = () => NO_SNAPSHOT;

function useSender(): Sender | undefined {
  const { link, app } = useServices();
  return link ? senderFor(link, app) : undefined;
}

/** Core's reason for a refusal, in plain words where the app knows it. */
const whyNot = (f: { code: string; message: string }) => (f.message === ONE_QUEUED ? pages.chat.bubble.onlyOne : f.message || f.code);

/** This chat's bubbles: what you sent that Core hasn't echoed yet, in the order you sent it. */
export function useBubbles(sid: string | undefined): Bubble[] {
  const sender = useSender();
  const snap = useSyncExternalStore(sender?.subscribe ?? noSubscribe, sender?.snapshot ?? noSnapshot);
  const { state } = useConnection();
  const working = useAppData((d) => (sid ? d.sessions[sid]?.working === true : false));
  return useMemo(() => {
    if (!sid || !sender) return [];
    const connected = state === "connected";
    return snap.entries
      .filter((e) => e.sid === sid)
      .sort((a, b) => a.order - b.order)
      .map((e): Bubble => {
        const failed = e.phase === "outbox" ? snap.items.find((i) => i.request_id === e.id)?.failed : undefined;
        return {
          key: e.id,
          text: e.text,
          images: e.images,
          status: statusOf(e, { failed: failed !== undefined, connected, working }),
          ...(failed ? { why: whyNot(failed) } : {}),
          fromChip: e.fromChip,
          retry: () => { sender.retry(e.id); },
          remove: () => { sender.remove(e.id); },
        };
      });
  }, [sid, sender, snap, state, working]);
}

/** Sends a message (and images) to this chat; its bubble shows until Core echoes it. */
export function useSendMessage(sid: string | undefined): (text: string, images?: readonly BubbleImage[], opts?: { fromChip?: boolean }) => void {
  const sender = useSender();
  return useCallback((text: string, images?: readonly BubbleImage[], opts?: { fromChip?: boolean }) => {
    if (!sender || !sid) return;
    sender.send(sid, text, images ?? [], opts?.fromChip === true);
  }, [sender, sid]);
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

/**
 * Runs a sent `/word`: a command or skill sends what Core returns, an agent is dispatched.
 * Resolves true once it worked, so the composer clears only then (a failure keeps the text).
 */
export function useRunSlash(sid: string | undefined, send: (text: string) => void, stop: () => void): (a: Exclude<SlashAction, { kind: "text" }>) => Promise<boolean> {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback(async (a: Exclude<SlashAction, { kind: "text" }>) => {
    if (!link || !sid) return false;
    try {
      switch (a.kind) {
        case "stop":
          stop();
          return true;
        case "goal":
          await link.call("session.set_goals", { session_id: sid, goals: a.args });
          return true;
        case "command": {
          const r = await link.call("command.invoke", { name: a.name, args: a.args });
          send(r.prompt);
          return true;
        }
        case "skill": {
          const r = await link.call("skills.invoke", { name: a.name, args: a.args });
          send(r.message);
          return true;
        }
        case "agent":
          await link.call("agents.dispatch", { agent: a.name, task: a.args, parent_session_id: sid });
          return true;
      }
    } catch {
      show(pages.chat.composer.actionFailed);
      return false;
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

/** Starts a co-worker on its own desktop (`session.create{profile:coworker,target:agent}`), once at a time. */
export function useStartCoworker(): { start: (onStarted: (sid: string) => void) => void; starting: boolean } {
  const { link } = useServices();
  const { show } = useToasts();
  const [starting, setStarting] = useState(false);
  const start = useCallback((onStarted: (sid: string) => void) => {
    if (!link || starting) return;
    setStarting(true);
    link.call("session.create", { profile: "coworker", target: "agent" }).then(
      (r) => {
        setStarting(false);
        onStarted(r.session_id);
      },
      () => {
        setStarting(false);
        show(pages.chat.composer.coworkerFailed);
      },
    );
  }, [link, show, starting]);
  return { start, starting };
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
