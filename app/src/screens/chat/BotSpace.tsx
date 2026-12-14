/**
 * A bot's chat (S04, DESIGN §6.5): `/team/$botId` is its one chat, `/team/$botId/s/$sessionId`
 * any other. The header has the face, the live line, the model chip and Simple/Detailed;
 * the executive's chat has the Today strip; the thread fills the rest, and the composer (S05,
 * with this chat's Stop beside Send) sits under it.
 */
import { useParams } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { pages } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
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
import { useConnection, useReadiness } from "../../services/services";
import { useUrlLayer } from "../../shell/urlLayer";
import * as s from "./chat.css";
import { Composer } from "./Composer";
import { StatusLine } from "./StatusLine";
import { ActivityLine } from "../../ui/ActivityLine";
import { useJobBindings, useLiveCards } from "../../services/jobs";
import { ModelChip } from "./ModelChip";
import { Thread } from "./Thread";
import { runningModel, threadItems } from "./thread";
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
  const live = useLiveCards(items, jobIds);
  const [jump, setJump] = useState<{ key: string; n: number } | undefined>(undefined);
  const model = runningModel(rows, session?.model);

  const working = session?.working === true;
  const lastSeq = rows.at(-1)?.seq ?? -1;
  // What you sent (a reply chip or the composer) shows as your bubble until Core echoes it back.
  const pending = useBubbles(sid, rows);
  const reply = useSendMessage(sid, lastSeq, working);
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  const isExec = row?.kind === "executive";
  const carded = useMemo(() => new Set(jobIds.values()), [jobIds]);
  const chatCards = useChatCards({ sid, botId, isExec, carded });
  const approvalSheet = useUrlLayer("approval");
  const yesNo = useYesNo(chatCards, approvalSheet.open);
  const t = pages.chat;
  return (
    <div className={s.space}>
      <header className={s.head}>
        <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={activity.text} size={tokens.size.faceRow} botId={botId} />
        <div className={s.who}>
          <h1 className={s.name}>{name}</h1>
          <span className={s.line}>{activity.text ? <ActivityLine text={activity.text} needsYou={activity.needsYou} /> : t.lede}</span>
        </div>
        <div className={s.tools}>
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
        </div>
      </header>
      {isExec && <TodayStrip />}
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
      <Composer sid={sid} botId={botId} name={name} working={working} model={model.model} lastSeq={lastSeq} stop={stop} yesNo={yesNo} />
    </div>
  );
}
