/**
 * L01 the Computer view: the bot's live picture on the glass (the same canvas the peek showed),
 * what it says while it isn't live, and the controls. While you hold them the picture is an
 * application: pointer, wheel, keys and touch go to the computer (PLAN L01 Input), except
 * Ctrl+Alt+Shift, which leaves the picture for Hand back (no keyboard trap). The Stage holds
 * the controls (L02), so they stay yours across its tabs.
 */
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { stageWords as t } from "../../copy/strings";
import { motion, ms, reduced, wait } from "../../design/motion";
import { CoreError } from "../../protocol/contractA/errors";
import type { DeskInfo, Takeover } from "../../protocol/contractA/methods/desktop";
import { STALE_MS } from "../../protocol/frames/watches";
import type { LinkRole } from "../../protocol/link/CoreLink";
import type { DesktopFramesState } from "../../services/desktopFrames";
import { useDesktopFrames } from "../../services/desktopFrames";
import {
  controlsFor,
  deskPoint,
  deskRatio,
  isLeaveChord,
  keyCombo,
  liveWidth,
  pictureWords,
  pinchZoom,
  portalKeyFor,
  typedChar,
  useDeskInput,
  useDrawnBefore,
  useHadPicture,
  useLaunchApp,
  useMirrorFrames,
  type Zoom,
} from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { CanvasSlot } from "../../ui/CanvasPortal";
import { AppsDrawer } from "./AppsDrawer";
import type { Controls } from "./ControlsButton";
import * as s from "./stage.css";

type Button = "left" | "right" | "middle";
const BUTTONS: Record<number, Button> = { 0: "left", 1: "middle", 2: "right" };
/** A press that moves no more than this (CSS px) is a click, not a drag (PLAN L01). */
const SLOP = 6;
const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };
const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "AltGraph", "Meta"]);

interface Press {
  id: number;
  touch: boolean;
  button: Button;
  at: { nx: number; ny: number };
  x: number;
  y: number;
  moved: boolean;
  long: boolean;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

interface Pinch {
  ids: Map<number, { x: number; y: number }>;
  from?: { dist: number; mid: { x: number; y: number }; zoom: Zoom } | undefined;
}

type Feed = { state: DesktopFramesState; retry: () => void };

/** The view's width in CSS pixels, as the well is laid out (the window's until it is). */
function useWellWidth(el: HTMLElement | null): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const next = Math.round(e?.contentRect.width ?? 0);
      if (next > 0) setW(next);
    });
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, [el]);
  return w;
}

/** The desktop's live watch; says its state to the view from an effect (never during render). */
function LiveFeed({ botId, width, onFeed }: { botId: string; width: number; onFeed: (f: Feed) => void }) {
  const [attempt, setAttempt] = useState(0);
  return <LiveWatch key={attempt} botId={botId} width={width} onFeed={onFeed} retry={() => { setAttempt((n) => n + 1); }} />;
}

function LiveWatch({ botId, width, onFeed, retry }: { botId: string; width: number; onFeed: (f: Feed) => void; retry: () => void }) {
  const state = useDesktopFrames(portalKeyFor(botId), { botId }, { width, mode: "live" });
  const again = useRef(retry);
  useEffect(() => { again.current = retry; }, [retry]);
  useEffect(() => { onFeed({ state, retry: () => { again.current(); } }); }, [state, onFeed]);
  return null;
}

/** The phone's mirror (Core refuses phones a live watch). */
function MirrorFeed({ botId, name, sessionId, width, onFeed }: { botId: string; name: string; sessionId: string | undefined; width: number; onFeed: (f: Feed) => void }) {
  const [words] = useState(() => ({ watch: t.watchReason(name), stop: t.stopReason(name) }));
  const { state, retry } = useMirrorFrames(portalKeyFor(botId), sessionId, width, words);
  useEffect(() => { onFeed({ state, retry }); }, [state, retry, onFeed]);
  return null;
}

/** Words over the picture appear only after 150 ms, so a quick wait never flashes. */
function useShownWords(words: string | undefined): string | undefined {
  const [ready, setReady] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (words === undefined) return;
    const timer = setTimeout(() => { setReady(words); }, ms("skeletonDelay"));
    return () => { clearTimeout(timer); };
  }, [words]);
  return words !== undefined && ready === words ? words : undefined;
}

