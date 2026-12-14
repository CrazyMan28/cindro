/**
 * L01 the Stage and the Computer view (PLAN L01 build notes): where a bot's computer runs, its
 * live picture (a watch, or the phone's biometric mirror), the viewing lease, taking the controls
 * and handing back, input in Core's form, apps and the computer's limits.
 *
 * Input is never `mutating` (stale input must not be replayed) and always `secure` (typed text
 * can be a password), and is dropped when the link is down. Ids, `diagnostic` and the apps'
 * command lines never reach the screen: the method schemas strip them.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { stageWords as t } from "../copy/strings";
import { ms, wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { DeskEvent, DeskInfo, Takeover } from "../protocol/contractA/methods/desktop";
import { decodeFrame, drawFrame, hasPicture, type MirrorFrame } from "../protocol/frames/binaryFrame";
import { STALE_MS } from "../protocol/frames/watches";
import type { CoreLink, LinkRole } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useCanvasPortals, type CanvasHold } from "../ui/canvasPortal";
import { useCoreQuery } from "./coreQuery";
import type { DesktopFramesState } from "./desktopFrames";
import { useServices } from "./services";

// ── Pure parts ─────────────────────────────────────────────────────────────────────────

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * Where a point lands on the desktop, as 0..1 of the picture. The canvas shows the frame
 * `object-fit: contain`, so the picture sits in a letterbox inside the box; a point in the bars
 * is not on the desktop (null; with `clamp`, the nearest edge, as a drag that ends off the
 * picture). The box is the canvas's own rectangle, zoom included.
 */
export function deskPoint(box: Box, frameW: number, frameH: number, x: number, y: number, clamp = false): { nx: number; ny: number } | null {
  if (frameW <= 0 || frameH <= 0 || box.width <= 0 || box.height <= 0) return null;
  const scale = Math.min(box.width / frameW, box.height / frameH);
  const w = frameW * scale;
  const h = frameH * scale;
  const left = box.left + (box.width - w) / 2;
  const top = box.top + (box.height - h) / 2;
  const nx = (x - left) / w;
  const ny = (y - top) / h;
  const eps = 1e-6;
  if (!clamp && (nx < -eps || ny < -eps || nx > 1 + eps || ny > 1 + eps)) return null;
  return { nx: round4(Math.min(1, Math.max(0, nx))), ny: round4(Math.min(1, Math.max(0, ny))) };
}

interface Keyish {
  key: string;
  /** The key's place on the keyboard (`KeyA`, `Minus`); names a key whose own character Core can't. */
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  metaKey: boolean;
  /** AltGr is down (Windows reports it as Ctrl and Alt together): the key types its character. */
  altGraph?: boolean;
}

/** Named keys, by `key`, in the engine's names (computer_use_mcp/vkbd.py KEY_CODES). */
const KEY_NAMES: Record<string, string> = {
  Enter: "enter",
  Backspace: "backspace",
  Escape: "escape",
  Tab: "tab",
  Delete: "delete",
  Insert: "insert",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  " ": "space",
  CapsLock: "capslock",
  PrintScreen: "printscreen",
  ScrollLock: "scrolllock",
  Pause: "pause",
  ContextMenu: "menu",
};
/** Unshifted punctuation, by its character. */
const PUNCT: Record<string, string> = {
  "-": "minus",
  "=": "equal",
  "[": "leftbrace",
  "]": "rightbrace",
  ";": "semicolon",
  "'": "apostrophe",
  "`": "grave",
  "\\": "backslash",
  ",": "comma",
  ".": "period",
  "/": "slash",
};
/** Keys by their place, for a character the engine has no name for (`!`, `+`, a non-Latin letter). */
const CODE_NAMES: Record<string, string> = {
  Minus: "minus",
  Equal: "equal",
  BracketLeft: "leftbrace",
  BracketRight: "rightbrace",
  Semicolon: "semicolon",
  Quote: "apostrophe",
  Backquote: "grave",
  Backslash: "backslash",
  IntlBackslash: "backslash",
  Comma: "comma",
  Period: "period",
  Slash: "slash",
  NumpadEnter: "kpenter",
  NumpadAdd: "kpplus",
  NumpadSubtract: "kpminus",
  NumpadMultiply: "kpasterisk",
  NumpadDivide: "kpslash",
  NumpadDecimal: "kpdot",
};
/** One character (a code point), as a typed key names it. */
const ONE_CHAR = /^.$/su;
const LATIN = /^[a-z0-9]$/i;
const F_KEY = /^F([1-9]|1\d|2[0-4])$/;
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "OS"]);

