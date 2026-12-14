/**
 * The activity rail (S02): the side column beside Today on wide windows. Now (each busy bot's
 * one line, S07, then the live work), Coming up (the next three) and Devices (each paired device,
 * online or not). Each part says plainly when it has nothing, but only once Core has spoken (X9):
 * before that the column is empty. The Now sheet (S07) shows the same parts on smaller windows.
 * Folded (the Now pill or ]), the column is a 56 px strip of busy bots' faces under a control
 * that unfolds it, so it stays reachable after the pill goes away.
 */
import { Link } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { pages, shell as copy } from "../copy/strings";
import { motion } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { countdown, happeningItems } from "../screens/home/model";
import * as h from "../screens/home/home.css";
import { useActivityLine, useBotRows, useBusyBots } from "../services/bots";
import { useComingUp, useMinuteNow } from "../services/home";
import { useAppData, useReadiness } from "../services/services";
import { elapsed, EXEC_BOT } from "../store/selectors/activity";
import { useLiveNow } from "../services/chat";
import { sharedClock } from "../store/clock";
import { useDeviceDots } from "../services/status";
import { ActivityLine } from "../ui/ActivityLine";
import * as s from "./shell.css";
import { useSide } from "./side";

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

/**
 * The side column's contents. They keep the column's full width and slide in from where the
 * column goes (it is never tweened in width, MOTION §2); the folded strip fades in.
 */
export function SideSlot({ open, width }: { open: boolean; width: number }) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <m.div key="rail" className={s.sideInner} style={{ width }} initial={{ opacity: 0, x: "100%" }} animate={{ opacity: 1, x: 0 }} transition={motion.big}>
          <ActivityRail />
        </m.div>
      ) : (
        <m.div key="strip" className={s.sideInner} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={motion.fade}>
          <SideStrip />
        </m.div>
      )}
    </AnimatePresence>
  );
}

/** The folded column: a control that unfolds it, then each busy bot's face (amber ring: needs you). */
function SideStrip() {
  const { toggle } = useSide();
  const { ids, needs } = useBusyBots();
  const rows = useBotRows();
  const names = useAppData((d) => d.botNames);
  return (
    <div className={s.sideStrip}>
      <button type="button" className={s.stripExpand} aria-label={copy.side.show} aria-expanded={false} onClick={toggle}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      {ids.length > 0 && (
        <ul className={s.stripFaces} aria-label={copy.side.bots}>
          {ids.map((b) => {
            const row = rows?.find((r) => r.id === b);
            const name = names[b] || row?.name || (b === EXEC_BOT ? copy.cindro : copy.aBot);
            return <StripFace key={b} id={b} name={name} needs={needs.includes(b)} body={row?.body} color={row?.color} />;
          })}
        </ul>
      )}
    </div>
  );
}

function StripFace({ id, name, needs, body, color }: { id: string; name: string; needs: boolean; body: string | undefined; color: string | undefined }) {
  const { line } = useActivityLine(id);
  return (
    <li>
      <Link to="/team/$botId" params={{ botId: id }} className={s.stripFace} data-needs={needs ? "true" : undefined}>
        <Face name={name} {...(body ? { body } : {})} color={color || tokens.botPalette[0]} state={needs ? "approval" : "working"} activity={line} size={tokens.size.faceRow} botId={id} />
      </Link>
    </li>
  );
}

interface Task {
  id: string;
  title: string;
  since: number;
}

/** A task's own row: its title and how long it has run, a link to its bot's chat. */
function TaskRow({ task, botId, replace }: { task: Task; botId: string | undefined; replace: boolean }) {
  const now = useLiveNow(true);
  const time = elapsed((now || sharedClock().now()) - task.since);
  const body = (
    <>
      <span className={s.railTaskWords}>{task.title}</span>
      <span className={s.railTime}>{` · ${time}`}</span>
    </>
  );
  return (
    <li>
      {botId === undefined ? (
        <span className={s.railTask}>{body}</span>
      ) : (
        <Link to="/team/$botId" params={{ botId }} replace={replace} className={s.railTask}>{body}</Link>
      )}
    </li>
  );
}

/**
 * One busy bot: a link to its page with its line, then its other tasks (oldest first). The task
 * its line already names is not listed again.
 */
function BotNow({ id, name, tasks, replace }: { id: string; name: string; tasks: readonly Task[]; replace: boolean }) {
  const { activity, line } = useActivityLine(id);
  const named = activity.title ?? activity.text;
  const others = tasks.filter((t) => t.title !== named);
  return (
    <li className={s.railItem}>
      <Link to="/team/$botId" params={{ botId: id }} replace={replace} className={s.railBot}>
        <span className={h.title}>{name}</span>
        <ActivityLine text={line} needsYou={activity.kind === "needs_ok"} />
      </Link>
      {others.length > 0 && (
        <ul className={h.list} aria-label={copy.side.tasks(name)}>
          {others.map((t) => <TaskRow key={t.id} task={t} botId={id} replace={replace} />)}
        </ul>
      )}
    </li>
  );
}

/**
 * Now, Coming up and Devices: the rail's column, or the Now sheet's body. `inSheet`: a link
 * replaces the sheet's history entry, so Back from the page it opens doesn't reopen the sheet.
 */
export function RailParts({ inSheet = false }: { inSheet?: boolean }) {
  const busy = useBusyBots().ids;
  const names = useAppData((d) => d.botNames);
  const sessionBots = useAppData((d) => d.sessionBots);
  const jobs = useAppData((d) => d.jobs);
  const now = useMinuteNow();
  const coming = useComingUp(now).items.slice(0, RAIL_COMING);
  const devices = useDeviceDots();
  // Oldest first, so the list doesn't reshuffle as work moves on.
  const work = happeningItems(jobs).sort((a, b) => a.since - b.since);
  const byBot = new Map<string, Task[]>();
  const other: Task[] = [];
  for (const w of work) {
    const bot = sessionBots[w.sessionId];
    if (bot !== undefined && busy.includes(bot)) byBot.set(bot, [...(byBot.get(bot) ?? []), w]);
    else other.push(w);
  }
  const nameOf = (b: string) => names[b] || (b === EXEC_BOT ? copy.cindro : copy.aBot);
  return (
    <>
      <section className={h.railPart} aria-label={copy.side.title}>
        {/* In the sheet, its title already says Now. */}
        <h2 className={inSheet ? s.srOnly : s.sectionTitle}>{copy.side.title}</h2>
        {busy.length > 0 && (
          <ul className={h.list} aria-label={copy.side.bots}>
            {busy.map((b) => <BotNow key={b} id={b} name={nameOf(b)} tasks={byBot.get(b) ?? []} replace={inSheet} />)}
          </ul>
        )}
        {other.length > 0 && (
          <ul className={h.list} aria-label={copy.side.other}>
            {other.map((w) => <TaskRow key={w.id} task={w} botId={undefined} replace={inSheet} />)}
          </ul>
        )}
        {work.length === 0 && <p className={h.fresh}>{pages.home.happening.empty}</p>}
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
