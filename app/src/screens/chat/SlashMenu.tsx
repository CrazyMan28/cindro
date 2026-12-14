/**
 * The `/` menu (S05): a listbox the composer's field controls (`aria-activedescendant`), grouped
 * Commands · Skills · Agents · Bots · Brains. Arrows move (the highlight stays in view), Enter or
 * a tap picks, Esc closes. It rises from the composer (MOTION §2 `card`; a fade when reduced).
 */
import { motion as m } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { useReducedMotion } from "../../shell/useReducedMotion";
import * as s from "./chat.css";
import { slashOptionId, type SlashGroup, type SlashItem } from "../../services/slash";

const glyph = (d: ReactNode) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

/** A small icon per group, for scanning a long list. */
function groupIcon(name: string): ReactNode {
  const t = pages.chat.slash;
  switch (name) {
    case t.commands:
      return glyph(<path d="m5 8 4 4-4 4M12 16h7" />);
    case t.skills:
      return glyph(<path d="M12 3.5 13.9 9a2 2 0 0 0 1.2 1.2l5.4 1.8-5.4 1.8a2 2 0 0 0-1.2 1.2L12 20.5 10.1 15a2 2 0 0 0-1.2-1.2L3.5 12l5.4-1.8A2 2 0 0 0 10.1 9z" />);
    case t.agents:
      return glyph(<><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>);
    case t.bots:
      return glyph(<><rect x="4.5" y="7" width="15" height="11" rx="4" /><path d="M12 3.5V7M9.5 12.5h.01M14.5 12.5h.01" /></>);
    default:
      return glyph(<><rect x="6" y="6" width="12" height="12" rx="2.5" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" /></>);
  }
}

export function SlashMenu({
  id,
  groups,
  active,
  filter,
  onPick,
}: {
  id: string;
  groups: readonly SlashGroup[];
  /** The key of the highlighted item. */
  active: string | undefined;
  filter: string;
  onPick: (item: SlashItem) => void;
}) {
  const t = pages.chat.slash;
  const calm = useReducedMotion();
  // Keep the highlighted row in view as the arrows move it past the card's edge.
  useEffect(() => {
    if (active === undefined) return;
    document.getElementById(slashOptionId(id, active))?.scrollIntoView({ block: "nearest" });
  }, [active, id]);
  return (
    <m.div
      className={s.slash}
      data-part="slash"
      initial={calm ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
      animate={calm ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      exit={calm ? { opacity: 0, transition: motion.fade } : { opacity: 0, y: 8, scale: 0.98, transition: motion.tap }}
      transition={reduced(motion.card, calm)}
    >
      {groups.length === 0 && <p role="status" className={s.slashEmpty}>{t.none(filter)}</p>}
      <div id={id} role="listbox" aria-label={t.label}>
        {groups.map((g) => (
          <ul key={g.name} role="group" aria-label={g.name} className={s.slashGroup}>
            <li role="presentation" className={s.slashLabel} aria-hidden="true">
              {groupIcon(g.name)}
              {g.name}
            </li>
            {g.items.map((it) => (
              <li
                key={it.key}
                id={slashOptionId(id, it.key)}
                role="option"
                aria-selected={it.key === active}
                className={s.slashItem}
                // Keep focus in the field: a mouse press must not blur it before the click.
                onMouseDown={(e) => { e.preventDefault(); }}
                onClick={() => { onPick(it); }}
              >
                <span className={s.slashName}>{it.label}</span>
                {it.about && <span className={s.slashDesc}>{it.about}</span>}
              </li>
            ))}
          </ul>
        ))}
      </div>
    </m.div>
  );
}