/** The engine's name for a key's place: letters, digits, numpad and punctuation. */
function byCode(code: string | undefined): string | null {
  if (!code) return null;
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return letter.toLowerCase();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (digit) return code.startsWith("Numpad") ? `kp${digit[1] ?? ""}` : (digit[1] ?? null);
  return CODE_NAMES[code] ?? null;
}

/** A printable character typed with no Ctrl, Alt or Meta (or with AltGr): sent as text. */
export function typedChar(e: Omit<Keyish, "shiftKey" | "code">): string | null {
  if (e.altGraph === true && ONE_CHAR.test(e.key)) return e.key;
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  return ONE_CHAR.test(e.key) ? e.key : null;
}

/**
 * Any other key as one combo in Core's form (`ctrl+shift+t`, `enter`, `ctrl+minus`), using only
 * names the engine's key table has. A lone modifier, a dead key, an IME's key or a key the
 * engine can't name is nothing to send.
 */
export function keyCombo(e: Keyish): string | null {
  if (MODIFIERS.has(e.key)) return null;
  const name =
    KEY_NAMES[e.key] ??
    (F_KEY.test(e.key) ? e.key.toLowerCase() : null) ??
    (LATIN.test(e.key) ? e.key.toLowerCase() : null) ??
    PUNCT[e.key] ??
    (ONE_CHAR.test(e.key) ? byCode(e.code) : null);
  if (!name) return null;
  const mods = [e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey === true && "shift", e.metaKey && "super"].filter(Boolean);
  return [...mods, name].join("+");
}

/** Ctrl, Alt and Shift pressed together (by their own keys, not AltGr): the way out of the picture. */
export function isLeaveChord(down: ReadonlySet<string>, e: Pick<Keyish, "ctrlKey" | "altKey" | "shiftKey">): boolean {
  return e.ctrlKey && e.altKey && e.shiftKey === true && down.has("Control") && down.has("Alt") && down.has("Shift") && !down.has("AltGraph");
}

/** One scroll step, within Core's ±1200. */
export function scrollStep(d: number): number {
  return Math.max(-1200, Math.min(1200, Math.round(d)));
}

/**
 * Where the computer runs, in words; undefined until Core has said. Core says `isolated` only of
 * a desktop that is up, so a laptop's sleeping desktop is just "on your laptop".
 */
export function locationWords(bot: string, info: Pick<DeskInfo, "location" | "isolated"> | undefined): string | undefined {
  if (!info?.location) return undefined;
  if (info.location === "cindro-core") return t.where.server(bot);
  return info.isolated ? t.where.laptop : t.where.here;
}

/** Who holds the controls, as the view offers them. */
export type ControlsState = "unknown" | "none" | "free" | "yours" | "other" | "stranded";

/**
 * From Core's status (or its refusal): `none` for a bot with no computer (nothing to take);
 * `other` while another app that is still connected holds them; `stranded` for a lease whose
 * window has gone (its socket closed), which this app can take back or hand back.
 */
export function controlsFor(status: Takeover | undefined, error: unknown, hasSession = true): ControlsState {
  if ((error instanceof CoreError && error.code === "no_agent_desktop") || !hasSession) return "none";
  if (!status) return "unknown";
  if (status.held_by_you) return "yours";
  if (!status.user_control) return "free";
  return status.controller_connected ? "other" : "stranded";
}

/** An app as the drawer shows it: id, name and words only. */
export function appRow(a: { id: string; name: string; comment?: string } & Record<string, unknown>): { id: string; name: string; comment: string } {
  return { id: a.id, name: a.name, comment: a.comment ?? "" };
}

