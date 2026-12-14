import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { motion as m } from "motion/react";
import { pages } from "../../copy/strings";
import { motion } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { useRunningCount, useTodayCollapsed } from "../../services/chat";
import { useComingUp, useMinuteNow } from "../../services/home";
import { useNeedsYou } from "../../shell/hooks";
import * as s from "./chat.css";

const at = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * The executive's chat only: what needs you (a link to Home's Needs you), the next routine and
 * the work running (left out when nothing runs). It folds to a small "Today" pill, remembered on this device.
 */
export function TodayStrip() {
  const [collapsed, toggle] = useTodayCollapsed();
  const needs = useNeedsYou();
  const running = useRunningCount();
  const now = useMinuteNow();
  const next = useComingUp(now).items[0];
  const t = pages.chat.today;
  return (
    <m.section layout transition={motion.card} aria-label={t.title} className={s.today} data-folded={collapsed}>
      {!collapsed && (
        <m.span layout="position" className={s.todayLine}>
          {needs > 0 && <Link to="/home" className={s.todayNeeds}>{t.needsYou(needs)}</Link>}
          {next && <span>{t.next(at(next.at))}</span>}
          {running > 0 && <span>{t.running(running)}</span>}
        </m.span>
      )}
      <m.button layout="position" type="button" className={s.todayToggle} aria-expanded={!collapsed} aria-label={collapsed ? t.show : t.hide} onClick={toggle}>
        {collapsed && t.title}
        <ChevronDown className={s.chevron} size={tokens.size.glyph} aria-hidden="true" />
      </m.button>
    </m.section>
  );
}
