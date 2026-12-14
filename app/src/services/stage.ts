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
import { wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { DeskEvent, DeskInfo, Takeover } from "../protocol/contractA/methods/desktop";
import { decodeFrame, drawFrame, type MirrorFrame } from "../protocol/frames/binaryFrame";
import { STALE_MS } from "../protocol/frames/watches";
import type { LinkRole } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useCanvasPortals } from "../ui/canvasPortal";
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
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  metaKey: boolean;
}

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
  PrintScreen: "print",
  ContextMenu: "menu",
};
/** One character (a code point), as a typed key names it. */
const ONE_CHAR = /^.$/su;
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "OS"]);

/** A printable character typed with no Ctrl, Alt or Meta: sent as text. */
export function typedChar(e: Omit<Keyish, "shiftKey">): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  return ONE_CHAR.test(e.key) ? e.key : null;
}

/** Any other key as one combo in Core's form (`ctrl+shift+t`, `enter`, `f5`); a lone modifier is nothing. */
export function keyCombo(e: Keyish): string | null {
  if (MODIFIERS.has(e.key)) return null;
  const name = KEY_NAMES[e.key] ?? (/^F\d{1,2}$/.test(e.key) ? e.key.toLowerCase() : ONE_CHAR.test(e.key) ? e.key.toLowerCase() : null);
  if (!name) return null;
  const mods = [e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey === true && "shift", e.metaKey && "super"].filter(Boolean);
  return [...mods, name].join("+");
}

/** One scroll step, within Core's ±1200. */
export function scrollStep(d: number): number {
  return Math.max(-1200, Math.min(1200, Math.round(d)));
}

/** Where the computer runs, in words; undefined until Core has said. */
export function locationWords(bot: string, info: Pick<DeskInfo, "location" | "isolated"> | undefined): string | undefined {
  if (!info?.location) return undefined;
  if (info.location === "cindro-core") return t.where.server(bot);
  return info.isolated ? t.where.laptop : t.where.here;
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
      return t.picture.forbidden;
    default:
      return t.picture.failed;
  }
}

/** The live width to ask for: the view's width in device pixels, between Core's 96 and 1920. */
export function liveWidth(cssWidth: number, dpr: number): number {
  return Math.max(96, Math.min(1920, Math.round(cssWidth * (dpr > 0 ? dpr : 1))));
}

// ── Reads ──────────────────────────────────────────────────────────────────────────────

export const portalKeyFor = (botId: string) => `desk:${botId}`;

/** Where the bot's computer runs and its session (for the phone's mirror). */
export function useDeskInfo(botId: string) {
  return useCoreQuery(qk.stageInfo(botId), (link) => link.call("agent_desktop.info", { bot_id: botId }));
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

/**
 * The phone's live view: `mirror.start` (biometric; the link's TierGate asks) and its frames by
 * session, drawn into the portal canvas. After 6 s with no frame: stop and start again (a second
 * start would answer the cached first answer).
 */
export function useMirrorFrames(portalKey: string, sessionId: string | undefined, width: number, reason: string): DesktopFramesState {
  const { link } = useServices();
  const portals = useCanvasPortals();
  const [seen, setSeen] = useState<{ key: string; value: DesktopFramesState }>({ key: "", value: WAITING });
  const key = `${portalKey}|${sessionId ?? ""}`;
  const widthNow = useRef(width);
  const reasonNow = useRef(reason);
  useEffect(() => {
    widthNow.current = width;
    reasonNow.current = reason;
  }, [width, reason]);

  useEffect(() => {
    if (!link || !sessionId) return;
    let cancelled = false;
    /** Read through a call: the cleanup sets it while a decode is awaited. */
    const stopped = () => cancelled;
    const show = (value: DesktopFramesState) => {
      setSeen((s) => (s.key === key && s.value === value ? s : { key, value }));
    };
    const hold = portals.hold(portalKey, LIVE_RANK + widthNow.current);
    let stale: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let next: MirrorFrame | undefined;
    const start = () => {
      link
        .call("mirror.start", { session_id: sessionId, width: widthNow.current, fps: 4 }, { reason: reasonNow.current })
        .catch((error: unknown) => {
          if (stopped()) return;
          if (error instanceof CoreError && (error.code === "offline" || error.code === "closed")) return;
          setSeen({ key, value: { state: "error", error: error instanceof CoreError ? error : new CoreError("failed", String(error)) } });
        });
      armStale();
    };
    const restart = () => {
      if (stopped()) return;
      show(WAITING);
      link.call("mirror.stop", { session_id: sessionId }).catch(() => undefined).finally(() => { if (!stopped()) start(); });
    };
    const armStale = () => {
      clearTimeout(stale);
      stale = setTimeout(restart, STALE_MS);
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
      armStale();
      if (!hold.drawing()) { show(LIVE); return; }
      next = f;
      if (!busy) void pump();
    });
    const offState = link.onState((s) => { if (s === "connected" && !stopped()) restart(); });
    if (link.state === "connected") start();
    return () => {
      cancelled = true;
      clearTimeout(stale);
      offFrame();
      offState();
      hold();
      if (link.state === "connected") link.call("mirror.stop", { session_id: sessionId }).catch(() => undefined);
    };
  }, [link, portals, portalKey, sessionId, key]);

  return seen.key === key ? seen.value : WAITING;
}

