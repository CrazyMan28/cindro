/**
 * Notifications (P01): what Cindro does when it finishes something in the background, on Core
 * (`wake_notify`), shown at once with Undo, put back with Core's words next to it if refused. This
 * device's own switch lives under More.
 */
import { useId, useState } from "react";
import { settings, you as t } from "../../../copy/strings";
import { useCoreSettings } from "../../../services/settings";
import { useSaveSetting, useUndoToast, youWords } from "../../../services/you";
import { Segmented } from "../../../ui/Segmented";
import { Refusal } from "./Refusal";
import { Section } from "./Section";
import * as s from "./you.css";

type Wake = "silent" | "ping" | "always";
const WAKES = (["silent", "ping", "always"] as const).map((id) => ({ id, label: t.wake[id] }));
const isWake = (x: unknown): x is Wake => WAKES.some((w) => w.id === x);

export function NotifySection() {
  const q = useCoreSettings();
  const save = useSaveSetting();
  const undo = useUndoToast();
  const questionId = useId();
  const [chosen, setChosen] = useState<Wake | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const held = q.data?.wake_notify;
  const value = chosen ?? (isWake(held) ? held : undefined);
  const pick = (w: Wake) => {
    const before = value;
    setChosen(w);
    setError(undefined);
    save({ wake_notify: w }).then(
      () => {
        setChosen(undefined);
        if (before) undo(t.wakeSaved(t.wake[w]), () => save({ wake_notify: before }));
      },
      (e: unknown) => {
        setChosen(undefined);
        setError(youWords(e));
      },
    );
  };
  return (
    <Section row="notifications" title={settings.rows.notifications.label} loading={!q.data} onRetry={() => void q.refetch()}>
      <div className={s.field}>
        <span id={questionId} className={s.question}>
          {t.background}
        </span>
        <Segmented<Wake> labelledBy={questionId} variant="chips" commit="explicit" options={WAKES} value={value} onChange={pick} />
        {error && <Refusal text={error} />}
      </div>
    </Section>
  );
}
