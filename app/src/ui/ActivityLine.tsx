/**
 * The bot's one activity line (S07, FEATURES P.activity-status-line), as `formatActivity` wrote
 * it ("Reading CI logs · 0:12"). Amber when it is a question for you. The words and the timer are
 * drawn apart, so a line too long for its place loses words, never the time. A screen reader
 * hears the line once, whole; or, when `spoken` is given, only `spoken` (so a live region doesn't
 * announce every second).
 */
import * as s from "./ui.css";

/** "<words> · m:ss": the timer `activity.timed` and `stillWorking` end a line with. */
const TIMED = /^([\s\S]*) (· \d+:\d\d)$/;

export function ActivityLine({ text, needsYou = false, spoken }: { text: string; needsYou?: boolean; spoken?: string }) {
  if (!text) return null;
  const m = TIMED.exec(text);
  const words = m?.[1] ?? text;
  const time = m?.[2];
  return (
    <span className={s.activityLine} data-needs={needsYou ? "true" : undefined}>
      <span aria-hidden="true" className={s.activityWords} data-part="words">{words}</span>
      {/* A space for the text (a flex container draws none; its gap spaces the parts). */}
      {time !== undefined && " "}
      {time !== undefined && <span aria-hidden="true" className={s.activityTime} data-part="time">{time}</span>}
      <span className={s.srOnly}>{spoken ?? text}</span>
    </span>
  );
}
