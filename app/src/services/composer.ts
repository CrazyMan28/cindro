/**
 * The composer's data (S05): drafts kept per chat, sends through F06's outbox with bubbles that
 * follow the outbox until Core echoes the message, the `/` menu's sources and what a sent
 * `/word` runs, plan mode, a co-worker session, and whether the running brain sees images.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { pages } from "../copy/strings";
import { wait } from "../design/motion";
import type { StoreApi } from "zustand/vanilla";
import type { AppStore } from "../store/ingest";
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
 * Mounted composers, told when a chat's draft is changed from elsewhere: `next` turns what the
 * composer shows now into the new draft.
 */
const draftListeners = new Set<(sid: string, next: (shown: string) => string) => void>();
/** Chats (by session, or early key) whose composer should take focus once it is on screen (S10: a pick in Ask; S12: Ask Cindro). */
const focusWanted = new Set<string>();
const focusListeners = new Set<() => void>();
const askFocus = (sid: string) => {
  focusWanted.add(sid);
  for (const l of focusListeners) l();
};

/** `text` in front of a draft, once. */
const prefixed = (had: string, text: string) => (had.startsWith(text) ? had : `${text}${had}`);

/**
 * Starts a chat's draft from elsewhere (S08: the panel's "Tell Forge something"): the words go in
 * front of whatever is already typed there, which is never thrown away.
 */
export function prefillDraft(sid: string, text: string): void {
  saveDraft(sid, prefixed(savedDraft(sid), text));
  for (const l of draftListeners) l(sid, (shown) => prefixed(shown, text));
}

/**
 * Sets a chat's draft from elsewhere (S10: an Ask pick, already merged with `draftOf`). With
 * `focus`, that composer takes focus once it is on screen (useDraftFocus).
 */
export function setDraft(sid: string, text: string, { focus = false }: { focus?: boolean } = {}): void {
  saveDraft(sid, text);
  for (const l of draftListeners) l(sid, () => text);
  if (focus) askFocus(sid);
}

/** Focuses that chat's composer once it is on screen (S10: after Ask sends to it). */
export function focusComposer(sid: string): void {
  askFocus(sid);
}

/** The chat's draft now (for adding to it rather than replacing it). */
export const draftOf = (sid: string): string => savedDraft(sid);

/**
 * Adds `text` to what is half written in a chat's composer, never losing it: a `/word ` goes in
 * front (it is what runs), anything else goes on a new line after it (S10).
 */
export const mergeDraft = (existing: string, text: string): string => {
  const had = existing.trim();
  if (!had) return text;
  return text.startsWith("/") ? `${text.trimEnd()} ${had}` : `${had}\n${text}`;
};


/**
 * Focuses the composer field `ref` when a pick asked for it (setDraft `focus`, askInDraft), now or
 * later: by the chat's session, or by its early key while that is all the asker knew (S12).
 */
export function useDraftFocus(sid: string | undefined, ref: { readonly current: HTMLElement | null }, early?: string): void {
  useEffect(() => {
    if (!sid && !early) return;
    const take = () => {
      const el = ref.current;
      const key = sid && focusWanted.has(sid) ? sid : early && focusWanted.has(early) ? early : undefined;
      if (!key || !el) return;
      focusWanted.delete(key);
      el.focus();
    };
    take();
    focusListeners.add(take);
    return () => { focusListeners.delete(take); };
  }, [sid, early, ref]);
}

/**
 * This chat's draft, saved per session. Before the session is known it is saved under `early`
 * (`bot:<id>` for a bot's one chat, which is that chat whatever Core names it), else not at all,
 * so it can't show up in another chat; what you typed then carries over once the session is known.
 */
export function useDraft(sid: string | undefined, early?: string): [string, (text: string) => void] {
  const key = sid ?? early;
  const [state, setState] = useState(() => ({ key, text: readDraft(sid, early) }));
  let text = state.text;
  const carried = state.key !== key && (state.key === undefined || state.key === early) && state.text !== "";
  if (state.key !== key) text = carried ? state.text : readDraft(sid, early);
  useEffect(() => {
    if (!carried || !sid) return;
    saveDraft(sid, text);
    if (early) saveDraft(early, "");
  }, [carried, sid, early, text]);
  const set = useCallback((next: string) => {
    if (sid) {
      saveDraft(sid, next);
      if (early) saveDraft(early, "");
    } else if (early) {
      saveDraft(early, next);
    }
    setState({ key, text: next });
  }, [sid, early, key]);
  // A draft changed from elsewhere (prefillDraft, or an Ask pick's setDraft) shows in this composer
  // at once, built on what it shows now (which may still be the early draft, not yet carried over).
  const shown = useRef(text);
  useEffect(() => { shown.current = text; }, [text]);
  // S11: so does one set under `early` (the setup chat's "Let's set up …" before Cindro's session
  // is known); once the session is known it moves there.
  useEffect(() => {
    if (!sid && !early) return;
    const on = (at: string, change: (shown: string) => string) => {
      if (at !== sid && at !== early) return;
      const next = change(shown.current);
      if (sid) {
        saveDraft(sid, next);
        if (early) saveDraft(early, "");
      } else if (early) {
        saveDraft(early, next);
      }
      setState({ key: sid ?? early, text: next });
    };
    draftListeners.add(on);
    return () => { draftListeners.delete(on); };
  }, [sid, early]);
  return [text, set];
}

