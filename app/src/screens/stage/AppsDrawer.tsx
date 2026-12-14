/** L01 the apps drawer: the computer's apps by name; choosing one opens it (by id). */
import { useEffect, useRef } from "react";
import { stageWords as t } from "../../copy/strings";
import { appRow, useDeskApps } from "../../services/stage";
import * as s from "./stage.css";

export function AppsDrawer({ botId, onLaunch, onClose }: { botId: string; onLaunch: (app: { id: string; name: string }) => void; onClose: () => void }) {
  const q = useDeskApps(botId, true);
  const apps = (q.data?.apps ?? []).map(appRow);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t.apps.title}
      className={s.drawer}
      tabIndex={-1}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <h2 className={s.drawerTitle}>{t.apps.title}</h2>
      {!q.data && <p className={s.drawerLede}>{t.apps.loading}</p>}
      {q.data && apps.length === 0 && <p className={s.drawerLede}>{t.apps.empty}</p>}
      {apps.length > 0 && (
        <ul className={s.appList}>
          {apps.map((a) => (
            <li key={a.id}>
              <button type="button" className={s.app} onClick={() => { onLaunch(a); }}>
                <span className={s.appName}>{a.name}</span>
                {a.comment && <span className={s.appWords}>{a.comment}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
