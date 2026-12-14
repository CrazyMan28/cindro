/**
 * The composer (S05, DESIGN §6.5): an e3 well under the thread. Enter sends, Shift+Enter is a new
 * line, nothing sends while an IME composes. Send is always there (Queue while a turn runs, same
 * colour); Stop sits beside it only while a turn runs, and Ctrl+. or `/stop` stop too. Images come
 * from paste or the picker; the `/` menu, the Chat · Plan · Co-worker pill and the intent chip sit
 * around the field. Every send goes through the outbox (the thread shows its bubble).
 */
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { matchIntent, type Intent } from "../../copy/intents";
import { pages } from "../../copy/strings";
import {
  hasDesktop,
  usePlanMode,
  useRunSlash,
  useSeesImages,
  useSendMessage,
  useSlashSources,
  useStartCoworker,
  useSwitchBrain,
  focusTaken,
  useChatDraft,
  useFocusRequest,
} from "../../services/composer";
import type { YesNo } from "../../services/approvals";
import { haptic } from "../../services/haptics";
import { MAX_IMAGES, prepareImage, type PreparedImage } from "../../services/images";
import { useToasts } from "../../services/services";
import { IntentChip } from "../../ui/IntentChip";
import { AttachmentChips } from "./AttachmentChips";
import * as s from "./chat.css";
import { isImeEnter, parseSlash, slashGroups, slashOptionId, yesNoWord, type SlashItem } from "./slash";
import { SlashMenu } from "./SlashMenu";

interface Props {
  sid: string | undefined;
  botId: string;
  name: string;
  /** A turn is running: Send reads Queue and Stop shows. */
  working: boolean;
  /** The running model, for the "can't see images" hint. */
  model: string | undefined;
  /** The chat's last seq: a send's echo is a user message after it. */
  lastSeq: number;
  stop: () => void;
  /** `/y` and `/n` (S06): the newest live approval in this chat, when there is one. */
  yesNo?: YesNo | undefined;
  /** A card intent (S11): show that setup card in this chat instead of leaving it. */
  onCard?: ((kind: "pair") => void) | undefined;
}

/** The menu: open on a bare `/word`, or from Commands / Switch; `only` shows one group. */
interface Menu { only?: "brains" }

const SLASH_WORD = /^\/(\S*)$/;

