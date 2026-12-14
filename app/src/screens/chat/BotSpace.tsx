/**
 * A bot's chat (S04, DESIGN §6.5): `/team/$botId` is its one chat, `/team/$botId/s/$sessionId`
 * any other. The header has the face, the live line, the model chip, Simple/Detailed and Stop;
 * the executive's chat has the Today strip; the thread fills the rest. The composer is S05.
 */
import { useParams } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { pages } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { Ready } from "../../routes/pages";
import { useBotActivity, useBotRows } from "../../services/bots";
import {
  sessionRows,
  useCaughtUp,
  useChatSession,
  useDetail,
  useSaveFile,
  useSendText,
  useSession,
  useStopTurn,
  useThreadFeed,
} from "../../services/chat";
import { useConnection, useReadiness } from "../../services/services";
import * as s from "./chat.css";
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
  const send = useSendText(sid);
  const save = useSaveFile(sid);
  const caughtUp = useCaughtUp(sid);
  const activity = useBotActivity(botId, sid);
  const { state } = useConnection();
  const rows = sessionRows(session);
  const items = useMemo(() => threadItems(rows, { detail }), [rows, detail]);
  const model = runningModel(rows, session?.model);

  // A reply chip shows as your bubble until Core echoes it back.
  const [pending, setPending] = useState<{ text: string; after: number } | undefined>(undefined);
  const echoed = pending !== undefined && rows.some((r) => r.seq > pending.after && r.ev.kind === "message" && r.ev.role === "user");
  const shownPending = pending && !echoed ? pending.text : undefined;
  const reply = (text: string) => {
    setPending({ text, after: rows.at(-1)?.seq ?? -1 });
    send(text);
  };

  const working = session?.working === true;
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  const isExec = row?.kind === "executive";
  const t = pages.chat;
  return (
    <div className={s.space}>
      <header className={s.head}>
        <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={activity.text} size={tokens.size.faceRow} botId={botId} />
        <div className={s.who}>
          <h1 className={s.name}>{name}</h1>
          <span className={s.line}>{activity.text || t.lede}</span>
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
          {working && <button type="button" className={s.stop} onClick={stop}>{t.stop}</button>}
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
        pending={shownPending}
        hasOlder={session?.hasOlder === true}
        loadingOlder={feed.loadingOlder}
        onLoadOlder={feed.loadOlder}
        onReply={reply}
        onSave={(o) => { save(o.file_id, o.name); }}
        caughtUp={caughtUp}
      />
    </div>
  );
}
