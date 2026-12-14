/**
 * L01 the Stage: the bot's computer, big, at /team/$botId/task/computer. A quiet bar (Close, the
 * bot's face and name, where the computer runs, More with its limits) over the Computer view.
 * Esc closes it unless you hold the controls (then Esc goes to the computer).
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { stageWords as t } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { useBotName, useBotsById } from "../../services/inbox";
import { locationWords, useDeskInfo, useLinkRole, useTakeover, useViewingLease } from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { ComputerLimits } from "./ComputerLimits";
import { ComputerView } from "./ComputerView";
import * as s from "./stage.css";

export function Stage({ botId }: { botId: string }) {
  const navigate = useNavigate();
  const row = useBotsById().get(botId);
  const name = useBotName()(botId);
  const info = useDeskInfo(botId).data;
  const role = useLinkRole();
  const takeover = useTakeover(botId, role).data;
  const held = takeover?.held_by_you === true;
  const [more, setMore] = useState(false);
  const reducedMotion = useReducedMotion();
  const box = useRef<HTMLElement>(null);
  useViewingLease(botId);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const close = () => {
    void navigate({ to: "/team/$botId", params: { botId } });
  };
  const where = locationWords(name, info);
  const title = t.title(name);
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
        if (e.key !== "Escape" || held) return;
        e.preventDefault();
        if (more) setMore(false);
        else close();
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
          <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color || tokens.botPalette[0]} state={held ? "listening" : "idle"} size={tokens.size.faceRow} botId={botId} />
          <div className={s.titles}>
            <h1 className={s.title}>{title}</h1>
            {where && <p className={s.where}>{where}</p>}
          </div>
        </div>
        <div className={s.barButtons}>
          <button type="button" className={s.more} aria-expanded={more} onClick={() => { setMore((o) => !o); }}>
            {t.more}
          </button>
        </div>
      </header>
      <ComputerView botId={botId} name={name} info={info} takeover={takeover} role={role} />
      {more && <ComputerLimits />}
    </m.section>
  );
}