export function Composer({ sid, botId, name, working, model, lastSeq, stop, yesNo, onCard }: Props) {
  const t = pages.chat.composer;
  const navigate = useNavigate();
  const { show } = useToasts();
  const [text, setText] = useChatDraft(sid, `bot:${botId}`);
  const [images, setImages] = useState<readonly PreparedImage[]>([]);
  const [forced, setForced] = useState<Menu | undefined>(undefined);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // Asked to from elsewhere (S12: Ask Cindro from the sheet): take focus once, on screen.
  const wantsFocus = useFocusRequest(`bot:${botId}`);
  useEffect(() => {
    if (!wantsFocus) return;
    fieldRef.current?.focus();
    focusTaken(`bot:${botId}`);
  }, [wantsFocus, botId]);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuId = useId();

  const sources = useSlashSources();
  const sendMessage = useSendMessage(sid, lastSeq, working);
  const stopTurn = () => {
    haptic("stop");
    stop();
  };
  const runSlash = useRunSlash(sid, (prompt) => { sendMessage(prompt); }, stopTurn);
  const switchBrain = useSwitchBrain(sid);
  const plan = usePlanMode(sid);
  const startCoworker = useStartCoworker();
  const sees = useSeesImages(model);

  // ---- the / menu
  const word = SLASH_WORD.exec(text);
  const typedOpen = word !== null && !dismissed;
  const menu: Menu | undefined = forced ?? (typedOpen ? {} : undefined);
  const open = menu !== undefined;
  const only = menu?.only;
  const filter = forced ? "" : (word?.[1] ?? "");
  const groups = useMemo(() => {
    if (!open) return [];
    const all = slashGroups(sources, filter, yesNo !== undefined);
    return only === "brains" ? all.filter((g) => g.name === pages.chat.slash.brains) : all;
  }, [open, only, sources, filter, yesNo]);
  const items = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = items.length > 0 ? items[Math.min(activeIndex, items.length - 1)] : undefined;

  const closeMenu = () => {
    setForced(undefined);
    setDismissed(true);
  };
  const edit = (next: string) => {
    setText(next);
    setDismissed(false);
    setActiveIndex(0);
  };
  const clear = () => {
    setText("");
    setImages([]);
    setForced(undefined);
    setDismissed(false);
    setActiveIndex(0);
  };

  const pick = (it: SlashItem) => {
    const p = it.pick;
    switch (p.kind) {
      case "insert":
        setForced(undefined);
        edit(p.text);
        fieldRef.current?.focus();
        return;
      case "navigate":
        clear();
        void navigate({ to: p.to });
        return;
      case "bot":
        clear();
        void navigate({ to: "/team/$botId", params: { botId: p.id } });
        return;
      case "brain":
        switchBrain(p.brain, p.model);
        setText("");
        setForced(undefined);
        setDismissed(false);
        return;
    }
  };

  // ---- intent chip
  const intent = menu ? undefined : matchIntent(text);
  // Opening a place keeps the draft: the chat is still there when you come back.
  const openIntent = (i: Intent) => {
    if (i.card && onCard) {
      onCard(i.card);
      return;
    }
    if (i.sheet) void navigate({ to: i.to, search: { sheet: i.sheet } });
    else void navigate({ to: i.to });
  };

  // ---- send
  const submit = () => {
    const body = text.trim();
    if (!body && images.length === 0) return;
    const answer = images.length === 0 && yesNo ? yesNoWord(body) : undefined;
    if (yesNo && answer) {
      yesNo[answer]();
      clear();
      return;
    }
    const action = images.length === 0 ? parseSlash(body, sources) : { kind: "text" as const };
    if (action.kind === "text") sendMessage(body, images);
    else runSlash(action);
    clear();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (items.length === 0) return;
        const at = Math.min(activeIndex, items.length - 1);
        setActiveIndex((at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && active && !isImeEnter(e.nativeEvent)) {
        e.preventDefault();
        // A whole `/y` or `/n` answers the approval at once; anything else picks from the menu.
        if (yesNo && yesNoWord(text.trim())) submit();
        else pick(active);
        return;
      }
    }
    // Tab opens the chip only with the caret at the end, so Tab still leaves a field mid-edit.
    const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length;
    if (e.key === "Tab" && !e.shiftKey && intent && atEnd) {
      e.preventDefault();
      openIntent(intent);
      return;
    }
    if (e.key !== "Enter" || e.shiftKey) return;
    // An IME turns Enter into "pick this word": never send then.
    if (isImeEnter(e.nativeEvent)) return;
    e.preventDefault();
    submit();
  };

  // ---- images
  const addFiles = (files: readonly File[]) => {
    const pics = files.filter((f) => f.type.startsWith("image/"));
    if (pics.length === 0) return;
    const room = MAX_IMAGES - images.length;
    if (pics.length > room) show(t.tooMany(MAX_IMAGES));
    for (const f of pics.slice(0, Math.max(0, room))) {
      prepareImage(f).then(
        (img) => { setImages((cur) => (cur.length < MAX_IMAGES ? [...cur, img] : cur)); },
        () => { show(t.imageFailed(f.name)); },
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
  return (
    <div className={s.dock}>
      {menu && <SlashMenu id={menuId} groups={groups} active={active?.key} filter={filter} onPick={pick} />}
      {intent && <IntentChip label={intent.label} onOpen={() => { openIntent(intent); }} />}
      <div className={s.composer}>
        <AttachmentChips images={images} onRemove={(i) => { setImages((cur) => cur.filter((_, j) => j !== i)); }} />
        {blind && (
          <p className={s.hint}>
            <span>{t.blind(name)}</span>
            <button type="button" className={s.linkButton} onClick={() => { setForced({ only: "brains" }); }}>{t.switchBrain}</button>
          </p>
        )}
        <textarea
          ref={fieldRef}
          className={s.field}
          rows={1}
          role="combobox"
          aria-label={t.label(name)}
          aria-expanded={menu !== undefined}
          aria-controls={menuId}
          aria-autocomplete="list"
          {...(menu && active ? { "aria-activedescendant": slashOptionId(menuId, active.key) } : {})}
          placeholder={t.placeholder(name)}
          value={text}
          onChange={(e) => { edit(e.target.value); }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className={s.composerRow}>
          <ModePill sid={sid} botId={botId} plan={plan} startCoworker={startCoworker} />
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
            <span aria-hidden="true">/</span>
          </button>
          <span className={s.grow} />
          {working && (
            <button type="button" className={s.stopTurn} onClick={stopTurn}>
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2.5" fill="currentColor" /></svg>
              <span>{pages.chat.stop}</span>
            </button>
          )}
          <button type="button" className={s.send} aria-label={busyLabel} onClick={submit}>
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
            <span aria-hidden="true">{busyLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function ModePill({
  sid,
  botId,
  plan,
  startCoworker,
}: {
  sid: string | undefined;
  botId: string;
  plan: ReturnType<typeof usePlanMode>;
  startCoworker: ReturnType<typeof useStartCoworker>;
}) {
  const t = pages.chat.composer;
  const navigate = useNavigate();
  const disabled = !sid || plan.busy;
  return (
    <>
      <div role="group" aria-label={t.modes} className={s.modes}>
        <button
          type="button"
          className={s.mode}
          aria-pressed={plan.mode === "chat"}
          disabled={disabled || plan.everywhere}
          onClick={() => { if (plan.mode !== "chat") plan.set("chat"); }}
        >
          {t.chat}
        </button>
        <button
          type="button"
          className={s.mode}
          aria-pressed={plan.mode === "plan"}
          disabled={disabled}
          onClick={() => { if (plan.mode !== "plan") plan.set("plan"); }}
        >
          {t.plan}
        </button>
        {hasDesktop() && (
          <button
            type="button"
            className={s.mode}
            aria-pressed={false}
            onClick={() => {
              startCoworker((sessionId) => { void navigate({ to: "/team/$botId/s/$sessionId", params: { botId, sessionId } }); });
            }}
          >
            {t.coworker}
          </button>
        )}
      </div>
      {plan.everywhere && <span className={s.modeNote}>{t.planEverywhere}</span>}
    </>
  );
}
