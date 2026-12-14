/**
 * Messages & calls (S09, DESIGN §6.8): bots' messages to you as one row per thread (opened in
 * place, read, replied to), recent calls with their transcripts, and Captures: files you dropped
 * here, each sent to a bot's chat. With no phone server, Calls leads to setting one up.
 */
import { useNavigate } from "@tanstack/react-router";
import { type DragEvent, useId, useRef, useState } from "react";
import { inbox as t, pages } from "../../copy/strings";
import type { RecentCall } from "../../protocol/contractA/methods/inbox";
import { useBotRows } from "../../services/bots";
import { agoWords, allLists, canSend, type Capture, type ThreadRow, useBotName, useBotsById, useCalls, useCaptures, useThread, useThreads } from "../../services/inbox";
import { useShownAt } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import { Filters } from "./Filters";
import { Row } from "./Row";
import * as s from "./inbox.css";

type Pick = "all" | "messages" | "calls" | "captures";

function Thread({ row, id }: { row: ThreadRow; id: string }) {
  const { loaded, messages, reply } = useThread(row);
  const nameOf = useBotName();
  const [text, setText] = useState("");
  const submit = () => {
    if (!text.trim() || !reply) return;
    reply(text);
    setText("");
  };
  const label = row.between ? t.between(nameOf(row.between.from), nameOf(row.between.to)) : t.thread(row.name);
  // Who wrote is said on every bubble of a team thread, and on any bubble not from the row's bot.
  const speaker = (from: string, given: string) => (row.between || (from !== row.botId && from !== "user") ? given || nameOf(from) : "");
  return (
    <section id={id} className={s.thread} aria-label={label} aria-busy={!loaded}>
      {!loaded ? (
        <Skeleton loading onRetry={() => undefined} lines={2}>{null}</Skeleton>
      ) : (
        <>
          <ul className={s.bubbles}>
            {messages.map((m) => {
              const who = speaker(m.from, m.sender_name);
              return (
                <li key={`${String(m.id)}:${m.body}`} className={s.bubble} data-mine={m.from === "user" ? "true" : "false"}>
                  {who && <span className={s.speaker}>{who}</span>}
                  {m.body}
                </li>
              );
            })}
          </ul>
          {reply && (
            <form className={s.replyForm} onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <input className={s.field} aria-label={t.reply(row.name)} placeholder={t.reply(row.name)} value={text} onChange={(e) => { setText(e.target.value); }} />
              <button type="submit" className={s.primary} disabled={!text.trim()}>{t.send}</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}

function ThreadItem({ row, now, index }: { row: ThreadRow; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const [open, setOpen] = useState(false);
  const id = useId();
  const isNew = row.unread.length > 0;
  const source = row.between ? t.between(nameOf(row.between.from), nameOf(row.between.to)) : t.source(row.name, t.message);
  return (
    <Row
      rowKey={`thread:${row.thread}`}
      index={index}
      bot={bots.get(row.botId)}
      fallbackName={row.name}
      source={source}
      time={agoWords(row.last.created, now)}
      isNew={isNew}
      {...(isNew && !open ? { dot: "new" as const } : {})}
      after={open ? <Thread row={row} id={id} /> : undefined}
    >
      <button type="button" className={s.title} aria-expanded={open} aria-controls={open ? id : undefined} data-open={open ? "true" : "false"} onClick={() => { setOpen((o) => !o); }}>{row.last.body}</button>
    </Row>
  );
}

/** "Bot: Hi" is the bot's line, "Caller: Friday?" the other side's; anything else is theirs too. */
const lineOf = (raw: string): { who: "bot" | "peer"; text: string } => {
  if (raw.startsWith("Bot: ")) return { who: "bot", text: raw.slice(5) };
  if (raw.startsWith("Caller: ")) return { who: "peer", text: raw.slice(8) };
  return { who: "peer", text: raw };
};

function CallItem({ call, now, index }: { call: RecentCall; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const [open, setOpen] = useState(false);
  const bot = bots.get(call.bot_id);
  const botName = call.bot_id ? nameOf(call.bot_id) : call.bot_name;
  const peer = call.peer_label || t.caller;
  const who = botName || peer;
  const outcome = t.outcomes[call.outcome as keyof typeof t.outcomes] as string | undefined;
  return (
    <Row
      rowKey={`call:${call.call_id}`}
      index={index}
      bot={bot}
      fallbackName={who}
      source={t.source(who, call.duration_s > 0 ? t.callFor(t.minutes(call.duration_s)) : t.call)}
      time={agoWords(call.started_at, now)}
      after={
        open ? (
          <section className={s.thread} aria-label={t.transcript}>
            {call.transcript.length === 0 ? (
              <p className={s.hint}>{t.noTranscript}</p>
            ) : (
              <ul className={s.bubbles}>
                {call.transcript.map((raw, i) => {
                  const l = lineOf(raw);
                  return (
                    <li key={i} className={s.bubble} data-who={l.who}>
                      <span className={s.speaker}>{l.who === "bot" ? who : peer}</span>
                      {l.text}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : undefined
      }
    >
      <button type="button" className={s.title} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>{call.reason || t.callWith(peer)}</button>
      {outcome && <span className={s.source}>{outcome}</span>}
    </Row>
  );
}

function CaptureItem({ c, view, now, index }: { c: Capture; view: ReturnType<typeof useCaptures>; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const rows = useBotRows();
  const [picking, setPicking] = useState(c.botId === undefined);
  const bot = c.botId ? bots.get(c.botId) : undefined;
  const waiting = c.requestId !== undefined && view.waiting.has(c.requestId);
  const targets = (rows ?? []).filter((r) => r.sessionId);
  const sendable = canSend(c);
  const sent = c.requestId !== undefined;
  return (
    <Row
      rowKey={`capture:${c.id}`}
      index={index}
      bot={bot}
      fallbackName={t.you}
      source={t.source(c.botId ? nameOf(c.botId) : t.you, t.capture)}
      time={agoWords(c.at, now)}
      after={
        <div className={s.actions}>
          {picking && sendable ? (
            <div className={s.sendTo}>
              {targets.map((b) => (
                <button key={b.id} type="button" className={s.chip} onClick={() => { view.sendTo(c, b); setPicking(false); }}>{t.sendTo(b.name)}</button>
              ))}
            </div>
          ) : (
            <>
              {bot && sendable && <button type="button" className={s.chip} onClick={() => { view.sendTo(c, bot); }}>{t.sendAgain}</button>}
              {sendable && <button type="button" className={s.chip} onClick={() => { setPicking(true); }}>{t.sendToMenu}</button>}
            </>
          )}
          <button type="button" className={s.chip} onClick={() => { view.archive(c.id); }}>{t.archive}</button>
        </div>
      }
    >
      <p className={s.plainTitle}>{c.name}</p>
      {sent && <span className={s.status} data-tone={waiting ? "needs" : "good"}>{waiting ? t.sending : t.sent}</span>}
    </Row>
  );
}

function Captures({ now }: { now: number }) {
  const view = useCaptures();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (files: FileList | null) => {
    if (files && files.length > 0) view.add([...files]);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };
  return (
    <section
      className={s.drop}
      aria-label={t.captures}
      data-over={over ? "true" : "false"}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => { setOver(false); }}
      onDrop={onDrop}
    >
      <input ref={input} type="file" multiple className={s.hiddenInput} aria-label={t.addCapture} tabIndex={-1} onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
      {view.rows.length === 0 ? (
        <EmptyState title={t.capturesEmpty} body={t.dropHint} action={{ label: t.addCapture, onClick: () => { input.current?.click(); } }} />
      ) : (
        <>
          <p className={s.hint}>{t.dropHint}</p>
          <div className={s.actions}>
            <button type="button" className={s.chip} onClick={() => { input.current?.click(); }}>{t.addCapture}</button>
          </div>
          <ul className={s.list} aria-label={t.captures}>
            {view.rows.map((c, i) => <CaptureItem key={c.id} c={c} view={view} now={now} index={i} />)}
          </ul>
        </>
      )}
    </section>
  );
}

export function Messages() {
  const threads = useThreads();
  const calls = useCalls();
  const now = useShownAt();
  const [pick, setPick] = useState<Pick>("all");
  const navigate = useNavigate();
  const sheet = useUrlLayer("sheet");
  const options = [
    { id: "all", label: t.all },
    { id: "messages", label: t.filters.messages },
    { id: "calls", label: t.filters.calls },
    { id: "captures", label: t.filters.captures },
  ];
  const filters = <Filters options={options} value={pick} onChange={(id) => { setPick(id as Pick); }} />;
  if (pick === "captures") {
    return (
      <>
        {filters}
        <Captures now={now} />
      </>
    );
  }
  const lists = pick === "calls" ? calls : pick === "messages" ? threads : allLists(threads, calls);
  if (lists.error !== undefined) {
    return (
      <>
        {filters}
        <ErrorState what={pick === "calls" ? t.callsFailed : t.messagesFailed} why={lists.error} action={{ label: t.tryAgain, onClick: lists.retry }} />
      </>
    );
  }
  if (!lists.loaded) {
    return (
      <>
        {filters}
        <Skeleton loading onRetry={lists.retry}>{null}</Skeleton>
      </>
    );
  }
  if (pick === "calls" && calls.recent.length === 0) {
    return (
      <>
        {filters}
        {calls.reachable ? (
          <EmptyState title={t.callsEmpty} action={{ label: pages.actions.backToToday, onClick: () => { void navigate({ to: "/home" }); } }} />
        ) : (
          <EmptyState title={t.callsEmpty} body={t.callsSetupBody} action={{ label: t.callsSetup, onClick: () => { sheet.open("connected"); } }} />
        )}
      </>
    );
  }
  type Entry = { at: number; key: string; thread?: ThreadRow; call?: RecentCall };
  const entries: Entry[] = [
    ...(pick === "calls" ? [] : threads.rows.map((r) => ({ at: r.last.created, key: `thread:${r.thread}`, thread: r }))),
    ...(pick === "messages" ? [] : calls.recent.map((c) => ({ at: c.started_at, key: `call:${c.call_id}`, call: c }))),
  ].sort((a, b) => b.at - a.at);
  if (entries.length === 0) {
    return (
      <>
        {filters}
        <EmptyState title={pages.inbox.empty.messages} action={{ label: t.addCapture, onClick: () => { setPick("captures"); } }} />
      </>
    );
  }
  return (
    <>
      {filters}
      <ul className={s.list} aria-label={t.segment.messages}>
        {entries.map((e, i) => (e.thread ? <ThreadItem key={e.key} row={e.thread} now={now} index={i} /> : e.call ? <CallItem key={e.key} call={e.call} now={now} index={i} /> : null))}
      </ul>
    </>
  );
}
