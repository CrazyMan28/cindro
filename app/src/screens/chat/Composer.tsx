/**
 * The composer (S05, DESIGN §6.5): an e3 well under the thread. Enter sends, Shift+Enter is a new
 * line, nothing sends while an IME composes. Send is always there (Queue while a turn runs, same
 * colour); Stop sits beside it only while a turn runs, and Ctrl+. or `/stop` stop too. Images come
 * from paste or the picker; the `/` menu, the Chat · Plan · Co-worker pill and the intent chip sit
 * around the field. Every send goes through the outbox (the thread shows its bubble).
 */
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { matchIntent, type Intent } from "../../copy/intents";
import { cards, pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import {
  hasDesktop,
  usePlanMode,
  useRefreshSlash,
  useRunSlash,
  useSeesImages,
  useSendMessage,
  useSlashSources,
  useStartCoworker,
  useSwitchBrain,
  useDraft,
  useDraftFocus,
  useVision,
} from "../../services/composer";
import type { YesNo } from "../../services/approvals";
import { MAX_IMAGES, prepareImage, type PreparedImage } from "../../services/images";
import { useConnection, useToasts } from "../../services/services";
import { useToastLift } from "../../services/toastLift";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { useUrlLayer } from "../../shell/urlLayer";
import { IntentChip } from "../../ui/IntentChip";
import { AttachmentChips } from "./AttachmentChips";
import * as s from "./chat.css";
import { parseSlash, SLASH_WORD, slashGroups, slashOptionId, type SlashItem, type SlashSource, withPick, yesNoWord } from "../../services/slash";
import { isImeEnter } from "../../ui/keys";
import { SlashMenu } from "./SlashMenu";

interface Props {
  sid: string | undefined;
  botId: string;
  /** This is the bot's one chat (no session in the URL): its draft is kept before Core names it. */
  oneChat?: boolean;
  name: string;
  /** A turn is running: Send reads Queue and Stop shows. */
  working: boolean;
  /** Stop was pressed and Core hasn't ended the turn yet: "Stopping…". */
  stopping: boolean;
  /** The running model, for the "can't see images" hint. */
  model: string | undefined;
  /** Your last message in this chat: Up in an empty field brings it back to edit. */
  lastMine: string | undefined;
  stop: () => void;
  /** `/y` and `/n` (S06): the newest live approval in this chat, when there is one. */
  yesNo?: YesNo | undefined;
  /** A message you typed (S06): a talker's open question closes on it, and reads as your answer. */
  onTyped?: ((text: string) => void) | undefined;
  /** A card intent (S11): show that setup card in this chat instead of leaving it. */
  onCard?: ((kind: "pair") => void) | undefined;
}

/** The menu: open on a bare `/word`, or from Commands / Switch; `only` shows one group. */
interface Menu { only?: "brains"; visionFirst?: boolean }

/** Whether this webview sizes a field to its content (WebKitGTK builds may not). */
const sizesItself = () => typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

export function Composer({ sid, botId, oneChat = false, name, working, stopping, model, lastMine, stop, yesNo, onTyped, onCard }: Props) {
  const t = pages.chat.composer;
  const navigate = useNavigate();
  const { show } = useToasts();
  const [text, setText] = useDraft(sid, oneChat ? `bot:${botId}` : undefined);
  const [images, setImages] = useState<readonly PreparedImage[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [forced, setForced] = useState<Menu | undefined>(undefined);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [arrowed, setArrowed] = useState(false);
  /** The source of a `/name` picked from the menu, until that word is edited. */
  const [picked, setPicked] = useState<SlashSource | undefined>(undefined);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // S10: an Ask pick that put words here asks for the field's focus; S12: so does Ask Cindro from
  // the sheet, by the chat's early key when it didn't know the session yet.
  useDraftFocus(sid, fieldRef, oneChat ? `bot:${botId}` : undefined);
  const dockRef = useRef<HTMLDivElement>(null);
  useToastLift(dockRef);
  // What the async paths (a picture read, a /word run) see: the latest, not their render's.
  const textRef = useRef(text);
  const imagesRef = useRef<readonly PreparedImage[]>([]);
  const preparingRef = useRef(0);
  const sendWhenReady = useRef(false);
  useEffect(() => { textRef.current = text; }, [text]);
  // Where the webview can't size the field to its content, size it from script (up to its CSS max).
  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el || sizesItself()) return;
    el.style.height = "auto";
    el.style.height = `${String(el.scrollHeight)}px`;
  }, [text]);
  const menuId = useId();
  const { state: link } = useConnection();
  const online = link === "connected";

  const sources = useSlashSources();
  const sendMessage = useSendMessage(sid);
  // A chat's Stop buzzes nothing: the one heavy tick is STOP everything's (DESIGN §8.4).
  const stopTurn = stop;
  const runSlash = useRunSlash(sid, (prompt) => { sendMessage(prompt); }, stopTurn);
  const [running, setRunning] = useState(false);
  const switchBrain = useSwitchBrain(sid);
  const plan = usePlanMode(sid);
  const coworker = useStartCoworker();
  const sees = useSeesImages(model);
  const vision = useVision();
  const calm = useReducedMotion();

  // ---- the / menu
  const word = SLASH_WORD.exec(text);
  const typedOpen = word !== null && !dismissed;
  const menu: Menu | undefined = forced ?? (typedOpen ? {} : undefined);
  const open = menu !== undefined;
  const only = menu?.only;
  const filter = word?.[1] ?? "";
  const visionFirst = menu?.visionFirst === true;
  const groups = useMemo(() => {
    if (!open) return [];
    const all = slashGroups(sources, filter, { now: model, sees: vision, visionFirst, approving: yesNo !== undefined });
    return only === "brains" ? all.filter((g) => g.name === pages.chat.slash.brains) : all;
  }, [open, only, sources, filter, model, vision, visionFirst, yesNo]);
  useRefreshSlash(open);
  const items = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = items.length > 0 ? items[Math.min(activeIndex, items.length - 1)] : undefined;

  const closeMenu = () => {
    setForced(undefined);
    setDismissed(true);
    setArrowed(false);
  };
  const edit = (next: string) => {
    setText(next);
    textRef.current = next;
    setDismissed(false);
    setActiveIndex(0);
    setArrowed(false);
    // Typing drives the menu: only the Brains list from Switch stays open over your words.
    setForced((f) => (f?.only === "brains" ? f : undefined));
    if (picked && !next.startsWith(`/${picked.name}`)) setPicked(undefined);
  };
  const putImages = (next: readonly PreparedImage[]) => {
    imagesRef.current = next;
    setImages(next);
  };
  const clear = () => {
    edit("");
    putImages([]);
    setPicked(undefined);
    sendWhenReady.current = false;
  };
  /** A pick leaves the draft alone; only the `/word` that opened the menu goes. */
  const dropSlashWord = () => {
    if (SLASH_WORD.test(text)) edit("");
    closeMenu();
    setDismissed(false);
  };

  const pick = (it: SlashItem) => {
    const p = it.pick;
    switch (p.kind) {
      case "insert": {
        const next = withPick(text, p.text);
        setText(next);
        textRef.current = next;
        setForced(undefined);
        setDismissed(true);
        setArrowed(false);
        setPicked(it.from);
        fieldRef.current?.focus();
        return;
      }
      case "navigate":
        dropSlashWord();
        void navigate({ to: p.to });
        return;
      case "bot":
        dropSlashWord();
        void navigate({ to: "/team/$botId", params: { botId: p.id } });
        return;
      case "brain":
        switchBrain(p.brain, p.model);
        dropSlashWord();
        fieldRef.current?.focus();
        return;
    }
  };

  // ---- intent chip
  const intent = menu ? undefined : matchIntent(text);
  // Opening a place keeps the draft: the chat is still there when you come back.
  const openIntent = (i: Intent) => {
    if (i.card && onCard) {
      // The card is the answer: the words that asked for it go, and so does the chip.
      onCard(i.card);
      setText("");
      return;
    }
    if (i.sheet) void navigate({ to: i.to, search: { sheet: i.sheet } });
    else void navigate({ to: i.to });
  };

  // ---- send
  const submit = () => {
    if (running) return;
    const body = textRef.current.trim();
    const pics = imagesRef.current;
    // Nothing sends before the chat knows its session (Core's bots.standing, a moment after it
    // opens) or while a picture is still being read: Enter then sends once both are ready.
    if (!sid || preparingRef.current > 0) {
      sendWhenReady.current = true;
      return;
    }
    if (!body && pics.length === 0) return;
    // A whole `/y` or `/n` answers this chat's approval (S06); it is never a message to the bot.
    const answer = pics.length === 0 ? yesNoWord(body) : undefined;
    if (answer) {
      if (yesNo) yesNo[answer]();
      else show(cards.nothingWaiting);
      clear();
      return;
    }
    const action = pics.length === 0 ? parseSlash(body, sources, picked) : { kind: "text" as const };
    if (action.kind === "text") {
      onTyped?.(body);
      sendMessage(body, pics);
      clear();
      return;
    }
    if (action.kind !== "stop") {
      const cmd = body.split(/\s/, 1)[0] ?? body;
      if (!online) {
        show(t.needsCore(cmd));
        return;
      }
      if (action.kind === "agent" && !action.args) {
        show(t.agentTask(cmd));
        return;
      }
    }
    // The text stays until the /word worked; then it clears, unless you typed on meanwhile.
    setRunning(true);
    void runSlash(action).then((ok) => {
      setRunning(false);
      if (ok && textRef.current.trim() === body) clear();
    });
  };

  const submitRef = useRef(submit);
  useEffect(() => { submitRef.current = submit; });
  useEffect(() => {
    if (!sid || preparingRef.current > 0 || !sendWhenReady.current) return;
    sendWhenReady.current = false;
    submitRef.current();
  }, [sid]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // An IME owns every key while it composes (arrows pick candidates, Esc cancels, Enter commits).
    if (isImeEnter(e.nativeEvent)) return;
    if (menu) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (items.length === 0) return;
        const at = Math.min(activeIndex, items.length - 1);
        setActiveIndex((at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
        setArrowed(true);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
        return;
      }
      // Enter picks for a `/word` (or after the arrows); plain words still send.
      const forWord = text.trim() === "" || text.startsWith("/") || arrowed;
      if (e.key === "Enter" && !e.shiftKey && active && forWord) {
        e.preventDefault();
        // A whole `/y` or `/n` answers the approval at once (S06); anything else picks from the menu.
        if (yesNoWord(text.trim()) && !arrowed) {
          closeMenu();
          submit();
          return;
        }
        // Typed in full, a command that needs nothing after it runs at once.
        if (active.runsAlone && word && active.label === `/${word[1] ?? ""}` && !arrowed) {
          setPicked(active.from);
          closeMenu();
          submit();
          return;
        }
        pick(active);
        return;
      }
    }
    if (e.key === "ArrowUp" && !e.shiftKey && text === "" && lastMine) {
      e.preventDefault();
      edit(lastMine);
      return;
    }
    // Tab opens the chip only with the caret at the end, so Tab still leaves a field mid-edit.
    const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length;
    if (e.key === "Tab" && !e.shiftKey && intent && atEnd) {
      e.preventDefault();
      openIntent(intent);
      return;
    }
    if (e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    submit();
  };

  // ---- images
  const addFiles = (files: readonly File[]) => {
    const pics = files.filter((f) => f.type.startsWith("image/"));
    if (pics.length === 0) return;
    // Pictures still being read count against the four.
    const room = MAX_IMAGES - imagesRef.current.length - preparingRef.current;
    if (pics.length > room) show(t.tooMany(MAX_IMAGES));
    const take = pics.slice(0, Math.max(0, room));
    preparingRef.current += take.length;
    setPreparing(preparingRef.current);
    for (const f of take) {
      const settled = () => {
        preparingRef.current -= 1;
        setPreparing(preparingRef.current);
        if (preparingRef.current === 0 && sendWhenReady.current) {
          sendWhenReady.current = false;
          // The latest render's submit: the session may have become known since this picture came.
          submitRef.current();
        }
      };
      prepareImage(f).then(
        (img) => {
          if (imagesRef.current.length < MAX_IMAGES) putImages([...imagesRef.current, img]);
          settled();
        },
        () => {
          show(t.imageFailed(f.name));
          settled();
        },
      );
    }
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.items)
      .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
      .map((i) => i.getAsFile())
      .filter((f): f is File => f !== null);
    if (files.length === 0) return;
    e.preventDefault();
    addFiles(files);
  };
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (hasFiles(e)) e.preventDefault();
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    addFiles(Array.from(e.dataTransfer.files));
  };

  // ---- Ctrl+. stops the turn from anywhere in the chat
  const stopRef = useRef(stopTurn);
  useEffect(() => { stopRef.current = stopTurn; });
  useEffect(() => {
    if (!working) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ".") {
        e.preventDefault();
        stopRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [working]);

  const blind = images.length > 0 && sees === false;
  const busyLabel = working ? t.queue : t.send;
  const pop = {
    initial: calm ? { opacity: 0 } : { opacity: 0, scale: 0.9 },
    animate: { opacity: 1, scale: 1 },
    exit: calm ? { opacity: 0, transition: motion.fade } : { opacity: 0, scale: 0.9, transition: motion.tap },
    transition: reduced(motion.land, calm),
  };
  return (
    <div className={s.dock} ref={dockRef} data-dock="composer">
      <AnimatePresence>
        {menu && <SlashMenu key="slash" id={menuId} groups={groups} active={active?.key} filter={filter} onPick={pick} />}
      </AnimatePresence>
      <AnimatePresence>
        {intent && (
          <m.div key="intent" {...pop} style={{ alignSelf: "flex-start" }}>
            <IntentChip label={intent.label} onOpen={() => { openIntent(intent); }} />
          </m.div>
        )}
      </AnimatePresence>
      <div className={s.composer} data-part="well" onDragOver={onDragOver} onDrop={onDrop}>
        <PlanNote from={plan.from} />
        <AttachmentChips images={images} onRemove={(i) => { putImages(imagesRef.current.filter((_, j) => j !== i)); }} />
        {preparing > 0 && <p role="status" className={s.fieldNote}>{t.adding}</p>}
        {blind && (
          <p className={s.hint}>
            <EyeOff />
            <span>{t.blind(name)}</span>
            <button
              type="button"
              className={s.softPill}
              onClick={() => {
                setForced({ only: "brains", visionFirst: true });
                setDismissed(false);
                fieldRef.current?.focus();
              }}
            >
              {t.switchBrain}
            </button>
          </p>
        )}
        <textarea
          ref={fieldRef}
          className={s.field}
          rows={1}
          role="combobox"
          aria-label={t.label(name)}
          aria-expanded={menu !== undefined}
          {...(menu ? { "aria-controls": menuId } : {})}
          aria-autocomplete="list"
          {...(menu && active ? { "aria-activedescendant": slashOptionId(menuId, active.key) } : {})}
          placeholder={t.placeholder(name)}
          value={text}
          onChange={(e) => { edit(e.target.value); }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className={s.composerRow}>
          <div className={s.composerTools}>
            <ModePill sid={sid} botId={botId} plan={plan} coworker={coworker} />
            <button type="button" className={s.iconButton} aria-label={t.addImage} onClick={() => { fileRef.current?.click(); }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3.5" y="5" width="17" height="14" rx="3" />
                <circle cx="9" cy="10" r="1.6" />
                <path d="m20.5 16-5-5-8 8" />
              </svg>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              aria-label={t.attach}
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className={s.iconButton}
              aria-label={t.commands}
              aria-expanded={forced !== undefined}
              onClick={() => {
                if (forced) closeMenu();
                else setForced({});
                fieldRef.current?.focus();
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
                <path d="m14 8-4 8" />
              </svg>
            </button>
          </div>
          <div className={s.composerActions}>
            <AnimatePresence initial={false}>
              {working && (
                <m.button
                  key="stop"
                  type="button"
                  className={s.stopTurn}
                  // Named for this reply, apart from the top bar's STOP that stops everything (S04).
                  aria-label={stopping ? pages.chat.stopping : pages.chat.stopReply}
                  aria-keyshortcuts="Control+."
                  onClick={stopTurn}
                  disabled={stopping}
                  {...pop}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2.5" fill="currentColor" /></svg>
                  <span className={s.actionWord}>{stopping ? pages.chat.stopping : pages.chat.stop}</span>
                </m.button>
              )}
            </AnimatePresence>
            <m.button layout={!calm} type="button" className={s.send} aria-label={busyLabel} onClick={submit} disabled={!sid} transition={reduced(motion.card, calm)}>
              {/* Send and Queue cross-fade in one grid cell: the leaving face overlaps the new one in
                  place, with no inline <style> for the strict style-src to block (S04's CSP rule). */}
              <span className={s.sendStack}>
                <AnimatePresence initial={false}>
                  <m.span
                    key={working ? "queue" : "send"}
                    className={s.sendFace}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={motion.fade}
                  >
                    {working ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="8.5" />
                        <path d="M12 7.5V12l3 2" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 19V5M6 11l6-6 6 6" />
                      </svg>
                    )}
                    <span className={s.actionWord} aria-hidden="true">{busyLabel}</span>
                  </m.span>
                </AnimatePresence>
              </span>
            </m.button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EyeOff() {
  return (
    <svg className={s.noteGlyph} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.9 3.4M6.4 7.6C4.4 9 3 11 2.5 12c1 1.5 4.5 6 9.5 6a9.6 9.6 0 0 0 4.2-1" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );
}

/** Why this chat can't leave plan mode: its parent chat, or every chat (with Safety, where it is turned off). */
function PlanNote({ from }: { from: "parent" | "everywhere" | undefined }) {
  const t = pages.chat.composer;
  const sheet = useUrlLayer("sheet");
  if (!from) return null;
  return (
    <p className={s.fieldNote}>
      <svg className={s.noteGlyph} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
        <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
      </svg>
      <span>{from === "parent" ? t.planParent : t.planEverywhere}</span>
      {from === "everywhere" && (
        <button type="button" className={s.softPill} onClick={() => { sheet.open("safety"); }}>
          {t.openSafety}
        </button>
      )}
    </p>
  );
}

function ModePill({
  sid,
  botId,
  plan,
  coworker,
}: {
  sid: string | undefined;
  botId: string;
  plan: ReturnType<typeof usePlanMode>;
  coworker: ReturnType<typeof useStartCoworker>;
}) {
  const t = pages.chat.composer;
  const navigate = useNavigate();
  const disabled = !sid || plan.busy;
  return (
    <div role="group" aria-label={t.modes} className={s.chatModes}>
      <button
        type="button"
        className={s.chatMode}
        aria-pressed={plan.mode === "chat"}
        disabled={disabled || plan.everywhere}
        onClick={() => { if (plan.mode !== "chat") plan.set("chat"); }}
      >
        {t.chat}
      </button>
      <button
        type="button"
        className={s.chatMode}
        aria-pressed={plan.mode === "plan"}
        disabled={disabled}
        onClick={() => { if (plan.mode !== "plan") plan.set("plan"); }}
      >
        {t.plan}
      </button>
      {hasDesktop() && (
        <button
          type="button"
          className={s.chatMode}
          disabled={coworker.starting}
          onClick={() => {
            coworker.start((sessionId) => { void navigate({ to: "/team/$botId/s/$sessionId", params: { botId, sessionId } }); });
          }}
        >
          {t.coworker}
        </button>
      )}
    </div>
  );
}