/** A refusal in the app's words, by code; Core's message never shows. */
export function stageRefusal(e: unknown): string {
  const code = e instanceof CoreError ? e.code : "";
  return t.refused[code] ?? t.refused.other ?? "";
}

/** What the picture area says for a watch's state. */
export function pictureWords(bot: string, state: DesktopFramesState, hadPicture: boolean): string | undefined {
  if (state.state === "live") return undefined;
  if (state.state === "waiting") return hadPicture ? t.picture.reconnecting : t.picture.waking(bot);
  switch (state.error.code) {
    case "no_agent_desktop":
      return t.picture.none(bot);
    case "desktop_busy":
      return t.picture.busy;
    case "forbidden":
      return t.picture.forbidden(bot);
    case "stalled":
      return t.picture.stopped;
    case "not_confirmed":
      return t.picture.unconfirmed;
    default:
      return t.picture.failed;
  }
}

/** A picture's zoom on the phone: scale about the top-left corner, then move by x, y (CSS px). */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}

/**
 * Two fingers: zoom by `factor` (1–3×) keeping the point under the fingers' first midpoint
 * under their midpoint now, so they zoom and pan at once; the picture never leaves its box.
 */
export function pinchZoom(from: Zoom, start: { x: number; y: number }, mid: { x: number; y: number }, factor: number, box: { width: number; height: number }): Zoom {
  const scale = Math.min(3, Math.max(1, from.scale * factor));
  if (scale === 1) return { scale: 1, x: 0, y: 0 };
  const px = (start.x - from.x) / from.scale;
  const py = (start.y - from.y) / from.scale;
  const clamp = (v: number, size: number) => Math.min(0, Math.max(size - size * scale, v));
  return { scale, x: clamp(mid.x - px * scale, box.width), y: clamp(mid.y - py * scale, box.height) };
}

/** The shape of the bot's desktop (the peek and the Stage share it, so the move between them is uniform); 16:9 until Core has said. */
export function deskRatio(info: Pick<DeskInfo, "width" | "height"> | undefined): number {
  const w = info?.width ?? 0;
  const h = info?.height ?? 0;
  return w > 0 && h > 0 ? w / h : 16 / 9;
}

/** The live width to ask for: the view's width in device pixels, between Core's 96 and 1920. */
export function liveWidth(cssWidth: number, dpr: number): number {
  return Math.max(96, Math.min(1920, Math.round(cssWidth * (dpr > 0 ? dpr : 1))));
}

// ── Reads ──────────────────────────────────────────────────────────────────────────────

export const portalKeyFor = (botId: string) => `desk:${botId}`;

/** Where the bot's computer runs and its session (for the phone's mirror). A phone gets no desktop.changed, so it reads again every 5 s. `when` false holds the read back. */
export function useDeskInfo(botId: string, role?: LinkRole, when = true) {
  return useCoreQuery(qk.stageInfo(botId), (link) => link.call("agent_desktop.info", { bot_id: botId }), {
    when,
    ...(role === "phone" ? { refetchInterval: wait("takeoverPoll") } : {}),
  });
}

/** Who holds the controls. A phone gets no desktop.changed, so it reads again every 5 s. */
export function useTakeover(botId: string, role: LinkRole | undefined) {
  return useCoreQuery(qk.takeover(botId), (link) => link.call("desktop.takeover.status", { bot_id: botId }), {
    ...(role === "phone" ? { refetchInterval: wait("takeoverPoll") } : {}),
  });
}

/** The link's role, for choosing the phone's mirror. */
export function useLinkRole(): LinkRole | undefined {
  return useServices().link?.role;
}

// ── The viewing lease ──────────────────────────────────────────────────────────────────

/** While shown, says a viewer is looking at the bot's computer; renewed every 15 s, dropped on hide. */
export function useViewingLease(botId: string, on = true) {
  const { link } = useServices();
  useEffect(() => {
    if (!link || !on) return;
    const scope = `desktop-bot:${botId}`;
    const say = (active: boolean) => {
      if (link.state !== "connected") return;
      link.call("widget.viewing", { scope, kind: "desktop", active }).catch(() => undefined);
    };
    say(true);
    const timer = setInterval(() => { say(true); }, wait("leaseRenew"));
    const offState = link.onState((s) => { if (s === "connected") say(true); });
    return () => {
      clearInterval(timer);
      offState();
      say(false);
    };
  }, [link, botId, on]);
}

