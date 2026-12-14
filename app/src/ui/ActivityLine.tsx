/**
 * The bot's one activity line (S07, FEATURES P.activity-status-line), as `formatActivity` wrote
 * it ("Reading CI logs · 0:12"). Amber when it is a question for you. When `spoken` is given, the
 * ticking words are hidden from screen readers and only `spoken` is read, so a live region does
 * not announce every second.
 */
import * as s from "./ui.css";

export function ActivityLine({ text, needsYou = false, spoken }: { text: string; needsYou?: boolean; spoken?: string }) {
  if (!text) return null;
  if (spoken === undefined) return <span className={s.activityLine} data-needs={needsYou ? "true" : undefined}>{text}</span>;
  return (
    <span className={s.activityLine} data-needs={needsYou ? "true" : undefined}>
      <span aria-hidden="true">{text}</span>
      <span className={s.srOnly}>{spoken}</span>
    </span>
  );
}
