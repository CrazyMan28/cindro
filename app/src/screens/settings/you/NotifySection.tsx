/** Notifications (P01): background news on Core (`wake_notify`) and this computer's own switch. */
import { useState } from "react";
import { settings, you as t } from "../../../copy/strings";
import { coreWords } from "../../../services/onboarding";
import { useCoreSettings } from "../../../services/settings";
import { useDesktopNotify, useSaveSetting } from "../../../services/you";
import { Segmented } from "../../../ui/Segmented";
import { Toggle3 } from "../../../ui/Toggle3";
import { Section } from "./Section";
import * as s from "./you.css";

type Wake = "silent" | "ping" | "always";
const WAKES = (["silent", "ping", "always"] as const).map((id) => ({
  id,
  label: t.wake[id],
}));

export function NotifySection() {
  const core = useCoreSettings().data;
  const save = useSaveSetting();
  const [desktop, setDesktop] = useDesktopNotify();
  const [chosen, setChosen] = useState<Wake | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const value = chosen ?? WAKES.find((w) => w.id === core?.wake_notify)?.id;
  return (
    <Section row="notifications" title={settings.rows.notifications.label}>
      <div className={s.field}>
        <span className={s.label}>{t.background}</span>
        <Segmented<Wake>
          label={t.background}
          options={WAKES}
          value={value}
          onChange={(w) => {
            setChosen(w);
            setError(undefined);
            save({ wake_notify: w }).then(
              () => {
                setChosen(undefined);
              },
              (e: unknown) => {
                setChosen(undefined);
                setError(coreWords(e));
              },
            );
          }}
        />
      </div>
      <Toggle3
        label={t.desktopNotify}
        value={desktop ? "on" : "off"}
        onChange={setDesktop}
      />
      {error && (
        <p className={s.refusal} role="status">
          {error}
        </p>
      )}
    </Section>
  );
}
