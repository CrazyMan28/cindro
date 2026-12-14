/**
 * L01 the apps drawer: the computer's apps by name; choosing one opens it (by id). It rises from
 * the Apps button (MOTION §3.6) and closes on Esc, a press outside, or a launch; focus goes back
 * to the picture.
 */
import { motion as m } from "motion/react";
import { useEffect, useRef, type RefObject } from "react";
import { stageWords as t } from "../../copy/strings";
import { growFrom, motion, reduced } from "../../design/motion";
import { appRow, useDeskApps } from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Skeleton } from "../../ui/Skeleton";
import { useOutsidePress } from "./outside";
import * as s from "./stage.css";

export function AppsDrawer({
  botId,
  anchor,
  onLaunch,
  onClose,
}: {
  botId: string;
  anchor: RefObject<HTMLElement | null>;
  onLaunch: (app: { id: string; name: string }) => void;
  onClose: (how: "key" | "outside") => void;
}) {
  const q = useDeskApps(botId, true);
  const apps = (q.data?.apps ?? []).map(appRow);
  const box = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  useOutsidePress(box, anchor, () => { onClose("outside"); });
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <m.div
      ref={box}
      role="dialog"
      aria-label={t.apps.title}
      className={s.drawer}
      tabIndex={-1}
      initial={growFrom}
      animate={{ opacity: 1, scale: 1 }}
      exit={growFrom}
      transition={reduced(motion.card, reducedMotion)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose("key");
      }}
    >
      <h2 className={s.drawerTitle}>{t.apps.title}</h2>
      {q.isError ? (
        <div className={s.drawerProblem}>
          <p className={s.drawerLede}>{t.apps.failed}</p>
          <button type="button" className={s.quiet} onClick={() => { void q.refetch(); }}>
            {t.apps.tryAgain}
          </button>
        </div>
      ) : (
        <Skeleton loading={!q.data} onRetry={() => { void q.refetch(); }} lines={3}>
          {apps.length === 0 ? (
            <p className={s.drawerLede}>{t.apps.empty}</p>
          ) : (
            <ul className={s.appList}>
              {apps.map((a) => (
                <li key={a.id}>
                  <button type="button" className={s.app} onClick={() => { onLaunch(a); }}>
                    <span className={s.appName}>{a.name}</span>
                    {a.comment && <span className={s.appWords}>{a.comment}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Skeleton>
      )}
    </m.div>
  );
}
