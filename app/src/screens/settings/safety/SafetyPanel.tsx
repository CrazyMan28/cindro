/**
 * Settings › Safety (P06, P07): problems first (the Safety check, a needs-you strip only when
 * something needs a look), then the step ladder, always open, then Standing OKs, Restore points
 * and P07's Vault. The rarer sections (Safety reviewer, House rules, Off switches, Activity record)
 * and Account access wait under More, so about ten things are there to touch with nothing open
 * (BRIEF §5).
 *
 * The panel owns which section is open, so a fix can open (and focus) the section that fixes it,
 * More first when it is in there; a search that lands on one opens it the same way.
 */
import { type ReactNode, useCallback, useRef, useState } from "react";
import { safety as copy } from "../../../copy/strings";
import * as c from "../connected/connected.css";
import * as y from "../you/you.css";
import { CheckSection } from "./CheckSection";
import { ModesSection } from "./ModesSection";
import { OksSection } from "./OksSection";
import { RecordSection } from "./RecordSection";
import { RestoreSection } from "./RestoreSection";
import { ReviewerSection } from "./ReviewerSection";
import { RulesSection } from "./RulesSection";
import { SwitchesSection } from "./SwitchesSection";
import * as s from "./safety.css";
import { VaultSection } from "../vault/VaultSection";

/** The sections that open in place. */
const FOLDS: ReadonlySet<string> = new Set(["reviewer", "houseRules", "standingOks", "offSwitches", "restorePoints", "vault", "record"]);
/** What waits under More. */
const IN_MORE: ReadonlySet<string> = new Set(["reviewer", "houseRules", "offSwitches", "record", "accountAccess"]);

export function SafetyPanel({ more, focusRow }: { more?: ReactNode; focusRow?: string | undefined }) {
  const [open, setOpen] = useState<string | undefined>(() => (focusRow && FOLDS.has(focusRow) ? focusRow : undefined));
  const [moreOpen, setMoreOpen] = useState(() => focusRow !== undefined && IN_MORE.has(focusRow));
  const ref = useRef<HTMLDivElement>(null);
  const toggle = (row: string) => () => { setOpen((o) => (o === row ? undefined : row)); };
  const goTo = useCallback((row: string) => {
    if (IN_MORE.has(row)) setMoreOpen(true);
    if (FOLDS.has(row)) setOpen(row);
    requestAnimationFrame(() => {
      // Focusing scrolls the section into view; its ring shows where the fix went.
      ref.current?.querySelector<HTMLElement>(`[data-row='${row}']`)?.focus();
    });
  }, []);
  return (
    <div ref={ref} className={y.sections}>
      <CheckSection goTo={goTo} />
      <ModesSection goTo={goTo} />
      <OksSection open={open === "standingOks"} onToggle={toggle("standingOks")} />
      <RestoreSection open={open === "restorePoints"} onToggle={toggle("restorePoints")} />
      {/* P07: the Vault, between the main sections and More. */}
      <VaultSection open={open === "vault"} onToggle={toggle("vault")} />
      <div className={s.more}>
        <button type="button" className={c.quiet} aria-expanded={moreOpen} onClick={() => { setMoreOpen((x) => !x); }}>
          {copy.more}
        </button>
        {moreOpen && (
          <div className={y.sections}>
            <ReviewerSection open={open === "reviewer"} onToggle={toggle("reviewer")} />
            <RulesSection open={open === "houseRules"} onToggle={toggle("houseRules")} />
            <SwitchesSection open={open === "offSwitches"} onToggle={toggle("offSwitches")} />
            <RecordSection open={open === "record"} onToggle={toggle("record")} />
            {more}
          </div>
        )}
      </div>
    </div>
  );
}
