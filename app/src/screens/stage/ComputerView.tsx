/**
 * L01 the Computer view: the bot's live picture on the glass (the same canvas the peek showed),
 * what it says while it isn't live, and the controls. While you hold them the picture is an
 * application: pointer, wheel, keys and touch go to the computer (PLAN L01 Input).
 */
import { motion as m } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { stageWords as t } from "../../copy/strings";
import { motion, reduced, wait } from "../../design/motion";
import type { DeskInfo, Takeover } from "../../protocol/contractA/methods/desktop";
import type { LinkRole } from "../../protocol/link/CoreLink";
import type { DesktopFramesState } from "../../services/desktopFrames";
import { useDesktopFrames } from "../../services/desktopFrames";
import {
  deskPoint,
  keyCombo,
  liveWidth,
  pictureWords,
  portalKeyFor,
  typedChar,
  useControls,
  useDeskInput,
  useLaunchApp,
  useMirrorFrames,
} from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { CanvasSlot } from "../../ui/CanvasPortal";
import { AppsDrawer } from "./AppsDrawer";
import * as s from "./stage.css";

type Button = "left" | "right" | "middle";
const BUTTONS: Record<number, Button> = { 0: "left", 1: "middle", 2: "right" };
/** A press that moves no more than this (CSS px) is a click, not a drag (PLAN L01). */
const SLOP = 6;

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

function LiveFeed({ botId, width, children }: { botId: string; width: number; children: (st: DesktopFramesState) => ReactNode }) {
  const st = useDesktopFrames(portalKeyFor(botId), { botId }, { width, mode: "live" });
  return children(st);
}

function MirrorFeed({ botId, name, sessionId, width, children }: { botId: string; name: string; sessionId: string | undefined; width: number; children: (st: DesktopFramesState) => ReactNode }) {
  const st = useMirrorFrames(portalKeyFor(botId), sessionId, width, t.watchReason(name));
  return children(st);
}

