/**
 * A bot's chat (S04, DESIGN §6.5): `/team/$botId` is its one chat, `/team/$botId/s/$sessionId`
 * any other. The header has the face, the live line, the model chip and Simple/Detailed;
 * the executive's chat has the Today strip; the thread fills the rest, and the composer (S05,
 * with this chat's Stop beside Send) sits under it.
 */
import { useParams } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { useMemo, useState } from "react";
import { pages, panel as panelWords, setup as setupWords } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { SetupCard } from "../../cards/SetupCard/SetupCard";
import { Ready } from "../../routes/pages";
import { useChatCards, useYesNo } from "../../services/approvals";
import { useBotActivity, useBotRows } from "../../services/bots";
import {
  sessionRows,
  useCaughtUp,
  useChatSession,
  useDetail,
  useSaveFile,
  useSession,
  useStopTurn,
  useThreadFeed,
} from "../../services/chat";
import { useBubbles, useSendMessage } from "../../services/composer";
import { SETUP_FACE, useOpenSetupPlace } from "../../services/onboarding";
import { useConnection, useReadiness } from "../../services/services";
import { useSide } from "../../shell/side";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { srOnly } from "../../ui/ui.css";
import { useUrlLayer } from "../../shell/urlLayer";
import * as s from "./chat.css";
import { Composer } from "./Composer";
import { StatusLine } from "./StatusLine";
import { useJobBindings } from "../../services/jobs";
import { ModelChip } from "./ModelChip";
import { Thread } from "./Thread";
import { runningModel, threadItems } from "./thread";
import { TodayStrip } from "./TodayStrip";

export function BotSpace() {
  const params = useParams({ strict: false });
  const readiness = useReadiness();
  const botId = params.botId ?? "";
  const space = <ChatSpace key={`${botId}/${params.sessionId ?? ""}`} botId={botId} sessionId={params.sessionId} />;
  // With no Core at all, Ready says so and leads to Connect. Otherwise the thread stays up through
  // a reconnect: it shows what was already seen (nothing it claims is new) and keeps its watch.
  return readiness === "none" ? <Ready>{space}</Ready> : space;
}

/** The pair card a chat shows on the "set up my phone" intent (S11): a local card, not Core's. */
const PAIR_CARD = { id: "local:pair", kind: "pair", status: "pending", revision: 1 } as const;

/**
 * One chat: header, thread, status line and composer. The setup page shows the setup session in
 * it as a `stage`: the face it woke with glides into the header, the line says what's happening,
 * and the Today strip, the model and Simple/Detailed stay out of the first run (BRIEF rule 4).
 */
export function ChatSpace({ botId, sessionId, stage = false }: { botId: string; sessionId: string | undefined; stage?: boolean }) {
  const row = useBotRows()?.find((r) => r.id === botId);
  const name = row?.name ?? botId;
  const sid = useChatSession(botId, sessionId);
  const session = useSession(sid);
  const feed = useThreadFeed(sid);
  const [detail, setDetail] = useDetail("chat");
  const stop = useStopTurn(sid);
  const save = useSaveFile(sid);
  const caughtUp = useCaughtUp(sid);
  const activity = useBotActivity(botId, sid);
  const { state } = useConnection();
  const rows = sessionRows(session);
  const items = useMemo(() => threadItems(rows, { detail }), [rows, detail]);
  const jobIds = useJobBindings(items, sid);
  const model = runningModel(rows, session?.model);

  const working = session?.working === true;
  const lastSeq = rows.at(-1)?.seq ?? -1;
  // What you sent (a reply chip or the composer) shows as your bubble until Core echoes it back.
  const pending = useBubbles(sid, rows);
  const reply = useSendMessage(sid, lastSeq, working);
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  const isExec = row?.kind === "executive";
  const chatCards = useChatCards({ sid, botId, isExec });
  const approvalSheet = useUrlLayer("approval");
  const yesNo = useYesNo(chatCards, approvalSheet.open);
  const t = pages.chat;
  const [pair, setPair] = useState(false);
  const openPlace = useOpenSetupPlace();
  const side = useSide();
  const panelSheet = useUrlLayer("panel");
  const still = useReducedMotion();
  const bare = <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={activity.text} size={tokens.size.faceRow} botId={botId} />;
  const face = stage ? <m.span layoutId={SETUP_FACE} className={s.stageFace} transition={reduced(motion.big, still)}>{bare}</m.span> : bare;
  return (
    <div className={s.space}>
      <header className={s.head}>
        {side.kind === "sheet" ? (
          <button type="button" className={s.faceOpen} aria-label={panelWords.open(name)} onClick={() => { panelSheet.open(botId); }}>
            {face}
          </button>
        ) : face}
        <div className={s.who}>
          <h1 className={s.name}>{stage && <span className={srOnly}>{`${setupWords.settingUp} `}</span>}{name}</h1>
          <span className={s.line}>{stage ? setupWords.chatLede : activity.text || t.lede}</span>
        </div>
        {!stage && <div className={s.tools}>
          <ModelChip model={model.model} instead={model.instead} />
          <button
            type="button"
            role="switch"
            aria-checked={detail === "detailed"}
            className={s.switcher}
            onClick={() => { setDetail(detail === "detailed" ? "simple" : "detailed"); }}
          >
            <span className={s.track}><span className={s.knob} /></span>
            {t.detailed}
          </button>
        </div>}
      </header>
      {isExec && !stage && <TodayStrip />}
      <Thread
        sessionId={sid}
        botName={name}
        items={items}
        detail={detail}
        working={working}
        streaming={session?.streaming ?? ""}
        offers={session?.offers ?? []}
        cards={chatCards}
        jobIds={jobIds}
        pending={pending}
        hasOlder={session?.hasOlder === true}
        loadingOlder={feed.loadingOlder}
        onLoadOlder={feed.loadOlder}
        onReply={(text) => { reply(text); }}
        onSave={(o) => { save(o.file_id, o.name); }}
        caughtUp={caughtUp}
      />
      {pair && (
        <m.div className={s.cardDock} initial={{ opacity: 0, y: still ? 0 : tokens.space.s4 }} animate={{ opacity: 1, y: 0 }} transition={reduced(motion.card, still)}>
          <SetupCard card={PAIR_CARD} botName={name} {...(row?.color ? { botColor: row.color } : {})} {...(row?.body ? { botBody: row.body } : {})} onApply={() => undefined} onSkip={() => { setPair(false); }} onOpenPlace={openPlace} />
        </m.div>
      )}
      <StatusLine botId={botId} name={name} />
      <Composer sid={sid} botId={botId} name={name} working={working} model={model.model} lastSeq={lastSeq} stop={stop} yesNo={yesNo} onCard={() => { setPair(true); }} />
    </div>
  );
}
