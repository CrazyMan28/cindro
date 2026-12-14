import { pages } from "../copy/strings";
import * as s from "./cards.css";

/**
 * A diff the bot made: path, +/− counts and the unified lines. Read-only (actions are S08/P05).
 * A long path shortens its folder, never the file name.
 */
export function DiffCard({ path, added, removed, lines }: { path: string; added: number; removed: number; lines: readonly string[] }) {
  const cut = path.lastIndexOf("/") + 1;
  return (
    <figure className={s.card} data-wide="" aria-label={path} aria-description={pages.chat.diffLabel(path, added, removed)}>
      <figcaption className={s.head} title={path}>
        <span className={s.path}>
          {cut > 0 && <span className={s.dir} data-part="dir">{path.slice(0, cut)}</span>}
          <span className={s.base} data-part="base">{path.slice(cut)}</span>
        </span>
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
