import { pages } from "../copy/strings";
import * as s from "./cards.css";

/** A diff the bot made: path, +/− counts and the unified lines. Read-only (actions are S08/P05). */
export function DiffCard({ path, added, removed, lines }: { path: string; added: number; removed: number; lines: readonly string[] }) {
  return (
    <figure className={s.card} aria-label={path} aria-description={pages.chat.diffLabel(path, added, removed)}>
      <figcaption className={s.head}>
        <span className={s.path}>{path}</span>
        <span className={s.added}>+{added}</span>
        <span className={s.removed}>−{removed}</span>
      </figcaption>
      <pre className={s.lines}>
        {lines.map((l, i) => (
          <code key={i} className={s.ln} data-k={l.startsWith("+++") || l.startsWith("---") ? " " : l.slice(0, 1)}>
            {l}
          </code>
        ))}
      </pre>
    </figure>
  );
}
