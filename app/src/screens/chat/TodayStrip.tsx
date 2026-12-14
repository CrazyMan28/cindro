import { pages } from "../../copy/strings";
import { useRunningCount, useTodayCollapsed } from "../../services/chat";
import { useComingUp, useMinuteNow } from "../../services/home";
import { useNeedsYou } from "../../shell/hooks";
import * as s from "./chat.css";

const at = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The executive's chat only: what needs you, the next routine and the work running (left out when nothing runs). */
export function TodayStrip() {
  const [collapsed, toggle] = useTodayCollapsed();
  const needs = useNeedsYou();
  const running = useRunningCount();
  const now = useMinuteNow();
  const next = useComingUp(now).items[0];
  const t = pages.chat.today;
  return (
    <section aria-label={t.title} className={s.today}>
      {!collapsed && (
        <span className={s.todayLine}>
          {needs > 0 && <span className={s.todayNeeds}>{t.needsYou(needs)}</span>}
          {next && <span>{t.next(at(next.at))}</span>}
          {running > 0 && <span>{t.running(running)}</span>}
        </span>
      )}
      <button type="button" className={s.todayToggle} aria-expanded={!collapsed} onClick={toggle}>
        {collapsed ? t.show : t.hide}
      </button>
    </section>
  );
}