// ── The phone's mirror ─────────────────────────────────────────────────────────────────

const WAITING: DesktopFramesState = { state: "waiting" };
const LIVE: DesktopFramesState = { state: "live" };
const LIVE_RANK = 100_000;
const LINK_GONE = new Set(["offline", "closed", "offline_secure"]);

/** A live picture and how to ask for it again after it stopped or failed. */
export interface PictureFeed {
  state: DesktopFramesState;
  retry: () => void;
}

/**
 * The phone's live view: `mirror.start` and its frames by session, drawn into the portal canvas.
 * Core's map makes `mirror.start` and `mirror.stop` biometric, so each costs a fingerprint: the
 * app starts once when the Stage opens (or first connects), never on a timer. A refusal, a stream
 * with no frame for 6 s (checked only once Core has answered the start) or a reconnect stops
 * there, with the words and Try again; Try again stops the old mirror (a second start would
 * answer the cached first answer) and starts again. Leaving stops it. Every prompt says what it
 * is for in the app's words.
 */
export function useMirrorFrames(portalKey: string, sessionId: string | undefined, width: number, words: { watch: string; stop: string }): PictureFeed {
  const { link } = useServices();
  const portals = useCanvasPortals();
  const [attempt, setAttempt] = useState(0);
  const [seen, setSeen] = useState<{ key: string; value: DesktopFramesState }>({ key: "", value: WAITING });
  const key = `${portalKey}|${sessionId ?? ""}|${String(attempt)}`;
  const widthNow = useRef(width);
  const wordsNow = useRef(words);
  const holdNow = useRef<CanvasHold | undefined>(undefined);
  /** A mirror Core holds for this socket, and the stop on its way (a start waits for it). */
  const registered = useRef(false);
  const stopping = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    widthNow.current = width;
    wordsNow.current = words;
    holdNow.current?.setRank(LIVE_RANK + width);
  }, [width, words]);

  useEffect(() => {
    if (!link || !sessionId) return;
    let cancelled = false;
    /** Read through a call: the cleanup sets it while a decode is awaited. */
    const stopped = () => cancelled;
    const show = (value: DesktopFramesState) => {
      if (stopped()) return;
      setSeen((s) => (s.key === key && s.value === value ? s : { key, value }));
    };
    const fail = (code: string) => { show({ state: "error", error: new CoreError(code, code) }); };
    const hold = portals.hold(portalKey, LIVE_RANK + widthNow.current);
    holdNow.current = hold;
    let stale: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    let frames = false;
    let busy = false;
    let next: MirrorFrame | undefined;
    const armStale = () => {
      clearTimeout(stale);
      stale = setTimeout(() => {
        // No frame for 6 s: say so and offer Try again (restarting costs two fingerprints).
        fail("stalled");
      }, STALE_MS);
    };
    const start = async () => {
      started = true;
      await stopping.current;
      if (stopped()) return;
      try {
        const r = await link.call("mirror.start", { session_id: sessionId, width: widthNow.current, fps: 4 }, { reason: wordsNow.current.watch });
        registered.current = true;
        if (stopped()) return;
        // A desktop still waking (up:false) starts sending by itself; the 6 s check waits for it.
        if (r.up !== false || frames) armStale();
      } catch (error: unknown) {
        if (stopped()) return;
        const e = error instanceof CoreError ? error : new CoreError("failed", String(error));
        if (LINK_GONE.has(e.code)) return;
        show({ state: "error", error: e });
      }
    };
    const pump = async () => {
      busy = true;
      while (next && !stopped()) {
        const f = next;
        next = undefined;
        try {
          const bitmap = await decodeFrame(f);
          if (stopped()) { bitmap.close(); break; }
          drawFrame(portals.canvas(portalKey), bitmap);
          show(LIVE);
        } catch {
          // A frame that does not decode is skipped.
        }
      }
      busy = false;
    };
    const offFrame = link.onFrame((f) => {
      if (f.t !== "mirror.frame" || f.sessionId !== sessionId) return;
      frames = true;
      armStale();
      if (!hold.drawing()) { show(LIVE); return; }
      next = f;
      if (!busy) void pump();
    });
    const offState = link.onState((s) => {
      if (stopped()) return;
      if (s !== "connected") {
        // Core forgets a socket's mirror with the socket.
        registered.current = false;
        clearTimeout(stale);
        show(WAITING);
        return;
      }
      if (!started) void start();
      else fail("stalled");
    });
    if (link.state === "connected") void start();
    return () => {
      cancelled = true;
      clearTimeout(stale);
      offFrame();
      offState();
      hold();
      holdNow.current = undefined;
      if (registered.current && link.state === "connected") {
        registered.current = false;
        stopping.current = link.call("mirror.stop", { session_id: sessionId }, { reason: wordsNow.current.stop }).catch(() => undefined);
      }
    };
  }, [link, portals, portalKey, sessionId, key]);

  const retry = useCallback(() => { setAttempt((n) => n + 1); }, []);
  return { state: seen.key === key ? seen.value : WAITING, retry };
}

