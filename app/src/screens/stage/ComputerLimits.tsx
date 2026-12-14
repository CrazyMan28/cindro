/**
 * L01 the computer limits under More: processor, memory and how many bot computers stay awake at
 * once (`desktop.budget.*`). Only a Core server enforces them; elsewhere it says so and offers no
 * controls. A change may wait for your OK (needs_approval) and is biometric on a phone.
 */
import { stageWords as t } from "../../copy/strings";
import { qk } from "../../query/keys";
import { useChange } from "../../services/safety";
import { AWAKE_STEPS, CPU_STEPS, MEMORY_STEPS, useBudget } from "../../services/stage";
import { Segmented } from "../../ui/Segmented";
import { Said } from "../settings/safety/parts";
import * as s from "./stage.css";

const REREAD = [qk.desktopBudget()] as const;
const cpuOptions = CPU_STEPS.map((n) => ({ id: String(n), label: `${String(n)}%` }));
const memoryOptions = MEMORY_STEPS.map((n) => ({ id: String(n), label: t.limits.gb(n) }));
const awakeOptions = AWAKE_STEPS.map((n) => ({ id: String(n), label: String(n) }));

export function ComputerLimits() {
  const budget = useBudget(true).data;
  const change = useChange("desktop.budget.set", REREAD);
  const off = budget?.enforced === false;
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
  if (!budget) {
    return (
      <div className={s.drawer} aria-busy="true">
        <h2 className={s.drawerTitle}>{t.limits.title}</h2>
        <p className={s.drawerLede}>{t.limits.loading}</p>
      </div>
    );
  }
  return (
    <div role="group" aria-label={t.limits.title} className={s.drawer}>
      <h2 className={s.drawerTitle}>{t.limits.title}</h2>
      <p className={s.drawerLede}>{off ? t.limits.notEnforced : t.limits.lede}</p>
      <div className={s.fieldset}>
        <div className={s.choice}>
          <p className={s.choiceName}>{t.limits.cpu}</p>
          <Segmented label={t.limits.cpu} options={cpuOptions} value={value(budget.cpu_percent)} disabled={off || change.busy} onChange={(id) => { set({ cpu_percent: Number(id) }); }} />
        </div>
        <div className={s.choice}>
          <p className={s.choiceName}>{t.limits.memory}</p>
          <Segmented label={t.limits.memory} options={memoryOptions} value={value(budget.memory_mib)} disabled={off || change.busy} onChange={(id) => { set({ memory_mib: Number(id) }); }} />
        </div>
        <div className={s.choice}>
          <p className={s.choiceName}>{t.limits.awake}</p>
          <Segmented label={t.limits.awake} options={awakeOptions} value={value(budget.active_cap)} disabled={off || change.busy} onChange={(id) => { set({ active_cap: Number(id) }); }} />
        </div>
      </div>
      <Said outcome={change.outcome} onAgain={change.again} />
    </div>
  );
}
