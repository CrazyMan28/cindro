/**
 * ST.App (L03, P.bot-apps): Core has no bot apps yet (gap: `apps.*`, the `cindro-app` scheme),
 * so this says so honestly. `AppFrame` is ready for when it does.
 */
import { stageWords } from "../../copy/strings";
import * as s from "./stage.css";

const t = stageWords.app;

export function AppView({ name }: { name: string }) {
  return (
    <div className={s.codeEmpty}>
      <p className={s.emptyTitle}>{t.none(name)}</p>
      <p className={s.drawerLede}>{t.noneHint}</p>
    </div>
  );
}
