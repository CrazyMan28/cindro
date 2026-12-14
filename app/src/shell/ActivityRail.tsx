/**
 * The activity rail (S02): the side column on wide windows. It adds to the page, never repeats
 * it: on Home (which already shows what's happening and coming up) it shows the team, each with
 * its one line (S07), and the devices; elsewhere Now (each busy bot's one line with its tasks
 * under it, S07, then the other live work), Coming up (the next three) and Devices. Rows open
 * where they lead, and every empty part has one next step. The Now sheet (S07) shows the same
 * parts on smaller windows. Folded (the Now pill or ]), the column is a 56 px strip of busy bots'
 * faces under a control that unfolds it, so it stays reachable after the pill goes away.
 *
 * It claims nothing Core hasn't said (X9): before Core first answers it holds its shape with a
 * skeleton, and offline it keeps the last known Coming up and devices, labelled with their age.
 */
import { Link, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import type { ReactNode } from "react";
import { pages, shell as copy } from "../copy/strings";
import { motion, reduced } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { toFaceState } from "../face/faceState";
import type { StateName } from "../face/spec";
import { fromAgo } from "../query/persist";
import { countdown, enterFrom, happeningItems, kindLabel, sectionDelay, type Upcoming, whenFormats, type WorkItem } from "../screens/home/model";
import * as h from "../screens/home/home.css";
import { KindGlyph } from "../screens/home/KindGlyph";
import { useActivityLine, useBotRows, useBusyBots } from "../services/bots";
import { useLiveNow } from "../services/chat";
import { type BotLook, type ComingUp, useBotLooks, useComingUp, useMinuteNow } from "../services/home";
import { useAppData, useReadiness, useRetry } from "../services/services";
import { useDevices } from "../services/status";
import { sharedClock } from "../store/clock";
import { elapsed, EXEC_BOT } from "../store/selectors/activity";
import { ActivityLine } from "../ui/ActivityLine";
import { EmptyState } from "../ui/EmptyState";
import { moveInList } from "../ui/roving";
import { Skeleton } from "../ui/Skeleton";
import { useScreen } from "./hooks";
import * as s from "./shell.css";
import { useSide } from "./side";
import { useUrlLayer } from "./urlLayer";
import { useReducedMotion } from "./useReducedMotion";

const WHEN = whenFormats();
const RAIL_COMING = 3;
/** The rail's parts follow the page's: the tray is step 0, the page's first card step 1. */
const FIRST_STEP = 2;

export function ActivityRail() {
  return <RailParts />;
}

/**
 * The side column's contents (the rail, or a bot's panel on its page, S08). They keep the column's full width and slide in from where the
 * column goes (it is never tweened in width, MOTION §2); the folded strip fades in.
 */
export function SideSlot({ open, width, children }: { open: boolean; width: number; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <m.div key="rail" className={s.sideInner} style={{ width }} initial={{ opacity: 0, x: "100%" }} animate={{ opacity: 1, x: 0 }} transition={motion.big}>
          {children}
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
  const rows = useBotRows().rows;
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

/**
 * Now, Coming up and Devices (Team and Devices on Home): the rail's column, or the Now sheet's
 * body. `inSheet`: the sheet always shows Now, its own title already says Now, and a link replaces
 * the sheet's history entry, so Back from the page it opens doesn't reopen the sheet.
 */
export function RailParts({ inSheet = false }: { inSheet?: boolean }) {
  const readiness = useReadiness();
  const retry = useRetry();
  const home = useScreen() === "home" && !inSheet;
  const now = useMinuteNow();
  const upcoming = useComingUp(now);
  if (readiness === "none") return null;
  const wrap = (children: ReactNode) => (inSheet ? <>{children}</> : <div className={s.sidePanel}>{children}</div>);
  if (readiness === "loading") {
    return wrap(
      <Skeleton loading onRetry={retry} lines={6}>
        {null}
      </Skeleton>,
    );
  }
  const offline = readiness === "offline";
  const parts: ReactNode[] = home
    ? [<TeamPart key="team" step={FIRST_STEP} />]
    : offline
      ? [<ComingUpPart key="coming" upcoming={upcoming} now={now} step={FIRST_STEP} offline />]
      : [<NowPart key="now" step={FIRST_STEP} inSheet={inSheet} />, <ComingUpPart key="coming" upcoming={upcoming} now={now} step={FIRST_STEP + 1} offline={false} />];
  parts.push(<DevicesPart key="devices" now={now} step={FIRST_STEP + parts.length} offline={offline} />);
  return wrap(parts);
}

function RailPart({ label, step, age, hideTitle = false, children }: { label: string; step: number; age?: string | undefined; hideTitle?: boolean; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  return (
    <m.section
      className={h.railPart}
      aria-label={label}
      data-delay-step={String(step)}
      initial={enterFrom(reducedMotion)}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...reduced(motion.card, reducedMotion), delay: reducedMotion ? 0 : sectionDelay(step) }}
    >
      <div className={h.head}>
        <h2 className={hideTitle ? s.srOnly : s.sectionTitle}>{label}</h2>
        {age !== undefined && <span className={h.fresh}>{age}</span>}
      </div>
      {children}
    </m.section>
  );
}
function RailFace({ look, botId, state }: { look: BotLook | undefined; botId: string; state: StateName }) {
  if (!look) return <span className={h.railFace} aria-hidden="true" />;
  return (
    <span className={h.railFace} aria-hidden="true">
      <Face
        name={look.name}
        {...(look.body ? { body: look.body } : {})}
        color={look.color ?? tokens.botPalette[0]}
        state={state}
        size={tokens.size.faceRail}
        botId={botId}
      />
    </span>
  );
}

/** On Home: the executive and the team, each with what it's doing; a row opens the bot. */
function TeamPart({ step }: { step: number }) {
  const looks = useBotLooks();
  const ids = Object.keys(looks).sort((a, b) => (a === EXEC_BOT ? -1 : b === EXEC_BOT ? 1 : 0));
  if (ids.length === 0) return null;
  return (
    <RailPart label={copy.side.team} step={step}>
      <ul className={h.list} onKeyDown={moveInList}>
        {ids.map((id) => (
          <TeamRow key={id} id={id} look={looks[id]} />
        ))}
      </ul>
    </RailPart>
  );
}

function TeamRow({ id, look }: { id: string; look: BotLook | undefined }) {
  const navigate = useNavigate();
  // The same one line as the header, the Team row, the status line and the pill (S07).
  const { activity, line } = useActivityLine(id);
  // Never a raw id (S07).
  const name = look?.name || (id === EXEC_BOT ? copy.cindro : copy.aBot);
  return (
    <li>
      <button type="button" data-row className={h.railAction} onClick={() => { void navigate({ to: "/team/$botId", params: { botId: id } }); }}>
        <RailFace look={look} botId={id} state={toFaceState(look?.state)} />
        <span className={h.words}>
          <span className={h.railTitle} data-clamp="1" title={name}>
            {name}
          </span>
          {line && <ActivityLine text={line} needsYou={activity.kind === "needs_ok"} />}
        </span>
      </button>
    </li>
  );
}

/** A task's own row: its title and how long it has run (or that it waits for you); it opens its chat. */
function TaskRow({ task, botId, replace }: { task: WorkItem; botId: string | undefined; replace: boolean }) {
  const now = useLiveNow(true);
  const waiting = task.state === "needs_input";
  const body = (
    <>
      <span className={s.railTaskWords} data-clamp="1" title={task.title}>
        {task.title}
      </span>
      {waiting ? (
        <span className={h.waiting} data-tone="waiting">
          {` · ${pages.home.waitingFor}`}
        </span>
      ) : (
        <span className={s.railTime}>{` · ${elapsed((now || sharedClock().now()) - task.startedAt)}`}</span>
      )}
    </>
  );
  return (
    <li>
      {botId !== undefined && task.sessionId ? (
        <Link to="/team/$botId/s/$sessionId" params={{ botId, sessionId: task.sessionId }} replace={replace} data-row className={s.railTask}>
          {body}
        </Link>
      ) : (
        <Link to="/team" replace={replace} data-row className={s.railTask}>
          {body}
        </Link>
      )}
    </li>
  );
}

/**
 * One busy bot: a link to its page with its line, then its other tasks (oldest first). The task
 * its line already names is not listed again.
 */
function BotNow({ id, name, tasks, replace }: { id: string; name: string; tasks: readonly WorkItem[]; replace: boolean }) {
  const { activity, line } = useActivityLine(id);
  const named = activity.title ?? activity.text;
  const others = tasks.filter((t) => t.title !== named);
  return (
    <li className={s.railItem}>
      <Link to="/team/$botId" params={{ botId: id }} replace={replace} data-row className={s.railBot}>
        <span className={h.title}>{name}</span>
        <ActivityLine text={line} needsYou={activity.kind === "needs_ok"} />
      </Link>
      {others.length > 0 && (
        <ul className={h.list} aria-label={copy.side.tasks(name)} onKeyDown={moveInList}>
          {others.map((t) => <TaskRow key={t.id} task={t} botId={id} replace={replace} />)}
        </ul>
      )}
    </li>
  );
}

/** The live work: each busy bot's line with its tasks under it, then the rest; a row opens where it leads. */
function NowPart({ step, inSheet }: { step: number; inSheet: boolean }) {
  const busy = useBusyBots().ids;
  const names = useAppData((d) => d.botNames);
  const sessionBots = useAppData((d) => d.sessionBots);
  const jobs = useAppData((d) => d.jobs);
  const ask = useUrlLayer("ask");
  // Oldest first, so the list doesn't reshuffle as work moves on.
  const work = happeningItems(jobs).sort((a, b) => a.startedAt - b.startedAt);
  const byBot = new Map<string, WorkItem[]>();
  const other: WorkItem[] = [];
  for (const w of work) {
    const bot = sessionBots[w.sessionId];
    if (bot !== undefined && busy.includes(bot)) byBot.set(bot, [...(byBot.get(bot) ?? []), w]);
    else other.push(w);
  }
  const nameOf = (b: string) => names[b] || (b === EXEC_BOT ? copy.cindro : copy.aBot);
  return (
    <RailPart label={copy.side.title} step={step} hideTitle={inSheet}>
      {busy.length > 0 && (
        <ul className={h.list} aria-label={copy.side.bots} onKeyDown={moveInList}>
          {busy.map((b) => <BotNow key={b} id={b} name={nameOf(b)} tasks={byBot.get(b) ?? []} replace={inSheet} />)}
        </ul>
      )}
      {other.length > 0 && (
        <ul className={h.list} aria-label={copy.side.other} onKeyDown={moveInList}>
          {other.map((w) => <TaskRow key={w.id} task={w} botId={sessionBots[w.sessionId]} replace={inSheet} />)}
        </ul>
      )}
      {work.length === 0 && (
        <EmptyState inline title={pages.home.happening.empty} action={{ label: pages.actions.giveTask, onClick: () => { ask.open(ask.value ?? ""); } }} />
      )}
    </RailPart>
  );
}

/** The next three; a row opens its bot's page. Offline, the last known with their age. */
function ComingUpPart({ upcoming, now, step, offline }: { upcoming: ComingUp; now: number; step: number; offline: boolean }) {
  const ask = useUrlLayer("ask");
  const coming = upcoming.items.slice(0, RAIL_COMING);
  if (offline && (upcoming.updatedAt === undefined || coming.length === 0)) return null;
  const age = offline && upcoming.updatedAt !== undefined ? fromAgo(upcoming.updatedAt, now) : undefined;
  return (
    <RailPart label={pages.home.comingUp.title} step={step} age={age}>
      {upcoming.status !== "success" ? null : coming.length === 0 ? (
        <EmptyState
          inline
          title={pages.home.comingUp.empty}
          action={{ label: pages.home.comingUp.setUp, onClick: () => { ask.open(pages.home.comingUp.setUpDraft); } }}
        />
      ) : (
        <ComingRows items={coming} now={now} />
      )}
    </RailPart>
  );
}

function ComingRows({ items, now }: { items: Upcoming[]; now: number }) {
  const looks = useBotLooks();
  const navigate = useNavigate();
  return (
    <ul className={h.list} onKeyDown={moveInList}>
      {items.map((u) => {
        const bot = u.botId || EXEC_BOT;
        return (
          <li key={u.id}>
            <button type="button" data-row className={h.railAction} onClick={() => { void navigate({ to: "/team/$botId", params: { botId: bot } }); }}>
              <RailFace look={looks[bot]} botId={bot} state="idle" />
              <span className={h.words}>
                <span className={h.railTitle} data-clamp="1" title={u.name}>
                  {u.name}
                </span>
                <span className={h.railSub}>
                  <KindGlyph kind={u.kind} className={h.glyph} />
                  {kindLabel(u.kind)}
                </span>
              </span>
              <time className={h.when} dateTime={new Date(u.at).toISOString()}>
                {countdown(u.at, now, WHEN)}
              </time>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Each paired device, online or not; none paired offers pairing the phone. Offline, the last known. */
function DevicesPart({ now, step, offline }: { now: number; step: number; offline: boolean }) {
  const { devices, known, updatedAt } = useDevices();
  const sheet = useUrlLayer("sheet");
  if (offline && (updatedAt === undefined || devices.length === 0)) return null;
  const age = offline && updatedAt !== undefined ? fromAgo(updatedAt, now) : undefined;
  return (
    <RailPart label={copy.devices} step={step} age={age}>
      {!known ? null : devices.length === 0 ? (
        <EmptyState inline title={copy.noDevices} action={{ label: copy.side.pairPhone, onClick: () => { sheet.open("connected"); } }} />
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
    </RailPart>
  );
}