/**
 * Whether this Stage has shown the bot's computer live (so a wait is "Reconnecting", not
 * "Waking"). Set in an effect, never while a child renders; a new key (another bot) starts over.
 */
export function useHadPicture(state: DesktopFramesState, key: string): boolean {
  const [had, setHad] = useState<string | undefined>(undefined);
  // Kept from an earlier render of this same component (React's "adjusting state" pattern).
  if (state.state === "live" && had !== key) setHad(key);
  return had === key || state.state === "live";
}

/** Whether the portal canvas already holds a picture (the peek's thumbnail drew one). */
export function useDrawnBefore(portalKey: string): boolean {
  const portals = useCanvasPortals();
  const [drawn] = useState(() => hasPicture(portals.canvas(portalKey)));
  return drawn;
}

// ── The controls ───────────────────────────────────────────────────────────────────────

export type ControlsBusy = "taking" | "giving" | "waking" | undefined;

/** Codes the app tries again (a computer still waking, or busy handing over), up to this many times. */
const TRY_AGAIN = new Set(["desktop_starting", "in_progress"]);
const MAX_TRIES = 3;

/** Hand-backs owed by Stages that closed while offline: sent on the next connect. */
const owed = new WeakMap<CoreLink, Map<string, () => void>>();

function handBackLater(link: CoreLink, botId: string) {
  const mine = owed.get(link) ?? new Map<string, () => void>();
  owed.set(link, mine);
  mine.get(botId)?.();
  const off = link.onState((s) => {
    if (s !== "connected") return;
    off();
    mine.delete(botId);
    link.call("desktop.takeover.end", { bot_id: botId }).catch(() => undefined);
  });
  mine.set(botId, off);
}

/** A Stage for this bot opened again: it shows the lease and lets you choose. */
function forgetOwed(link: CoreLink, botId: string) {
  const mine = owed.get(link);
  mine?.get(botId)?.();
  mine?.delete(botId);
}

/**
 * Take the controls / Hand back. A computer still waking or busy handing over is tried again
 * (twice, 2 s apart); Core's `in_progress` comes back for calls without a request_id, which the
 * link does not retry. Nothing goes on after the Stage has closed, and controls granted after
 * it closed are handed straight back. Leaving while you hold them hands back, once connected if
 * the link is down. After a reconnect the controls you held are attached to this window again
 * (Core keeps them for the closed socket, with the bot paused).
 */
