/**
 * Messages & calls (S09, DESIGN §6.8): bots' messages to you as one row per thread (opened in
 * place, read, replied to), recent calls with their transcripts, and Captures: files you dropped
 * here, each sent to a bot's chat. With no phone server, Calls leads to setting one up.
 */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { FileText, Image as ImageIcon } from "lucide-react";
import { AnimatePresence, motion as m } from "motion/react";
import { type DragEvent, useId, useRef, useState } from "react";
import { motion, reduced } from "../../design/motion";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { inbox as t, pages } from "../../copy/strings";
import type { RecentCall } from "../../protocol/contractA/methods/inbox";
import { useBotRows } from "../../services/bots";
import { agoWords, allLists, canSend, type Capture, type CaptureVia, type CaptureView, previewOf, type ThreadRow, useBotName, useBotsById, useCalls, useCaptures, useChatWork, useCoarsePointer, useThread, useThreads } from "../../services/inbox";
import { useMinuteNow } from "../../services/home";
import type { AppSearch } from "../../routes/search";
import { useUrlLayer } from "../../shell/urlLayer";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import { Filters } from "./Filters";
import { Chevron, Row, RowList, Unfold } from "./Row";
import * as s from "./inbox.css";

type Pick = "all" | "messages" | "calls" | "captures";

function Thread({ row, id }: { row: ThreadRow; id: string }) {
  const { loaded, messages, reply } = useThread(row);
  const nameOf = useBotName();
  const still = useReducedMotion();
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
            {/* A new bubble (your reply, their answer) lands; the ones already there don't. */}
            <AnimatePresence initial={false}>
              {messages.map((msg) => {
                const who = speaker(msg.from, msg.sender_name);
                return (
                  <m.li
                    key={`${String(msg.id)}:${msg.body}`}
                    className={s.bubble}
                    data-mine={msg.from === "user" ? "true" : "false"}
                    initial={{ opacity: 0, scale: still ? 1 : 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={reduced(motion.land, still)}
                  >
                    {who && <span className={s.speaker}>{who}</span>}
                    {msg.body}
                  </m.li>
                );
              })}
            </AnimatePresence>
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
      after={<Unfold open={open} wide><Thread row={row} id={id} /></Unfold>}
    >
      <button type="button" className={s.title} aria-expanded={open} aria-controls={open ? id : undefined} data-open={open ? "true" : "false"} onClick={() => { setOpen((o) => !o); }}>
        <span className={s.titleText}>{row.last.body}</span>
        <Chevron />
      </button>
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
        <Unfold open={open} wide>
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
        </Unfold>
      }
    >
      <button type="button" className={s.title} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
        <span className={s.titleText}>{call.reason || t.callWith(peer)}</span>
        <Chevron />
      </button>
      {outcome && <span className={s.source}>{outcome}</span>}
    </Row>
  );
}

/** A capture not yet with a bot wears its file's glyph, not a face. */
function CaptureGlyph({ c }: { c: Capture }) {
  const preview = previewOf(c.id);
  if (preview) return <img className={s.glyph} src={preview} alt="" />;
  const Glyph = /\.(png|jpe?g|gif|webp|bmp)$/i.test(c.name) ? ImageIcon : FileText;
  return <span className={s.glyph} aria-hidden="true"><Glyph size={tokens.size.glyph} /></span>;
}

