/**
 * The activity rail (S02): the side column beside Today on wide windows. Now (each busy bot's
 * one line, S07, then the live work), Coming up (the next three) and Devices (each paired device,
 * online or not). Each part says plainly when it has nothing, but only once Core has spoken (X9):
 * before that the column is empty. The Now sheet (S07) shows the same parts on smaller windows.
 */
import { pages, shell as copy } from "../copy/strings";
import { countdown, happeningItems } from "../screens/home/model";
import * as h from "../screens/home/home.css";
import { useActivityLine, useBusyBots } from "../services/bots";
import { useComingUp, useMinuteNow } from "../services/home";
import { useAppData, useReadiness } from "../services/services";
import { EXEC_BOT } from "../store/selectors/activity";
import { useDeviceDots } from "../services/status";
import { ActivityLine } from "../ui/ActivityLine";
import * as s from "./shell.css";

const WHEN = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
const RAIL_COMING = 3;

export function ActivityRail() {
  const ready = useReadiness() === "ready";
  if (!ready) return null;
  return (
    <div className={s.sidePanel}>
      <RailParts />
    </div>
  );
}

function BotNow({ id, name }: { id: string; name: string }) {
  const { activity, line } = useActivityLine(id);
  if (!line) return null;
  return (
    <li className={h.row}>
      <span className={h.title}>{name}</span>
      <ActivityLine text={line} needsYou={activity.kind === "needs_ok"} />
    </li>
  );
}

/** Now, Coming up and Devices: the rail's column, or the Now sheet's body. */
export function RailParts() {
  const busy = useBusyBots().ids;
  const names = useAppData((d) => d.botNames);
  const jobs = useAppData((d) => d.jobs);
  const now = useMinuteNow();
  const coming = useComingUp(now).items.slice(0, RAIL_COMING);
  const devices = useDeviceDots();
  const work = happeningItems(jobs);
  return (
    <>
      <section className={h.railPart} aria-label={copy.side.title}>
        <h2 className={s.sectionTitle}>{copy.side.title}</h2>
        {busy.length > 0 && (
          <ul className={h.list} aria-label={copy.side.bots}>
            {busy.map((b) => <BotNow key={b} id={b} name={names[b] ?? (b === EXEC_BOT ? copy.cindro : b)} />)}
          </ul>
        )}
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
        {coming.length === 0 ? (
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
        {devices.length === 0 ? (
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
    </>
  );
}
