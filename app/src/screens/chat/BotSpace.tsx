/**
 * A bot's chat (S04, DESIGN §6.5): `/team/$botId` is its one chat, `/team/$botId/s/$sessionId`
 * any other. The header has the face, the name in the display serif, the live line, the model
 * chip, Simple · Detailed and Stop; the executive's chat has the Today strip; the thread fills
 * the rest. The composer is S05 (it takes Stop beside Send).
 */
import { useParams } from "@tanstack/react-router";
import { Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { pages, ui } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { SharedFace } from "../../face/SharedFace";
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
import { useConnection, useReadiness, useRetry } from "../../services/services";
import { useUrlLayer } from "../../shell/urlLayer";
import { ErrorState } from "../../ui/ErrorState";
import * as s from "./chat.css";
import { ModelChip } from "./ModelChip";
import { Thread } from "./Thread";
import { runningModel, threadItems } from "./threadModel";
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
  const stop = useStopTurn(sid);
  const save = useSaveFile(sid);
  const caughtUp = useCaughtUp(sid, detail);
  const activity = useBotActivity(botId, sid);
  const { state } = useConnection();
  const reconnect = useRetry();
  const ask = useUrlLayer("ask");
  const rows = sessionRows(session);
  const partials = session?.partials;
  const items = useMemo(() => threadItems(rows, { detail, ...(partials ? { partials } : {}) }), [rows, detail, partials]);
  const model = runningModel(rows, session?.model);

  // A reply chip shows as your bubble until Core echoes it back, or refuses it.
  const [pending, setPending] = useState<{ text: string; after: number } | undefined>(undefined);
  const dropPending = useCallback(() => { setPending(undefined); }, []);
  const send = useSendText(sid, dropPending);
  const echoed = pending !== undefined && rows.some((r) => r.seq > pending.after && r.ev.kind === "message" && r.ev.role === "user");
  const shownPending = pending && !echoed ? pending.text : undefined;
  const reply = (text: string) => {
    setPending({ text, after: rows.at(-1)?.seq ?? -1 });
    send(text);
  };

  const working = session?.working === true;
  const stopping = session?.stopping === true;
  // Ctrl+. stops the turn that runs here (BRIEF §4); S05 keeps it when Stop moves beside Send.
  useEffect(() => {
    if (!working || stopping) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === ".") {
        e.preventDefault();
        stop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [working, stopping, stop]);
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  const isExec = row?.kind === "executive";
  const t = pages.chat;
  const detailed = detail === "detailed";
  return (
    <div className={s.space}>
      <header className={s.head}>
        <SharedFace botId={botId}>
          <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={activity.text} size={tokens.size.faceRow} botId={botId} />
        </SharedFace>
        <div className={s.who}>
          <h1 className={s.name}>{name}</h1>
          {/* The live line; on a side chat, quiet, it says what this chat is. */}
          <span className={s.line}>{activity.text || (sessionId !== undefined ? t.lede : "")}</span>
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
          {working && (
            <button type="button" className={s.stop} aria-label={t.stopReply} aria-keyshortcuts="Control+." disabled={stopping} onClick={stop}>
              <Square size={tokens.size.glyph} aria-hidden="true" />
              <span className={s.stopLabel}>{t.stop}</span>
            </button>
          )}
        </div>
      </header>
      {isExec && <TodayStrip />}
      {chat.failed ? (
        <div className={s.state}>
          <ErrorState what={t.standingFailed.title} why={t.standingFailed.body} action={{ label: ui.retry, onClick: chat.retry }} />
        </div>
      ) : (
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
          pending={shownPending}
          hasOlder={session?.hasOlder === true}
          loadingOlder={feed.loadingOlder}
          onLoadOlder={feed.loadOlder}
          onReply={reply}
          onSave={(o) => { save(o.file_id, o.name); }}
          onReconnect={reconnect}
          onReload={feed.reload}
          onAsk={() => { ask.open(ask.value ?? ""); }}
          caughtUp={caughtUp}
        />
      )}
    </div>
  );
}