export function ComputerView({ botId, name, info, takeover, role }: { botId: string; name: string; info: DeskInfo | undefined; takeover: Takeover | undefined; role: LinkRole | undefined }) {
  const [well, setWell] = useState<HTMLDivElement | null>(null);
  const cssWidth = useWellWidth(well);
  const width = liveWidth(cssWidth, window.devicePixelRatio || 1);
  const held = takeover?.held_by_you === true;
  const someoneElse = takeover?.user_control === true && !held;
  const controls = useControls(botId, held);
  const input = useDeskInput(botId, held);
  const { launch, said } = useLaunchApp(botId);
  const [appsWanted, setAppsWanted] = useState(false);
  const appsOpen = appsWanted && held;
  const [hadPicture, setHadPicture] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const press = useRef<Press | undefined>(undefined);
  const pinch = useRef<{ ids: Map<number, { x: number; y: number }>; from?: number | undefined; base: number }>({ ids: new Map(), base: 1 });
  const [zoom, setZoom] = useState(1);
  const reducedMotion = useReducedMotion();

  const now = useRef({ held, scroll: input.scroll });
  useEffect(() => {
    now.current = { held, scroll: input.scroll };
  }, [held, input.scroll]);

  // While you drive, keys go to the computer: the picture takes the focus.
  useEffect(() => {
    if (held) area.current?.focus();
  }, [held]);

  const canvas = () => area.current?.querySelector("canvas") ?? null;
  const pointAt = (x: number, y: number, clamp = false) => {
    const c = canvas();
    if (!c) return null;
    return deskPoint(c.getBoundingClientRect(), c.width, c.height, x, y, clamp);
  };

  // The wheel: a native listener, so the page never scrolls under the picture while you drive.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!now.current.held) return;
      e.preventDefault();
      const c = el.querySelector("canvas");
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
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); };
  }, []);

  useEffect(() => () => { clearTimeout(press.current?.timer); }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const touch = e.pointerType === "touch";
    if (touch) {
      const pz = pinch.current;
      pz.ids.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pz.ids.size === 2) {
        // A second finger: a pinch zooms the picture, and the first finger's press is dropped.
        clearTimeout(press.current?.timer);
        press.current = undefined;
        const [a, b] = [...pz.ids.values()];
        pz.from = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : undefined;
        pz.base = zoom;
        return;
      }
    }
    if (!held) return;
    const at = pointAt(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p: Press = { id: e.pointerId, touch, button: BUTTONS[e.button] ?? "left", at, x: e.clientX, y: e.clientY, moved: false, long: false };
    if (touch) p.timer = setTimeout(() => { p.long = true; }, wait("longPress"));
    press.current = p;
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const pz = pinch.current;
    if (e.pointerType === "touch" && pz.ids.has(e.pointerId)) {
      pz.ids.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pz.ids.size === 2 && pz.from) {
        const [a, b] = [...pz.ids.values()];
        if (a && b) setZoom(Math.min(3, Math.max(1, (pz.base * Math.hypot(a.x - b.x, a.y - b.y)) / pz.from)));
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
    pinch.current.ids.delete(e.pointerId);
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
    pinch.current.ids.delete(e.pointerId);
    if (press.current?.id === e.pointerId) {
      clearTimeout(press.current.timer);
      press.current = undefined;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!held) return;
    // Every key goes to the computer while you drive, Esc included (Close is a click away).
    e.stopPropagation();
    const ch = typedChar(e);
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

  const picture = (st: DesktopFramesState) => {
    if (st.state === "live" && !hadPicture) setHadPicture(true);
    const words = pictureWords(name, st, hadPicture || st.state === "live");
    return (
      <div
        ref={area}
        className={s.picture}
        data-picture={st.state}
        data-driving={held}
        {...(held ? { role: "application", "aria-label": t.driving(name), tabIndex: 0 } : {})}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => { e.preventDefault(); }}
      >
        <div className={s.zoom} style={{ transform: `scale(${String(zoom)})` }}>
          <CanvasSlot portalKey={portalKeyFor(botId)} label={t.screen(name)} className={s.slot} />
        </div>
        {words && (
          <m.div className={s.veil} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={reduced(motion.fade, reducedMotion)}>
            {st.state === "waiting" && <span className={s.veilDot} aria-hidden="true" />}
            <p role="status">{words}</p>
          </m.div>
        )}
      </div>
    );
  };

  const phone = role === "phone";
  let status: ReactNode = null;
  const problem = controls.error ?? input.error;
  if (problem) status = <p className={s.statusError} role="alert">{problem}</p>;
  else if (controls.busy) status = <p className={s.statusWait} role="status">{t.controls[controls.busy]}</p>;
  else if (held) status = <p className={s.statusYours} role="status">{said ?? t.controls.yours(name)}</p>;
  else if (someoneElse) status = <p className={s.statusWait} role="status">{t.controls.other}</p>;

  return (
    <>
      <m.div ref={setWell} layoutId={`desk:${botId}`} className={s.well} data-driving={held} transition={reduced(motion.card, reducedMotion)}>
        {phone ? (
          <MirrorFeed botId={botId} name={name} sessionId={info?.session_id} width={width}>{picture}</MirrorFeed>
        ) : (
          <LiveFeed botId={botId} width={width}>{picture}</LiveFeed>
        )}
        {appsOpen && (
          <AppsDrawer
            botId={botId}
            onLaunch={(app) => {
              setAppsWanted(false);
              void launch(app);
              area.current?.focus();
            }}
            onClose={() => { setAppsWanted(false); }}
          />
        )}
      </m.div>
      <div className={s.foot}>
        {status}
        <span className={s.spacer} />
        {held && (
          <button type="button" className={s.quiet} aria-expanded={appsOpen} onClick={() => { setAppsWanted((o) => !o); }}>
            {t.apps.button}
          </button>
        )}
        {held ? (
          <button type="button" className={s.quiet} aria-busy={controls.busy === "giving"} onClick={() => { void controls.handBack(); }}>
            {t.controls.handBack}
          </button>
        ) : (
          <button
            type="button"
            className={s.primary}
            aria-disabled={someoneElse || controls.busy !== undefined}
            aria-busy={controls.busy !== undefined}
            onClick={() => {
              if (someoneElse || controls.busy) return;
              void controls.take();
            }}
          >
            {t.controls.take}
          </button>
        )}
      </div>
    </>
  );
}
