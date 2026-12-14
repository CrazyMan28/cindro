/**
 * "More about you" (P01, BRIEF §2.4): the rarer things, folded until asked for. Detail and Motion
 * (`ui.prefs`, every client follows) and this device's own notifications switch.
 */
import { useId } from "react";
import { you as t } from "../../../copy/strings";
import { useDesktopNotify, usePrefs, useSetLook, type Detail, type Motion } from "../../../services/you";
import { Segmented } from "../../../ui/Segmented";
import { Toggle3 } from "../../../ui/Toggle3";
import { Refusal } from "./Refusal";
import * as s from "./you.css";

const DETAILS = (["simple", "detailed"] as const).map((id) => ({ id, label: t.details[id] }));
const MOTIONS = (["full", "reduced"] as const).map((id) => ({ id, label: t.motions[id] }));

export function MoreSection({ id }: { id: string }) {
  const prefs = usePrefs();
  const { set, error } = useSetLook();
  const [desktop, setDesktop] = useDesktopNotify();
  const ids = { title: useId(), detail: useId(), motion: useId() };
  return (
    <section id={id} className={s.section} aria-labelledby={ids.title}>
      <h4 id={ids.title} className={s.heading}>
        {t.more}
      </h4>
      <div className={s.field}>
        <span id={ids.detail} className={s.label}>
          {t.detail}
        </span>
        <Segmented<Detail>
          labelledBy={ids.detail}
          options={DETAILS}
          value={DETAILS.find((o) => o.id === prefs?.detail)?.id}
          onChange={(detail) => {
            set({ detail });
          }}
        />
        <p className={s.note}>{t.detailWhy}</p>
      </div>
      <div className={s.field}>
        <span id={ids.motion} className={s.label}>
          {t.motion}
        </span>
        <Segmented<Motion>
          labelledBy={ids.motion}
          options={MOTIONS}
          value={MOTIONS.find((o) => o.id === prefs?.motion)?.id}
          onChange={(motion) => {
            set({ motion });
          }}
        />
      </div>
      {error && <Refusal text={error} />}
      <Toggle3 label={t.desktopNotify} value={desktop ? "on" : "off"} onChange={setDesktop} />
    </section>
  );
}