/**
 * What was typed (or put there by "Do it now") before the session was known, else the session's
 * own draft. The early words win over an older draft there: they are the words on screen (S11:
 * typing early lost the words). They are cleared as soon as they move to the session.
 */
const readDraft = (sid: string | undefined, early: string | undefined): string =>
  (early ? savedDraft(early) : "") || (sid ? savedDraft(sid) : "");

/**
 * Moves what was typed before a chat's session was known (kept under `pending`) to the session
 * once it is, over an older draft there (S11). Nothing happens while the session is unknown.
 */
export function adoptDraft(pending: string, sid: string | undefined): void {
  if (!sid) return;
  const early = savedDraft(pending);
  if (!early) return;
  saveDraft(pending, "");
  saveDraft(sid, early);
  for (const l of draftListeners) l(sid, () => early);
}

/**
 * Asks something in a bot's chat from elsewhere (S12: Ask Cindro from the sheet), added to what is
 * already typed there (mergeDraft), so a half-written message is never lost; the chat's composer
 * takes focus when it shows. Before the session is known the words wait under `early` (`bot:<id>`)
 * and the focus is asked of that key, which the composer listens for too (useDraftFocus).
 */
export function askInDraft(sid: string | undefined, early: string, text: string): void {
  const next = mergeDraft(readDraft(sid, early), text);
  const key = sid ?? early;
  saveDraft(key, next);
  if (sid) saveDraft(early, "");
  // A composer on screen adds the words to what it shows (it may still hold the early words).
  for (const l of draftListeners) l(key, (shown) => mergeDraft(shown, text));
  askFocus(key);
}

/**
 * A chat's draft before and after its session is known (S11): `useDraft` with the chat's early
 * key. Reading never writes; the first edit once the session is known moves the early words there.
 */
export function useChatDraft(sid: string | undefined, early: string): [string, (text: string) => void] {
  return useDraft(sid, early);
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
  /** Says its status under it: a run of waiting (or queued) bubbles says it once, under the last. */
  note: boolean;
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
    const list = snap.entries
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
          note: true,
          retry: () => { sender.retry(e.id); },
          remove: () => { sender.remove(e.id); },
        };
      });
    // A run of bubbles waiting the same way says it once, under the last (review UI #4).
    const quiet = (b: Bubble, next: Bubble | undefined) => (b.status === "waiting" || b.status === "queued") && next?.status === b.status;
    return list.map((b, i) => (quiet(b, list[i + 1]) ? { ...b, note: false } : b));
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

/**
 * Sends a tapped reply chip (S04): it shows as your bubble while on its way, but one Core refuses
 * doesn't stay as your message. Its bubble goes, the chips come back, and a toast offers Try again.
 */
export function useSendReply(sid: string | undefined): (text: string) => void {
  const sender = useSender();
  const { show } = useToasts();
  return useCallback(function reply(text: string) {
    if (!sender || !sid) return;
    const id = sender.send(sid, text, [], true);
    const off = sender.subscribe(() => {
      const { entries, items } = sender.snapshot();
      if (!entries.some((e) => e.id === id)) {
        off();
        return;
      }
      if (items.some((i) => i.request_id === id && i.failed)) {
        off();
        sender.remove(id);
        show(pages.chat.sendFailed, { label: pages.chat.tryAgain, run: () => { reply(text); } });
      }
    });
  }, [sender, sid, show]);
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
  const bots = useBotRows().rows;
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

/** Skills and agents have no Core event: the menu reads them again each time it opens. */
export function useRefreshSlash(open: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!open) return;
    void client.invalidateQueries({ queryKey: qk.skills() });
    void client.invalidateQueries({ queryKey: qk.agentDefs() });
  }, [open, client]);
}