// ── The controls ───────────────────────────────────────────────────────────────────────

export type ControlsBusy = "taking" | "giving" | "waking" | undefined;

/**
 * Take the controls / Hand back. A computer still waking is tried again once after 2 s.
 * Leaving while you hold them hands back (as closing the big view always has).
 */
export function useControls(botId: string, heldByYou: boolean) {
  const { link } = useServices();
  const client = useQueryClient();
  const [busy, setBusy] = useState<ControlsBusy>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const held = useRef(heldByYou);
  useEffect(() => {
    held.current = heldByYou;
  }, [heldByYou]);

  const settle = useCallback(
    (holding: boolean) => {
      held.current = holding;
      client.setQueryData<Takeover>(qk.takeover(botId), (o) => (o ? { ...o, held_by_you: holding, user_control: holding, input_ready: holding } : o));
      void client.invalidateQueries({ queryKey: qk.takeover(botId) });
    },
    [client, botId],
  );

  const take = useCallback(async () => {
    if (!link) return;
    setError(undefined);
    setBusy("taking");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await link.call("desktop.takeover.begin", { bot_id: botId });
        settle(true);
        setBusy(undefined);
        return;
      } catch (e) {
        if (attempt === 0 && e instanceof CoreError && e.code === "desktop_starting") {
          setBusy("waking");
          await new Promise((r) => setTimeout(r, wait("wakeRetry")));
          continue;
        }
        setError(stageRefusal(e));
        setBusy(undefined);
        return;
      }
    }
  }, [link, botId, settle]);

  const handBack = useCallback(async () => {
    if (!link) return;
    setError(undefined);
    setBusy("giving");
    try {
      await link.call("desktop.takeover.end", { bot_id: botId });
      settle(false);
    } catch (e) {
      setError(stageRefusal(e));
    }
    setBusy(undefined);
  }, [link, botId, settle]);

  useEffect(() => {
    if (!link) return;
    return () => {
      if (held.current && link.state === "connected") link.call("desktop.takeover.end", { bot_id: botId }).catch(() => undefined);
    };
  }, [link, botId]);

  return { take, handBack, busy, error };
}

// ── Input ──────────────────────────────────────────────────────────────────────────────

/** Sends input in order, secure and never replayed; says a refusal in words. */
export function useDeskInput(botId: string, on: boolean) {
  const { link } = useServices();
  const [error, setError] = useState<string | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const text = useRef("");
  const textTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wheel = useRef<{ nx: number; ny: number; dx: number; dy: number } | undefined>(undefined);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onNow = useRef(on);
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

  const send = useCallback(
    (event: DeskEvent) => {
      if (!link || !onNow.current) return;
      if (link.state !== "connected") {
        setError(t.refused.offline);
        return;
      }
      chain.current = chain.current
        .then(() => link.call("desktop.input", { bot_id: botId, event }, { secure: true }))
        .then(() => { setError(undefined); })
        .catch((e: unknown) => { setError(stageRefusal(e)); });
    },
    [link, botId],
  );

  const flushText = useCallback(() => {
    clearTimeout(textTimer.current);
    textTimer.current = undefined;
    const s = text.current;
    text.current = "";
    if (s) send({ kind: "type", text: s });
  }, [send]);

  const type = useCallback(
    (ch: string) => {
      text.current += ch;
      clearTimeout(textTimer.current);
      textTimer.current = setTimeout(flushText, wait("inputFlush"));
    },
    [flushText],
  );

  const key = useCallback(
    (combo: string) => {
      flushText();
      send({ kind: "key", key: combo });
    },
    [flushText, send],
  );

  const flushWheel = useCallback(() => {
    wheelTimer.current = undefined;
    const w = wheel.current;
    wheel.current = undefined;
    if (w && (w.dx !== 0 || w.dy !== 0)) send({ kind: "scroll", nx: w.nx, ny: w.ny, dx: scrollStep(w.dx), dy: scrollStep(w.dy) });
  }, [send]);

  const scroll = useCallback(
    (nx: number, ny: number, dx: number, dy: number) => {
      const w = wheel.current ?? { nx, ny, dx: 0, dy: 0 };
      wheel.current = { nx, ny, dx: w.dx + dx, dy: w.dy + dy };
      wheelTimer.current ??= setTimeout(flushWheel, wait("inputFlush"));
    },
    [flushWheel],
  );

  return { send, type, key, scroll, error };
}

// ── Apps ───────────────────────────────────────────────────────────────────────────────

export function useDeskApps(botId: string, on: boolean) {
  return useCoreQuery(qk.desktopApps(botId), (link) => link.call("desktop.apps", { bot_id: botId, operation: "list" }), { when: on });
}

export function useLaunchApp(botId: string) {
  const { link } = useServices();
  const [said, setSaid] = useState<string | undefined>(undefined);
  const launch = useCallback(
    async (app: { id: string; name: string }) => {
      if (!link) return;
      setSaid(t.apps.opening(app.name));
      try {
        await link.call("desktop.apps", { bot_id: botId, operation: "launch", app: app.id });
      } catch (e) {
        setSaid(stageRefusal(e));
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
