/**
 * The Stage (L01, tabs L02): the bot's computer, code and browser, big, at
 * /team/$botId/task/$kind. A quiet bar (Close, the bot's face and name, where its computer runs,
 * the Computer · Code · Browser tabs, More with the computer's limits) over the view. The Stage
 * holds the controls, so they stay yours while you switch tabs and are handed back when it closes.
 * Close (or Esc) goes back where you came from, or to the bot's page when the Stage was opened from
 * a link. Esc closes More first, even while you drive; Esc on the Computer tab while you hold the
 * controls goes to the computer; Esc in a box with words in it only leaves the box (the words
 * stay), so a second Esc closes.
 */
import { useNavigate, useRouter } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { stageWords as t } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { useCodeWaiting } from "../../services/code";
import { useBotName, useBotsById } from "../../services/inbox";
import { locationWords, useControls, useDeskInfo, useLinkRole, useTakeover, useViewingLease } from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { BrowserView } from "./BrowserView";
import { CodeView } from "./CodeView";
import { ComputerLimits } from "./ComputerLimits";
import { ComputerView } from "./ComputerView";
import { ControlsButton } from "./ControlsButton";
import * as s from "./stage.css";

export type StageKind = "computer" | "code" | "browser";
const KINDS: readonly StageKind[] = ["computer", "code", "browser"];

export function Stage({ botId, kind = "computer" }: { botId: string; kind?: StageKind }) {
  const navigate = useNavigate();
  const router = useRouter();
  const row = useBotsById().get(botId);
  const name = useBotName()(botId);
  const role = useLinkRole();
  const info = useDeskInfo(botId, role).data;
  const takeoverQuery = useTakeover(botId, role);
  const takeover = takeoverQuery.data;
  const held = takeover?.held_by_you === true;
  const controls = useControls(botId, held);
  const waiting = useCodeWaiting(botId);
  const [more, setMore] = useState(false);
  const [apps, setApps] = useState(false);
  const reducedMotion = useReducedMotion();
  const box = useRef<HTMLElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const handBack = useRef<HTMLButtonElement | null>(null);
  useViewingLease(botId, kind === "computer");
  useEffect(() => {
    // The Stage takes the focus for its keys, unless the picture already has it (you drive).
    const el = box.current;
    if (el && !el.contains(document.activeElement)) el.focus();
  }, []);
  const close = () => {
    if (router.history.canGoBack()) router.history.back();
    else void navigate({ to: "/team/$botId", params: { botId } });
  };
  const closeMore = (focus: boolean) => {
    setMore(false);
    if (focus) moreButton.current?.focus();
  };
  const show = (k: StageKind) => {
    if (k === kind) return;
    setMore(false);
    void navigate({ to: "/team/$botId/task/$kind", params: { botId, kind: k }, replace: true });
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = KINDS[(KINDS.indexOf(kind) + step + KINDS.length) % KINDS.length] ?? kind;
    show(next);
    document.getElementById(`stage-tab-${next}`)?.focus();
  };
  const where = locationWords(name, info);
  const title = kind === "computer" ? t.title(name) : t.kindTitle[kind](name);
  return (
    <m.section
      ref={box}
      aria-label={title}
      className={s.stage}
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reduced(motion.fade, reducedMotion)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        if (more) {
          e.preventDefault();
          closeMore(true);
          return;
        }
        if (held && kind === "computer") return;
        e.preventDefault();
        const field = e.target;
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== "") {
          box.current?.focus();
          return;
        }
        close();
      }}
    >
      <header className={s.bar}>
        <button type="button" className={s.close} onClick={close}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          {t.close}
        </button>
        <div className={s.who}>
          <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color || tokens.botPalette[0]} state={waiting ? "approval" : held ? "listening" : "idle"} size={tokens.size.faceRow} botId={botId} />
          <div className={s.titles}>
            <h1 className={s.title}>{title}</h1>
            {where && <p className={s.where}>{where}</p>}
          </div>
        </div>
        <div role="tablist" aria-label={t.tabs.label(name)} className={s.kinds}>
          {KINDS.map((k) => (
            <button
              key={k}
              id={`stage-tab-${k}`}
              type="button"
              role="tab"
              aria-selected={k === kind}
              tabIndex={k === kind ? 0 : -1}
              className={s.kind}
              onClick={() => { show(k); }}
              onKeyDown={onTabKey}
            >
              {k === kind && <m.span layoutId={`stage-kind:${botId}`} className={s.kindPill} transition={reduced(motion.card, reducedMotion)} aria-hidden="true" />}
              <span className={s.kindWord}>{t.tabs[k]}</span>
            </button>
          ))}
        </div>
        {kind === "computer" && (
          <div className={s.barButtons}>
            <button ref={moreButton} type="button" className={s.toggle} aria-expanded={more} onClick={() => { setMore((o) => !o); }}>
              {t.more}
            </button>
          </div>
        )}
        {kind === "code" && held && (
          <div className={s.barButtons}>
            <span className={s.heldChip}>{t.controls.yours(name)}</span>
            <ControlsButton held someoneElse={false} controls={controls} />
          </div>
        )}
      </header>
      {kind === "computer" && (
        <ComputerView
          botId={botId}
          name={name}
          info={info}
          takeover={takeover}
          takeoverError={takeoverQuery.error}
          role={role}
          apps={apps}
          onApps={setApps}
          handBackRef={handBack}
          ctl={controls}
        />
      )}
      {kind === "code" && <CodeView botId={botId} name={name} />}
      {kind === "browser" && <BrowserView botId={botId} name={name} takeover={takeover} controls={controls} />}
      <AnimatePresence>{more && kind === "computer" && <ComputerLimits key="limits" opener={moreButton} onClose={() => { closeMore(false); }} />}</AnimatePresence>
    </m.section>
  );
}