/** Which models see images, from `models.capabilities` (undefined: Core doesn't list it). */
export function useVision(): (model: string) => boolean | undefined {
  const q = useCoreQuery(qk.capabilities(), (l) => l.call("models.capabilities", {}));
  const models = q.data?.models;
  return useCallback((model: string) => models?.find((x) => x.id === model)?.vision, [models]);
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

/** A brain switch this app made: the model, and the chat's last seq then (older usage rows are the old model's). */
export interface Switched { model: string; after: number }

class Switches {
  private map = new Map<string, Switched>();
  private readonly fns = new Set<() => void>();
  readonly subscribe = (fn: () => void) => {
    this.fns.add(fn);
    return () => { this.fns.delete(fn); };
  };
  get(sid: string): Switched | undefined {
    return this.map.get(sid);
  }
  set(sid: string, s: Switched) {
    this.map = new Map(this.map).set(sid, s);
    for (const fn of [...this.fns]) fn();
  }
}
const switchesByApp = new WeakMap<StoreApi<AppStore>, Switches>();
function switchesFor(app: StoreApi<AppStore>): Switches {
  let s = switchesByApp.get(app);
  if (!s) {
    s = new Switches();
    switchesByApp.set(app, s);
  }
  return s;
}

/** The last brain switch made here for this chat, so the model chip and the image hint follow it at once. */
export function useSwitched(sid: string | undefined): Switched | undefined {
  const { app } = useServices();
  const sw = switchesFor(app);
  return useSyncExternalStore(sw.subscribe, () => (sid ? sw.get(sid) : undefined));
}

/** Switches this chat's brain at once (a Brains pick in the / menu). Core refuses while a turn runs. */
export function useSwitchBrain(sid: string | undefined): (brain: string, model: string) => void {
  const { link, app } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  return useCallback((brain: string, model: string) => {
    if (!link || !sid) return;
    link.call("session.switch_brain", { session_id: sid, brain, model }).then(
      () => {
        switchesFor(app).set(sid, { model, after: app.getState().data.sessions[sid]?.lastSeq ?? -1 });
        void client.invalidateQueries({ queryKey: qk.history(sid) });
      },
      (e: unknown) => { show((e as { code?: unknown }).code === "busy" ? pages.chat.composer.switchBusy : pages.chat.composer.actionFailed); },
    );
  }, [link, app, sid, client, show]);
}

// ------------------------------------------------------------------ Stop

/**
 * Stop, Ctrl+. and `/stop` freeze the turn (DESIGN §8.2): "Stopping…" until Core's `final`, one
 * `session.cancel` however often you press, and Stop again if no final comes within stopWait.
 * `held` is the store's word that Core already took a stop for this turn (S04): it reads
 * Stopping… too, say on a chat reopened mid-stop, under the same stopWait.
 */
export function useStopping(working: boolean, stop: () => void, held = false): { stopping: boolean; stop: () => void } {
  const [asked, setAsked] = useState(false);
  const [lapsed, setLapsed] = useState(false);
  // The turn ended: the next one starts with a plain Stop.
  if ((asked || lapsed) && !working) {
    setAsked(false);
    setLapsed(false);
  }
  const stopping = working && !lapsed && (asked || held);
  useEffect(() => {
    if (!stopping) return undefined;
    const t = setTimeout(() => {
      setAsked(false);
      setLapsed(true);
    }, wait("stopWait"));
    return () => { clearTimeout(t); };
  }, [stopping]);
  const busy = useRef(false);
  useEffect(() => { busy.current = stopping; }, [stopping]);
  const freeze = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setLapsed(false);
    setAsked(true);
    stop();
  }, [stop]);
  return { stopping, stop: freeze };
}

// ------------------------------------------------------------------ mode pill

export type ChatMode = "chat" | "plan";

/** Where plan mode comes from when this chat can't leave it: its parent chat, or every chat. */
export type PlanFrom = "parent" | "everywhere";

/**
 * Plan mode for this chat: what Core says, and setting it (`plan.enter` / `plan.exit`). Core
 * sends no event when the brain (`plan.exit` as a tool) or another place changes it, so it is
 * read again when a turn ends (and on every reconnect).
 */
export function usePlanMode(sid: string | undefined): { mode: ChatMode; everywhere: boolean; from: PlanFrom | undefined; set: (m: ChatMode) => void; busy: boolean } {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const q = useCoreQuery(qk.plan(sid ?? ""), (l) => l.call("plan.status", { session_id: sid ?? "" }), { when: !!sid });
  const working = useAppData((d) => (sid ? d.sessions[sid]?.working === true : false));
  const wasWorking = useRef(working);
  useEffect(() => {
    if (wasWorking.current && !working && sid) void client.invalidateQueries({ queryKey: qk.plan(sid) });
    wasWorking.current = working;
  }, [working, sid, client]);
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
  const source = q.data?.source ?? "self";
  const everywhere = restricted && source !== "self";
  const from: PlanFrom | undefined = everywhere ? (source === "parent" ? "parent" : "everywhere") : undefined;
  return { mode: restricted ? "plan" : "chat", everywhere, from, set: change.mutate, busy: change.isPending };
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
