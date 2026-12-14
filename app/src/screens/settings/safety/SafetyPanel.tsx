/**
 * Settings › Safety (P06, P07): nine sections (the ninth, Vault, is P07's) that open short, one
 * at a time. The panel owns which is open, so a fix in Safety check can open (and focus) the
 * section that fixes it.
 */
import { useCallback, useRef, useState } from "react";
import * as y from "../you/you.css";
import { CheckSection } from "./CheckSection";
import { ModesSection } from "./ModesSection";
import { OksSection } from "./OksSection";
import { RecordSection } from "./RecordSection";
import { RestoreSection } from "./RestoreSection";
import { ReviewerSection } from "./ReviewerSection";
import { RulesSection } from "./RulesSection";
import { SwitchesSection } from "./SwitchesSection";
import { VaultSection } from "../vault/VaultSection";

export function SafetyPanel() {
  const [open, setOpen] = useState<string | undefined>(undefined);
  const ref = useRef<HTMLDivElement>(null);
  const toggle = (row: string) => () => { setOpen((o) => (o === row ? undefined : row)); };
  const goTo = useCallback((row: string) => {
    setOpen(row);
    requestAnimationFrame(() => {
      // Focusing scrolls the section into view.
      ref.current?.querySelector<HTMLElement>(`[data-row='${row}']`)?.focus();
    });
  }, []);
  return (
    <div ref={ref} className={y.sections}>
      <CheckSection open={open === "safetyCheck"} onToggle={toggle("safetyCheck")} goTo={goTo} />
      <VaultSection open={open === "vault"} onToggle={toggle("vault")} />
      <ModesSection open={open === "botPermissions"} onToggle={toggle("botPermissions")} />
      <ReviewerSection open={open === "reviewer"} onToggle={toggle("reviewer")} />
      <RulesSection open={open === "houseRules"} onToggle={toggle("houseRules")} />
      <OksSection open={open === "standingOks"} onToggle={toggle("standingOks")} />
      <SwitchesSection open={open === "offSwitches"} onToggle={toggle("offSwitches")} />
      <RestoreSection open={open === "restorePoints"} onToggle={toggle("restorePoints")} />
      <RecordSection open={open === "record"} onToggle={toggle("record")} />
    </div>
  );
}
