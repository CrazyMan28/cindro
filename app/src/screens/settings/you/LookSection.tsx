/** Look (P01): theme, detail and motion on `ui.prefs`; every client follows (PrefsSync). */
import { settings, you as t } from "../../../copy/strings";
import {
  usePrefs,
  useSetLook,
  type Detail,
  type Motion,
  type Theme,
} from "../../../services/you";
import { Segmented } from "../../../ui/Segmented";
import { Section } from "./Section";
import * as s from "./you.css";

const THEMES = (["dark", "light", "system"] as const).map((id) => ({
  id,
  label: t.themes[id],
}));
const DETAILS = (["simple", "detailed"] as const).map((id) => ({
  id,
  label: t.details[id],
}));
const MOTIONS = (["full", "reduced"] as const).map((id) => ({
  id,
  label: t.motions[id],
}));

function pick<T extends string>(
  v: unknown,
  opts: readonly { id: T }[],
): T | undefined {
  return opts.find((o) => o.id === v)?.id;
}

export function LookSection() {
  const prefs = usePrefs();
  const { set, error } = useSetLook();
  return (
    <Section row="look" title={settings.rows.look.label}>
      <div className={s.field}>
        <span className={s.label}>{t.theme}</span>
        <Segmented<Theme>
          label={t.theme}
          options={THEMES}
          value={pick(prefs?.theme, THEMES)}
          onChange={(theme) => {
            set({ theme });
          }}
        />
      </div>
      <div className={s.field}>
        <span className={s.label}>{t.detail}</span>
        <Segmented<Detail>
          label={t.detail}
          options={DETAILS}
          value={pick(prefs?.detail, DETAILS)}
          onChange={(detail) => {
            set({ detail });
          }}
        />
      </div>
      <div className={s.field}>
        <span className={s.label}>{t.motion}</span>
        <Segmented<Motion>
          label={t.motion}
          options={MOTIONS}
          value={pick(prefs?.motion, MOTIONS)}
          onChange={(motion) => {
            set({ motion });
          }}
        />
      </div>
      {error && (
        <p className={s.refusal} role="status">
          {error}
        </p>
      )}
    </Section>
  );
}
