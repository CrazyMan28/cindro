/**
 * L01 the computer limits under More: processor, memory and how many bot computers stay awake at
 * once (`desktop.budget.*`). Only a Core server enforces them; elsewhere it says so and shows the
 * values as words, with no controls. A change is biometric on a phone (its prompt says what it
 * is for). It drops from More (MOTION §3.6) and closes on Esc or a press outside.
 */
import { motion as m } from "motion/react";
import { useRef, type RefObject } from "react";
import { stageWords as t } from "../../copy/strings";
import { growFrom, motion, reduced } from "../../design/motion";
import { qk } from "../../query/keys";
import { useChange } from "../../services/safety";
import { AWAKE_STEPS, CPU_STEPS, MEMORY_STEPS, useBudget } from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Segmented } from "../../ui/Segmented";
import { Skeleton } from "../../ui/Skeleton";
import { Said } from "../settings/safety/parts";
import { useOutsidePress } from "./outside";
import * as s from "./stage.css";

const REREAD = [qk.desktopBudget()] as const;
const CHANGE = { reason: t.limits.reason } as const;
const cpuOptions = CPU_STEPS.map((n) => ({ id: String(n), label: t.limits.percent(n) }));
const memoryOptions = MEMORY_STEPS.map((n) => ({ id: String(n), label: t.limits.gb(n) }));
const awakeOptions = AWAKE_STEPS.map((n) => ({ id: String(n), label: String(n) }));

export function ComputerLimits({ opener, onClose }: { opener: RefObject<HTMLElement | null>; onClose: () => void }) {
  const q = useBudget(true);
  const budget = q.data;
  const change = useChange("desktop.budget.set", REREAD, undefined, CHANGE);
  const box = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  useOutsidePress(box, opener, onClose);
  const set = (over: { cpu_percent?: number; memory_mib?: number; active_cap?: number }) => {
    if (!budget) return;
    const cap = over.active_cap ?? budget.active_cap;
    void change.run({
      cpu_percent: over.cpu_percent ?? budget.cpu_percent,
      memory_mib: over.memory_mib ?? budget.memory_mib,
      ...(cap >= 1 ? { active_cap: cap } : {}),
    });
  };
  const value = (n: number | undefined) => (n === undefined ? undefined : String(n));
  return (
    <m.div
      ref={box}
      role="group"
      aria-label={t.limits.title}
      className={s.limits}
      initial={growFrom}
      animate={{ opacity: 1, scale: 1 }}
      exit={growFrom}
      transition={reduced(motion.card, reducedMotion)}
    >
      <h2 className={s.drawerTitle}>{t.limits.title}</h2>
      <Skeleton loading={!budget} onRetry={() => { void q.refetch(); }} lines={3}>
        {budget && !budget.enforced && (
          <>
            <p className={s.drawerLede}>{t.limits.notEnforced}</p>
            <p className={s.choiceName}>{t.limits.summary(budget.cpu_percent, budget.memory_mib, budget.active_cap)}</p>
          </>
        )}
        {budget?.enforced && (
          <>
            <p className={s.drawerLede}>{t.limits.lede}</p>
            <div className={s.fieldset}>
              <div className={s.choice}>
                <p className={s.choiceName}>{t.limits.cpu}</p>
                <Segmented label={t.limits.cpu} options={cpuOptions} value={value(budget.cpu_percent)} disabled={change.busy} onChange={(id) => { set({ cpu_percent: Number(id) }); }} />
              </div>
              <div className={s.choice}>
                <p className={s.choiceName}>{t.limits.memory}</p>
                <Segmented label={t.limits.memory} options={memoryOptions} value={value(budget.memory_mib)} disabled={change.busy} onChange={(id) => { set({ memory_mib: Number(id) }); }} />
              </div>
              <div className={s.choice}>
                <p className={s.choiceName}>{t.limits.awake}</p>
                <Segmented label={t.limits.awake} options={awakeOptions} value={value(budget.active_cap)} disabled={change.busy} onChange={(id) => { set({ active_cap: Number(id) }); }} />
              </div>
            </div>
            <Said outcome={change.outcome} onAgain={change.again} />
          </>
        )}
      </Skeleton>
    </m.div>
  );
}
