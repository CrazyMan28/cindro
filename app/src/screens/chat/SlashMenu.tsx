/**
 * The `/` menu (S05): a listbox the composer's field controls (`aria-activedescendant`), grouped
 * Commands · Skills · Agents · Bots · Brains. Arrows move, Enter or a tap picks, Esc closes.
 */
import { pages } from "../../copy/strings";
import * as s from "./chat.css";
import { slashOptionId, type SlashGroup, type SlashItem } from "../../services/slash";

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
  return (
    <div className={s.slash}>
      {groups.length === 0 && <p role="status" className={s.slashEmpty}>{t.none(filter)}</p>}
      <div id={id} role="listbox" aria-label={t.label}>
        {groups.map((g) => (
          <ul key={g.name} role="group" aria-label={g.name} className={s.slashGroup}>
            <li role="presentation" className={s.slashLabel} aria-hidden="true">{g.name}</li>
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
    </div>
  );
}