export function ComputerView({
  botId,
  name,
  info,
  takeover,
  takeoverError,
  role,
  apps,
  onApps,
  handBackRef,
  ctl,
}: {
  botId: string;
  name: string;
  info: DeskInfo | undefined;
  takeover: Takeover | undefined;
  takeoverError: unknown;
  role: LinkRole | undefined;
  apps: boolean;
  onApps: (open: boolean) => void;
  handBackRef: RefObject<HTMLButtonElement | null>;
  /** The controls, held by the Stage (L02) so they stay yours across its tabs. */
  ctl: Controls;
}) {
  const navigate = useNavigate();
  const [well, setWell] = useState<HTMLDivElement | null>(null);
  const cssWidth = useWellWidth(well);
  const width = liveWidth(cssWidth, window.devicePixelRatio || 1);
  const phone = role === "phone";
  const hasSession = !phone || info === undefined || !!info.session_id;
  const controls = controlsFor(takeover, takeoverError, hasSession);
  const held = controls === "yours";
  const portalKey = portalKeyFor(botId);

  const [feed, setFeed] = useState<Feed>({ state: { state: "waiting" }, retry: () => undefined });
  const picture: DesktopFramesState = controls === "none" ? { state: "error", error: new CoreError("no_agent_desktop", "") } : feed.state;
  const live = picture.state === "live";
  const hadPicture = useHadPicture(picture, botId);
  const drawnBefore = useDrawnBefore(portalKey);
  // Over the peek's thumbnail, the first wait for the live picture says nothing (no "Waking").
  const [quiet, setQuiet] = useState(drawnBefore);
  useEffect(() => {
    if (!quiet) return;
    const timer = setTimeout(() => { setQuiet(false); }, STALE_MS);
    return () => { clearTimeout(timer); };
  }, [quiet]);
  const words = picture.state === "waiting" && quiet && !hadPicture ? undefined : pictureWords(name, picture, hadPicture);
  const shown = useShownWords(words);
  const retryable = picture.state === "error" && picture.error.code !== "no_agent_desktop";

  const input = useDeskInput(botId, held, live);
  const { launch, said } = useLaunchApp(botId, held);
  const appsOpen = apps && held;
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const bindArea = useCallback((el: HTMLDivElement | null) => {
    areaRef.current = el;
    setArea(el);
  }, []);
  const appsButton = useRef<HTMLButtonElement>(null);
  const press = useRef<Press | undefined>(undefined);
  const pinch = useRef<Pinch>({ ids: new Map() });
  const down = useRef(new Set<string>());
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const [focused, setFocused] = useState(false);
  const reducedMotion = useReducedMotion();
  const hintId = useId();

  const now = useRef({ held, live, scroll: input.scroll });
  useEffect(() => {
    now.current = { held, live, scroll: input.scroll };
  }, [held, live, input.scroll]);

  // While you drive, keys go to the computer: the picture takes the focus.
  useEffect(() => {
    if (held) areaRef.current?.focus();
  }, [held]);

  const canvas = () => areaRef.current?.querySelector("canvas") ?? null;
  const pointAt = (x: number, y: number, clamp = false) => {
    const c = canvas();
    if (!c) return null;
    return deskPoint(c.getBoundingClientRect(), c.width, c.height, x, y, clamp);
  };

  // The wheel: a native listener (so the page never scrolls under the picture while you drive),
  // bound to whichever picture element is mounted now.
  useEffect(() => {
    if (!area) return;
    const onWheel = (e: WheelEvent) => {
      if (!now.current.held) return;
      e.preventDefault();
      const c = area.querySelector("canvas");
      if (!c) return;
      const box = c.getBoundingClientRect();
      // A wheel event with no position (some synthetic ones) scrolls the middle of the picture.
      const x = Number.isFinite(e.clientX) ? e.clientX : box.left + box.width / 2;
      const y = Number.isFinite(e.clientY) ? e.clientY : box.top + box.height / 2;
      const p = deskPoint(box, c.width, c.height, x, y);
      if (!p) return;
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      now.current.scroll(p.nx, p.ny, e.deltaX * unit, e.deltaY * unit);
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => { area.removeEventListener("wheel", onWheel); };
  }, [area]);

  useEffect(() => () => { clearTimeout(press.current?.timer); }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const touch = e.pointerType === "touch";
    if (touch) {
      const pz = pinch.current;
      pz.ids.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pz.ids.size >= 2) {
        // A second finger: a pinch zooms and pans the picture; the first finger's press is dropped.
        // A third finger changes nothing.
        clearTimeout(press.current?.timer);
        press.current = undefined;
        if (pz.ids.size === 2) {
          const [a, b] = [...pz.ids.values()];
          pz.from = a && b ? { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, zoom } : undefined;
        }
        return;
      }
    }
    if (!held) return;
    e.currentTarget.focus();
    const button = BUTTONS[e.button];
    if (!button) return;
    const at = pointAt(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p: Press = { id: e.pointerId, touch, button, at, x: e.clientX, y: e.clientY, moved: false, long: false };
    if (touch) p.timer = setTimeout(() => { p.long = true; }, wait("longPress"));
    press.current = p;
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const pz = pinch.current;
    if (e.pointerType === "touch" && pz.ids.has(e.pointerId)) {
      pz.ids.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pz.ids.size >= 2 && pz.from) {
        const [a, b] = [...pz.ids.values()];
        const box = areaRef.current?.getBoundingClientRect();
        if (a && b && box && pz.from.dist > 0) {
          const mid = { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top };
          const from = { x: pz.from.mid.x - box.left, y: pz.from.mid.y - box.top };
          setZoom(pinchZoom(pz.from.zoom, from, mid, Math.hypot(a.x - b.x, a.y - b.y) / pz.from.dist, { width: box.width, height: box.height }));
        }
        return;
      }
    }
    const p = press.current;
    if (!p || p.id !== e.pointerId || p.moved) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) {
      p.moved = true;
      clearTimeout(p.timer);
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const pz = pinch.current;
    pz.ids.delete(e.pointerId);
    if (pz.ids.size < 2) pz.from = undefined;
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = undefined;
    clearTimeout(p.timer);
    if (!held) return;
    const moved = p.moved || Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP;
    if (moved) {
      const end = pointAt(e.clientX, e.clientY, true);
      if (end) input.send({ kind: "drag", nx: p.at.nx, ny: p.at.ny, nx2: end.nx, ny2: end.ny, button: p.button });
      return;
    }
    input.send({ kind: "click", nx: p.at.nx, ny: p.at.ny, button: p.touch && p.long ? "right" : p.button });
  };

  const onPointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    const pz = pinch.current;
    pz.ids.delete(e.pointerId);
    if (pz.ids.size < 2) pz.from = undefined;
    if (press.current?.id === e.pointerId) {
      clearTimeout(press.current.timer);
      press.current = undefined;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!held) return;
    if (MODIFIER_KEYS.has(e.key)) down.current.add(e.key);
    // Every key goes to the computer while you drive, Esc and Tab included; Ctrl+Alt+Shift
    // leaves the picture for Hand back.
    e.stopPropagation();
    if (isLeaveChord(down.current, e)) {
      e.preventDefault();
      down.current.clear();
      handBackRef.current?.focus();
      return;
    }
    if (e.nativeEvent.isComposing) return;
    const ch = typedChar({ key: e.key, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, altGraph: e.getModifierState("AltGraph") });
    if (ch) {
      e.preventDefault();
      input.type(ch);
      return;
    }
    const combo = keyCombo(e);
    if (combo) {
      e.preventDefault();
      input.key(combo);
    }
  };

  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    down.current.delete(e.key);
  };

  let tone: "error" | "wait" | "yours" | undefined;
  let status = "";
  const problem = ctl.error ?? input.error ?? (said?.problem ? said.words : undefined);
  if (problem) {
    tone = "error";
    status = problem;
  } else if (ctl.busy) {
    tone = "wait";
    status = t.controls[ctl.busy];
  } else if (held) {
    tone = "yours";
    status = said?.words ?? t.controls.yours(name);
  } else if (controls === "other") {
    tone = "wait";
    status = t.controls.other;
  } else if (controls === "stranded") {
    tone = "wait";
    status = t.controls.stranded(name);
  }

  const take = (
    <button
      type="button"
      className={s.primary}
      aria-disabled={ctl.busy !== undefined}
      aria-busy={ctl.busy !== undefined && ctl.busy !== "giving"}
      onClick={() => {
        if (ctl.busy) return;
        void ctl.take();
      }}
    >
      {t.controls.take}
    </button>
  );
  const handBack = (primary: boolean) => (
    <button
      ref={handBackRef}
      type="button"
      className={primary ? s.primary : s.quiet}
      aria-busy={ctl.busy === "giving"}
      onClick={() => { void ctl.handBack(); }}
    >
      {t.controls.handBack}
    </button>
  );

  return (
    <>
      <div className={s.wellBox}>
        <m.div
          ref={setWell}
          layoutId={`desk:${botId}`}
          className={s.well}
          style={{ [s.ratio.slice(4, -1)]: String(deskRatio(info)) }}
          data-driving={held}
          transition={reduced(motion.big, reducedMotion)}
        >
          {phone ? (
            <MirrorFeed botId={botId} name={name} sessionId={info?.session_id || undefined} width={width} onFeed={setFeed} />
          ) : (
            <LiveFeed botId={botId} width={width} onFeed={setFeed} />
          )}
          <div
            ref={bindArea}
            className={s.picture}
            data-picture={picture.state}
            data-driving={held}
            data-dim={shown !== undefined}
            {...(held ? { role: "application", "aria-label": t.driving(name), "aria-describedby": hintId, tabIndex: 0 } : {})}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
            onFocus={() => { setFocused(true); }}
            onBlur={() => {
              setFocused(false);
              down.current.clear();
            }}
            onContextMenu={(e) => { e.preventDefault(); }}
          >
            <div className={s.zoom} style={{ transform: `translate(${String(zoom.x)}px, ${String(zoom.y)}px) scale(${String(zoom.scale)})` }}>
              <CanvasSlot portalKey={portalKey} label={t.screen(name)} className={s.slot} />
            </div>
          </div>
          <div className={s.veil}>
            {shown !== undefined && picture.state === "waiting" && <span className={s.veilDot} aria-hidden="true" />}
            <p role="status" className={shown !== undefined ? s.veilWords : s.veilQuiet}>{shown ?? ""}</p>
            {shown !== undefined && retryable && (
              <button type="button" className={s.veilButton} onClick={() => { feed.retry(); }}>
                {t.picture.tryAgain}
              </button>
            )}
          </div>
        </m.div>
      </div>
      <AnimatePresence>
        {appsOpen && (
          <AppsDrawer
            key="apps"
            botId={botId}
            anchor={appsButton}
            onLaunch={(app) => {
              onApps(false);
              void launch(app);
              areaRef.current?.focus();
            }}
            onClose={(how) => {
              onApps(false);
              if (how === "key") areaRef.current?.focus();
            }}
          />
        )}
      </AnimatePresence>
      <div className={s.foot}>
        {/* One live region that stays; only its words change. A new problem nudges (MOTION §3.11). */}
        <p role="status" className={s.status} data-tone={tone ?? "none"}>
          <span key={tone === "error" ? status : "status"} className={s.statusWords}>
            {status}
          </span>
        </p>
        {held && focused && <span className={s.hint}>{t.controls.leave}</span>}
        <span id={hintId} className={s.srOnly}>{held ? t.controls.leave : ""}</span>
        <span className={s.spacer} />
        {controls === "none" && (
          <button type="button" className={s.primary} onClick={() => { void navigate({ to: "/team/$botId", params: { botId } }); }}>
            {t.controls.giveTask(name)}
          </button>
        )}
        {held && (
          <button ref={appsButton} type="button" className={s.toggle} aria-expanded={appsOpen} onClick={() => { onApps(!appsOpen); }}>
            {t.apps.button}
          </button>
        )}
        {held && handBack(true)}
        {controls === "stranded" && handBack(false)}
        {(controls === "free" || controls === "unknown" || controls === "stranded") && take}
      </div>
    </>
  );
}