export function useControls(botId: string, heldByYou: boolean) {
  const { link } = useServices();
  const client = useQueryClient();
  const [busy, setBusy] = useState<ControlsBusy>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const held = useRef(heldByYou);
  const alive = useRef(true);
  /** Read through a call: the Stage may close while a call or a pause is awaited. */
  const gone = useCallback(() => !alive.current, []);
  const pauseEnd = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    held.current = heldByYou;
  }, [heldByYou]);

  const settle = useCallback(
    (holding: boolean) => {
      held.current = holding;
      client.setQueryData<Takeover>(qk.takeover(botId), (o) => (o ? { ...o, held_by_you: holding, user_control: holding, controller_connected: holding, input_ready: holding } : o));
      void client.invalidateQueries({ queryKey: qk.takeover(botId) });
    },
    [client, botId],
  );

  /** Waits 2 s; the Stage closing ends the wait early. */
  const pause = useCallback(
    () =>
      new Promise<void>((r) => {
        const timer = setTimeout(done, wait("wakeRetry"));
        function done() {
          clearTimeout(timer);
          pauseEnd.current = undefined;
          r();
        }
        pauseEnd.current = done;
      }),
    [],
  );

  const run = useCallback(
    async (method: "desktop.takeover.begin" | "desktop.takeover.end") => {
      if (!link) return;
      const taking = method === "desktop.takeover.begin";
      setError(undefined);
      setBusy(taking ? "taking" : "giving");
      for (let n = 1; ; n++) {
        try {
          await link.call(method, { bot_id: botId });
          if (gone()) {
            // Granted after the Stage closed: nobody is driving, so give them straight back.
            if (taking && link.state === "connected") link.call("desktop.takeover.end", { bot_id: botId }).catch(() => undefined);
            return;
          }
          settle(taking);
          setBusy(undefined);
          return;
        } catch (e) {
          if (gone()) return;
          const code = e instanceof CoreError ? e.code : "";
          if (n < MAX_TRIES && TRY_AGAIN.has(code)) {
            if (code === "desktop_starting") setBusy("waking");
            await pause();
            if (gone()) return;
            continue;
          }
          setError(stageRefusal(e));
          setBusy(undefined);
          return;
        }
      }
    },
    [link, botId, settle, pause, gone],
  );

  const take = useCallback(() => run("desktop.takeover.begin"), [run]);
  const handBack = useCallback(() => run("desktop.takeover.end"), [run]);

  useEffect(() => {
    if (!link) return;
    alive.current = true;
    forgetOwed(link, botId);
    const offState = link.onState((s) => {
      if (s !== "connected" || !held.current) return;
      // Core keeps the lease for the old socket: take it again for this one.
      link.call("desktop.takeover.begin", { bot_id: botId }).then(
        () => { if (alive.current) settle(true); },
        () => { void client.invalidateQueries({ queryKey: qk.takeover(botId) }); },
      );
    });
    return () => {
      alive.current = false;
      offState();
      pauseEnd.current?.();
      if (!held.current) return;
      if (link.state === "connected") link.call("desktop.takeover.end", { bot_id: botId }).catch(() => undefined);
      else handBackLater(link, botId);
    };
  }, [link, botId, settle, client]);

  return { take, handBack, busy, error };
}

// ── Input ──────────────────────────────────────────────────────────────────────────────

/**
 * Sends input in order, secure and never replayed; says a refusal in words. Typing and the
 * wheel wait 50 ms to be gathered; anything else first sends what waits, so the computer gets
 * events in the order you made them. An event still queued when you hand back or the link
 * drops is not sent, nor is one made while the picture isn't showing.
 */
