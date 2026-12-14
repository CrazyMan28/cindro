/**
 * Look (P01): the theme on `ui.prefs`; every client follows (PrefsSync). The switch is revealed
 * from the segment you pressed (themeSwitch). Detail and Motion are rarer: they live under More.
 */
import { useId } from "react";
import { settings, you as t } from "../../../copy/strings";
import { noteThemeOrigin } from "../../../design/themeSwitch";
import { useDeviceDark, usePrefsQuery, useSetLook, type Theme } from "../../../services/you";
import { Segmented } from "../../../ui/Segmented";
import { Refusal } from "./Refusal";
import { Section } from "./Section";
import * as s from "./you.css";

const THEMES = (["dark", "light", "system"] as const).map((id) => ({ id, label: t.themes[id] }));

export function LookSection() {
  const q = usePrefsQuery();
  const prefs = q.data;
  const { set, error } = useSetLook();
  const id = useId();
  const deviceDark = useDeviceDark();
  return (
    <Section row="look" title={settings.rows.look.label} loading={!prefs} onRetry={() => void q.refetch()} lines={1}>
      <div
        className={s.field}
        onPointerDownCapture={(e) => {
          noteThemeOrigin(e.clientX, e.clientY);
        }}
      >
        <span id={id} className={s.label}>
          {t.theme}
        </span>
        <Segmented<Theme>
          labelledBy={id}
          options={THEMES}
          value={THEMES.find((o) => o.id === prefs?.theme)?.id}
          onChange={(theme) => {
            set({ theme });
          }}
        />
        {prefs?.theme === "system" && <p className={s.note}>{t.deviceTheme(deviceDark)}</p>}
        {error && <Refusal text={error} />}
      </div>
    </Section>
  );
}