export function CaptureItem({ c, view, now, index }: { c: Capture; view: CaptureView; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const { rows } = useBotRows();
  const [picking, setPicking] = useState(c.botId === undefined);
  const bot = c.botId ? bots.get(c.botId) : undefined;
  const work = useChatWork(bot?.sessionId);
  const titleId = useId();
  const waiting = c.requestId !== undefined && c.failed === undefined && view.waiting.has(c.requestId);
  const targets = (rows ?? []).filter((r) => r.sessionId);
  const sendable = canSend(c);
  const sent = c.requestId !== undefined && c.failed === undefined;
  const canRetry = c.requestId !== undefined;
  const again = bot?.sessionId && sendable ? bot : undefined;
  const words = [c.botId ? nameOf(c.botId) : t.you, t.capture, ...(c.via ? [t.via[c.via]] : [])];
  return (
    <Row
      rowKey={`capture:${c.id}`}
      index={index}
      bot={bot}
      fallbackName={t.you}
      {...(bot ? {} : { icon: <CaptureGlyph c={c} /> })}
      source={words.join(" · ")}
      time={agoWords(c.at, now)}
      after={
        <div className={s.actions}>
          {c.failed !== undefined ? (
            <>
              {canRetry && <button type="button" className={s.chip} aria-describedby={titleId} onClick={() => { view.retry(c); }}>{t.retry}</button>}
              <button type="button" className={s.chip} aria-describedby={titleId} onClick={() => { view.discard(c); setPicking(true); }}>{t.discard}</button>
            </>
          ) : picking && sendable ? (
            <div className={s.sendTo} role="group" aria-label={t.sendToMenu}>
              {targets.map((b) => (
                <button key={b.id} type="button" className={s.faceButton} aria-label={t.sendTo(b.name)} title={t.sendTo(b.name)} onClick={() => { view.sendTo(c, b); setPicking(false); }}>
                  <Face name={b.name} body={b.body} color={b.color || tokens.color.mut} state="idle" size={tokens.size.faceRow} botId={b.id} />
                </button>
              ))}
            </div>
          ) : (
            <>
              {again && <button type="button" className={s.chip} aria-describedby={titleId} onClick={() => { view.sendTo(c, again); }}>{t.sendAgain}</button>}
              {sendable && <button type="button" className={s.chip} aria-describedby={titleId} onClick={() => { setPicking(true); }}>{t.sendToMenu}</button>}
            </>
          )}
          <button type="button" className={s.chip} aria-describedby={titleId} onClick={() => { view.archive(c.id); }}>{t.archive}</button>
        </div>
      }
    >
      <p id={titleId} className={s.plainTitle}>{c.name}</p>
      {c.failed !== undefined ? (
        <span className={s.status} data-tone="bad" role="status">{t.didntSend(c.failed)}</span>
      ) : sent ? (
        <span className={s.status} data-tone={waiting ? "needs" : "good"}>{waiting ? t.sending : work ? t.working(work) : t.sent}</span>
      ) : null}
    </Row>
  );
}

function Captures({ now, view }: { now: number; view: CaptureView }) {
  const input = useRef<HTMLInputElement>(null);
  const coarse = useCoarsePointer();
  const [over, setOver] = useState(false);
  const take = (files: FileList | null, via: CaptureVia) => {
    if (files && files.length > 0) view.add([...files], via);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    take(e.dataTransfer.files, "drop");
  };
  const hint = coarse ? t.dropHintTouch : t.dropHint;
  return (
    <section
      className={s.drop}
      aria-label={t.captures}
      data-over={over ? "true" : "false"}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => { setOver(false); }}
      onDrop={onDrop}
    >
      <input ref={input} type="file" multiple className={s.hiddenInput} aria-label={t.addCapture} tabIndex={-1} onChange={(e) => { take(e.target.files, "picker"); e.target.value = ""; }} />
      {view.rows.length === 0 ? (
        <EmptyState title={t.capturesEmpty} body={hint} action={{ label: t.addCapture, onClick: () => { input.current?.click(); } }} />
      ) : (
        <>
          <p className={s.hint}>{hint}</p>
          <div className={s.actions}>
            <button type="button" className={s.chip} onClick={() => { input.current?.click(); }}>{t.addCapture}</button>
          </div>
          <RowList label={t.captures}>
            {view.rows.map((c, i) => <CaptureItem key={c.id} c={c} view={view} now={now} index={i} />)}
          </RowList>
        </>
      )}
    </section>
  );
}

/** A deep link to a capture opens on Captures; anything else on All. */
const pickFor = (row: string | undefined): Pick => (row?.startsWith("capture:") ? "captures" : "all");

export function Messages() {
  const threads = useThreads();
  const calls = useCalls();
  const captures = useCaptures();
  const now = useMinuteNow();
  const search: AppSearch = useSearch({ strict: false });
  const [pick, setPick] = useState<Pick>(() => pickFor(search.row));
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
        <Captures now={now} view={captures} />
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
  type Entry = { at: number; key: string; thread?: ThreadRow; call?: RecentCall; capture?: Capture };
  const entries: Entry[] = [
    ...(pick === "calls" ? [] : threads.rows.map((r) => ({ at: r.last.created, key: `thread:${r.thread}`, thread: r }))),
    ...(pick === "messages" ? [] : calls.recent.map((c) => ({ at: c.started_at, key: `call:${c.call_id}`, call: c }))),
    ...(pick === "all" ? captures.rows.map((c) => ({ at: c.at, key: `capture:${c.id}`, capture: c })) : []),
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
      <RowList label={t.segment.messages}>
        {entries.map((e, i) =>
          e.thread ? <ThreadItem key={e.key} row={e.thread} now={now} index={i} /> : e.call ? <CallItem key={e.key} call={e.call} now={now} index={i} /> : e.capture ? <CaptureItem key={e.key} c={e.capture} view={captures} now={now} index={i} /> : null,
        )}
      </RowList>
    </>
  );
}