export function useDeskInput(botId: string, on: boolean, live = true) {
  const { link } = useServices();
  const [error, setError] = useState<string | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const text = useRef("");
  const textTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wheel = useRef<{ nx: number; ny: number; dx: number; dy: number } | undefined>(undefined);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onNow = useRef(on);
  const liveNow = useRef(live);
  useEffect(() => {
    liveNow.current = live;
  }, [live]);
  useEffect(() => {
    onNow.current = on;
    if (!on) {
      text.current = "";
      wheel.current = undefined;
    }
  }, [on]);
  useEffect(() => () => {
    clearTimeout(textTimer.current);
    clearTimeout(wheelTimer.current);
  }, []);

  const dispatch = useCallback(
    (event: DeskEvent) => {
      if (!link || !onNow.current) return;
      if (link.state !== "connected") {
        setError(t.refused.offline);
        return;
      }
      // Nothing goes to a computer whose picture isn't showing (you can't see where it lands).
      if (!liveNow.current) return;
      chain.current = chain.current
        .then(() => {
          if (!onNow.current) return;
          if (link.state !== "connected") {
            setError(t.refused.offline);
            return;
          }
          return link.call("desktop.input", { bot_id: botId, event }, { secure: true }).then(() => { setError(undefined); });
        })
        .catch((e: unknown) => { setError(stageRefusal(e)); });
    },
    [link, botId],
  );

  const flushText = useCallback(() => {
    clearTimeout(textTimer.current);
    textTimer.current = undefined;
    const s = text.current;
    text.current = "";
    if (s) dispatch({ kind: "type", text: s });
  }, [dispatch]);

  const flushWheel = useCallback(() => {
    clearTimeout(wheelTimer.current);
    wheelTimer.current = undefined;
    const w = wheel.current;
    wheel.current = undefined;
    if (w && (w.dx !== 0 || w.dy !== 0)) dispatch({ kind: "scroll", nx: w.nx, ny: w.ny, dx: scrollStep(w.dx), dy: scrollStep(w.dy) });
  }, [dispatch]);

  /** A click, a drag or a key: what waits goes first. */
  const send = useCallback(
    (event: DeskEvent) => {
      flushWheel();
      flushText();
      dispatch(event);
    },
    [dispatch, flushText, flushWheel],
  );

  const type = useCallback(
    (ch: string) => {
      flushWheel();
      text.current += ch;
      clearTimeout(textTimer.current);
      textTimer.current = setTimeout(flushText, wait("inputFlush"));
    },
    [flushText, flushWheel],
  );

  const key = useCallback(
    (combo: string) => { send({ kind: "key", key: combo }); },
    [send],
  );

  const scroll = useCallback(
    (nx: number, ny: number, dx: number, dy: number) => {
      flushText();
      const w = wheel.current ?? { nx, ny, dx: 0, dy: 0 };
      wheel.current = { nx, ny, dx: w.dx + dx, dy: w.dy + dy };
      wheelTimer.current ??= setTimeout(flushWheel, wait("inputFlush"));
    },
    [flushText, flushWheel],
  );

  return { send, type, key, scroll, error };
}

// ── Apps ───────────────────────────────────────────────────────────────────────────────

export function useDeskApps(botId: string, on: boolean) {
  return useCoreQuery(qk.desktopApps(botId), (link) => link.call("desktop.apps", { bot_id: botId, operation: "list" }), { when: on });
}

/** What opening an app says: on its way, or the refusal (a problem). Cleared after 6 s and when you hand back. */
export interface LaunchSaid {
  words: string;
  problem: boolean;
}

export function useLaunchApp(botId: string, holding: boolean) {
  const { link } = useServices();
  const [said, setSaid] = useState<LaunchSaid | undefined>(undefined);
  const [wasHolding, setWasHolding] = useState(holding);
  if (wasHolding !== holding) {
    // Handing back clears what opening an app said (React's "adjusting state" pattern).
    setWasHolding(holding);
    if (!holding) setSaid(undefined);
  }
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => { setSaid(undefined); }, ms("doneHold"));
    return () => { clearTimeout(timer); };
  }, [said]);
  const launch = useCallback(
    async (app: { id: string; name: string }) => {
      if (!link) return;
      setSaid({ words: t.apps.opening(app.name), problem: false });
      try {
        await link.call("desktop.apps", { bot_id: botId, operation: "launch", app: app.id });
      } catch (e) {
        setSaid({ words: stageRefusal(e), problem: true });
      }
    },
    [link, botId],
  );
  return { launch, said };
}

// ── Limits ─────────────────────────────────────────────────────────────────────────────

export const CPU_STEPS = [25, 50, 75, 100] as const;
export const MEMORY_STEPS = [512, 1024, 2048, 4096] as const;
export const AWAKE_STEPS = [1, 2, 3] as const;

export function useBudget(on: boolean) {
  return useCoreQuery(qk.desktopBudget(), (link) => link.call("desktop.budget.get", {}), { when: on });
}
