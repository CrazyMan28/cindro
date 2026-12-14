/**
 * The activity rail (S02): the side column beside Today on wide windows. Now (the live work),
 * Coming up (the next three) and Devices (each paired device, online or not). Each part says
 * plainly when it has nothing, but only once Core has spoken (X9): before that the column is empty.
 */
import { pages, shell as copy } from "../copy/strings";
import { countdown, happeningItems, whenFormats } from "../screens/home/model";
import * as h from "../screens/home/home.css";
import { useComingUp, useMinuteNow } from "../services/home";
import { useAppData, useReadiness } from "../services/services";
import { useDevices } from "../services/status";
import * as s from "./shell.css";

const WHEN = whenFormats();
const RAIL_COMING = 3;

export function ActivityRail() {
  const jobs = useAppData((d) => d.jobs);
  const now = useMinuteNow();
  const upcoming = useComingUp(now);
  const coming = upcoming.items.slice(0, RAIL_COMING);
  const { devices, known: devicesKnown } = useDevices();
  const work = happeningItems(jobs);
  const ready = useReadiness() === "ready";
  if (!ready) return null;
  return (
    <div className={s.sidePanel}>
      <section className={h.railPart} aria-label={copy.side.title}>
        <h2 className={s.sectionTitle}>{copy.side.title}</h2>
        {work.length === 0 ? (
          <p className={h.fresh}>{pages.home.happening.empty}</p>
        ) : (
          <ul className={h.list}>
            {work.map((w) => (
              <li key={w.id} className={h.row}>
                <span className={h.title}>{w.title}</span>
                {w.status && <span className={h.sub}>{w.status}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={h.railPart} aria-label={pages.home.comingUp.title}>
        <h2 className={s.sectionTitle}>{pages.home.comingUp.title}</h2>
        {upcoming.status !== "success" ? null : coming.length === 0 ? (
          <p className={h.fresh}>{pages.home.comingUp.empty}</p>
        ) : (
          <ul className={h.list}>
            {coming.map((u) => (
              <li key={u.id} className={h.row}>
                <span className={h.title}>{u.name}</span>
                <span className={h.when}>{countdown(u.at, now, WHEN)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={h.railPart} aria-label={copy.devices}>
        <h2 className={s.sectionTitle}>{copy.devices}</h2>
        {!devicesKnown ? null : devices.length === 0 ? (
          <p className={h.fresh}>{copy.noDevices}</p>
        ) : (
          <ul className={h.list}>
            {devices.map((d) => (
              <li key={d.id} className={h.device}>
                <span className={h.dot} data-online={String(d.online)} aria-hidden="true" />
                {copy.deviceDot(d.name, d.online)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
