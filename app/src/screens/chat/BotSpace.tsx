/**
 * A bot's chat (S04, DESIGN §6.5): `/team/$botId` is its one chat, `/team/$botId/s/$sessionId`
 * any other. The header has the face, the name in the display serif, the live line, the model
 * chip and Simple · Detailed; the executive's chat has the Today strip; the thread fills the rest,
 * and the composer (S05, with this chat's Stop beside Send) sits under it.
 */
import { useParams } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { pages, panel as panelWords, ui } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { SharedFace } from "../../face/SharedFace";
import { clientFaceState } from "../../face/faceState";
import { Ready } from "../../routes/pages";
import { useChatCards, useNoteTyped, useYesNo } from "../../services/approvals";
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
import { useBubbles, useSendReply, useStopping, useSwitched } from "../../services/composer";
import { useConnection, useReadiness, useRetry } from "../../services/services";
import { useSide } from "../../shell/side";
import { useUrlLayer } from "../../shell/urlLayer";
import { ErrorState } from "../../ui/ErrorState";
import * as s from "./chat.css";
import { Composer } from "./Composer";
import { StatusLine } from "./StatusLine";
import { ActivityLine } from "../../ui/ActivityLine";
import { useJobBindings, useLiveCards } from "../../services/jobs";
import { ModelChip } from "./ModelChip";
import { Thread } from "./Thread";
import { heldAfter, lastUserText, runningModel, threadItems } from "./thread";
import { TodayStrip } from "./TodayStrip";

export function BotSpace() {
  const params = useParams({ strict: false });
  const readiness = useReadiness();
  const botId = params.botId ?? "";
  const space = <Space key={`${botId}/${params.sessionId ?? ""}`} botId={botId} sessionId={params.sessionId} />;
  // With no Core at all, Ready says so and leads to Connect. Otherwise the thread stays up through
  // a reconnect: it shows what was already seen (nothing it claims is new) and keeps its watch.
  return readiness === "none" ? <Ready>{space}</Ready> : space;
}

function Space({ botId, sessionId }: { botId: string; sessionId: string | undefined }) {
  const row = useBotRows().rows?.find((r) => r.id === botId);
  const name = row?.name ?? botId;
  const chat = useChatSession(botId, sessionId);
  const sid = chat.sid;
  const session = useSession(sid);
  const feed = useThreadFeed(sid);
  const [detail, setDetail, detailReady] = useDetail("chat");
  const cancel = useStopTurn(sid);
  const save = useSaveFile(sid);
  const caughtUp = useCaughtUp(sid, detail);
  const activity = useBotActivity(botId, sid);
  const { state } = useConnection();
  const reconnect = useRetry();
  const ask = useUrlLayer("ask");
  const rows = sessionRows(session);
  const partials = session?.partials;
  const items = useMemo(() => threadItems(rows, { detail, ...(partials ? { partials } : {}) }), [rows, detail, partials]);
  const jobIds = useJobBindings(items, sid);
  const live = useLiveCards(items, jobIds);
  const [jump, setJump] = useState<{ key: string; n: number } | undefined>(undefined);
  const switched = useSwitched(sid);
  const model = runningModel(rows, session?.model, switched);
  const lastMine = useMemo(() => lastUserText(rows), [rows]);

  const working = session?.working === true;
  // Stop freezes the turn until Core's final: "Stopping…", no caret, one cancel. Ctrl+. and /stop
  // stop too (the composer has them); a stop Core already took reads Stopping… on reopen.
  const { stopping, stop } = useStopping(working, cancel, session?.stopping === true);
  // What you sent (a reply chip or the composer) shows as your bubble until Core echoes it back.
  const pending = useBubbles(sid);
  const reply = useSendReply(sid);
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  const isExec = row?.kind === "executive";
  const carded = useMemo(() => new Set(jobIds.values()), [jobIds]);
  const chatCards = useChatCards({ sid, botId, isExec, carded });
  const approvalSheet = useUrlLayer("approval");
  const yesNo = useYesNo(chatCards, approvalSheet.open);
  const onTyped = useNoteTyped(chatCards);
  // A card's header shows who asks: the bot's face, waiting on you (BRIEF §1).
  const cardFace = <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state="approval" size={tokens.size.faceRow} botId={botId} />;
  const t = pages.chat;
  const detailed = detail === "detailed";
  const side = useSide();
  const panelSheet = useUrlLayer("panel");
  const face = (
    <SharedFace botId={botId}>
      <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={activity.text} size={tokens.size.faceRow} botId={botId} />
    </SharedFace>
  );
  return (
    <div className={s.space}>
      <header className={s.head}>
        {side.kind === "sheet" ? (
          <button type="button" className={s.faceOpen} aria-label={panelWords.open(name)} title={panelWords.open(name)} onClick={() => { panelSheet.open(botId); }}>
            {face}
          </button>
        ) : face}
        <div className={s.who}>
          <h1 className={s.name}>{name}</h1>
          {/* The live line; on a side chat, quiet, it says what this chat is. While it waits on you
              the card below says what for; the header just says so (S06). */}
          <span className={s.line}>{activity.needsYou ? t.waitingOk : activity.text ? <ActivityLine text={activity.text} /> : sessionId !== undefined ? t.lede : ""}</span>
        </div>
        <div className={s.tools}>
          <ModelChip model={model.model} instead={model.instead} />
          <button
            type="button"
            role="switch"
            aria-checked={detailed}
            aria-label={t.detailed}
            className={s.modes}
            disabled={!detailReady}
            onClick={() => { setDetail(detailed ? "simple" : "detailed"); }}
          >
            <span className={s.mode} data-on={!detailed} aria-hidden="true">{t.simple}</span>
            <span className={s.mode} data-on={detailed} aria-hidden="true">{t.detailed}</span>
          </button>
        </div>
      </header>
      {isExec && <TodayStrip />}
      {chat.failed ? (
        <div className={s.state}>
          <ErrorState what={t.standingFailed.title} why={t.standingFailed.body} action={{ label: ui.retry, onClick: chat.retry }} />
        </div>
      ) : (
        <>
          <Thread
            sessionId={sid}
            botName={name}
            items={items}
            detail={detail}
            loaded={feed.loaded}
            offline={state !== "connected"}
            working={working}
            stopping={stopping}
            streaming={session?.streaming ?? ""}
            offers={session?.offers ?? []}
            cards={chatCards}
            jobIds={jobIds}
            face={cardFace}
            pending={pending}
            heldAfter={heldAfter(rows, working)}
            hasOlder={session?.hasOlder === true}
            loadingOlder={feed.loadingOlder}
            onLoadOlder={feed.loadOlder}
            onReply={reply}
            onSave={(o) => { save(o.file_id, o.name); }}
            onReconnect={reconnect}
            onReload={feed.reload}
            onAsk={() => { ask.open(ask.value ?? ""); }}
            caughtUp={caughtUp}
            jumpTo={jump}
          />
          <StatusLine
            botId={botId}
            name={name}
            sid={sid}
            face={{ ...(row?.body ? { body: row.body } : {}), color: row?.color ?? tokens.color.mut, state: faceState }}
            working={working}
            waitingOnCard={live.waiting}
            onJump={live.newest === undefined ? undefined : () => { const key = live.newest; if (key !== undefined) setJump((j) => ({ key, n: (j?.n ?? 0) + 1 })); }}
          />
          <Composer sid={sid} botId={botId} oneChat={sessionId === undefined} name={name} working={working} stopping={stopping} model={model.model} lastMine={lastMine} stop={stop} yesNo={yesNo} onTyped={onTyped} />
        </>
      )}
    </div>
  );
}
