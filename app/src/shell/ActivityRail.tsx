/**
 * The activity rail (S02): the side column on wide windows. It adds to the page, never repeats
 * it: on Home (which already shows what's happening and coming up) it shows the team, each with
 * what it's doing, and the devices; elsewhere Now (the live work), Coming up (the next three)
 * and Devices. Rows open where they lead, and every empty part has one next step.
 *
 * It claims nothing Core hasn't said (X9): before Core first answers it holds its shape with a
 * skeleton, and offline it keeps the last known Coming up and devices, labelled with their age.
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import type { ReactNode } from "react";
import { pages, shell as copy } from "../copy/strings";
import { motion, reduced } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { toFaceState } from "../face/faceState";
import type { StateName } from "../face/spec";
import { fromAgo } from "../query/persist";
import { countdown, enterFrom, happeningItems, kindLabel, sectionDelay, type Upcoming, whenFormats } from "../screens/home/model";
import * as h from "../screens/home/home.css";
import { KindGlyph } from "../screens/home/KindGlyph";
import { type BotLook, type ComingUp, useActivityText, useBotLooks, useComingUp, useMinuteNow } from "../services/home";
import { useAppData, useReadiness, useRetry } from "../services/services";
import { useDevices } from "../services/status";
import { EXEC_BOT } from "../store/selectors/activity";
import { EmptyState } from "../ui/EmptyState";
import { moveInList } from "../ui/roving";
import { Skeleton } from "../ui/Skeleton";
import { useScreen } from "./hooks";
import * as s from "./shell.css";
import { useUrlLayer } from "./urlLayer";
import { useReducedMotion } from "./useReducedMotion";

const WHEN = whenFormats();
const RAIL_COMING = 3;
/** The rail's parts follow the page's: the tray is step 0, the page's first card step 1. */
const FIRST_STEP = 2;

export function ActivityRail() {
  const readiness = useReadiness();
  const retry = useRetry();
  const home = useScreen() === "home";
  const now = useMinuteNow();
  const upcoming = useComingUp(now);
  if (readiness === "none") return null;
  if (readiness === "loading") {
    return (
      <div className={s.sidePanel}>
        <Skeleton loading onRetry={retry} lines={6}>
          {null}
        </Skeleton>
      </div>
    );
  }
  const offline = readiness === "offline";
  const parts: ReactNode[] = home
    ? [<TeamPart key="team" now={now} step={FIRST_STEP} />]
    : offline
      ? [<ComingUpPart key="coming" upcoming={upcoming} now={now} step={FIRST_STEP} offline />]
      : [<NowPart key="now" step={FIRST_STEP} />, <ComingUpPart key="coming" upcoming={upcoming} now={now} step={FIRST_STEP + 1} offline={false} />];
  parts.push(<DevicesPart key="devices" now={now} step={FIRST_STEP + parts.length} offline={offline} />);
  return <div className={s.sidePanel}>{parts}</div>;
}

function RailPart({ label, step, age, children }: { label: string; step: number; age?: string | undefined; children: ReactNode }) {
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
        <h2 className={s.sectionTitle}>{label}</h2>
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
function TeamPart({ now, step }: { now: number; step: number }) {
  const looks = useBotLooks();
  const ids = Object.keys(looks).sort((a, b) => (a === EXEC_BOT ? -1 : b === EXEC_BOT ? 1 : 0));
  if (ids.length === 0) return null;
  return (
    <RailPart label={copy.side.team} step={step}>
      <ul className={h.list} onKeyDown={moveInList}>
        {ids.map((id) => (
          <TeamRow key={id} id={id} look={looks[id]} now={now} />
        ))}
      </ul>
    </RailPart>
  );
}

function TeamRow({ id, look, now }: { id: string; look: BotLook | undefined; now: number }) {
  const navigate = useNavigate();
  const doing = useActivityText(id, now);
  const name = look?.name ?? id;
  return (
    <li>
      <button type="button" data-row className={h.railAction} onClick={() => { void navigate({ to: "/team/$botId", params: { botId: id } }); }}>
        <RailFace look={look} botId={id} state={toFaceState(look?.state)} />
        <span className={h.words}>
          <span className={h.railTitle} data-clamp="1" title={name}>
            {name}
          </span>
          {doing && <span className={h.railSub}>{doing}</span>}
        </span>
      </button>
    </li>
  );
}

/** The live work; a row opens its chat. */
function NowPart({ step }: { step: number }) {
  const jobs = useAppData((d) => d.jobs);
  const sessionBots = useAppData((d) => d.sessionBots);
  const looks = useBotLooks();
  const navigate = useNavigate();
  const ask = useUrlLayer("ask");
  const work = happeningItems(jobs);
  return (
    <RailPart label={copy.side.title} step={step}>
      {work.length === 0 ? (
        <EmptyState inline title={pages.home.happening.empty} action={{ label: pages.actions.giveTask, onClick: () => { ask.open(ask.value ?? ""); } }} />
      ) : (
        <ul className={h.list} onKeyDown={moveInList}>
          {work.map((w) => {
            const bot = sessionBots[w.sessionId];
            const waiting = w.state === "needs_input";
            return (
              <li key={w.id}>
                <button
                  type="button"
                  data-row
                  className={h.railAction}
                  onClick={() => {
                    if (bot && w.sessionId) void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: bot, sessionId: w.sessionId } });
                    else void navigate({ to: "/team" });
                  }}
                >
                  <RailFace look={bot ? looks[bot] : undefined} botId={bot ?? ""} state={waiting ? "approval" : "working"} />
                  <span className={h.words}>
                    <span className={h.railTitle} data-clamp="1" title={w.title}>
                      {w.title}
                    </span>
                    {waiting ? (
                      <span className={h.waiting} data-tone="waiting">
                        {pages.home.waitingFor}
                      </span>
                    ) : (
                      w.status && <span className={h.railSub}>{w.status}</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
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
