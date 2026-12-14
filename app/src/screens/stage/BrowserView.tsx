/**
 * L02 the Browser stage: the bot's browser on its computer, as Core reads it (`desktop.browser`):
 * its tabs, the address, and the page's picture, read every 2 s while shown. While you hold the
 * controls you can go somewhere, go back and forward, reload, open, switch and close tabs, scroll
 * with the wheel, and click or type into what's on the page (Page). Without them it says why.
 */
import { motion as m } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { stageWords } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import type { Takeover } from "../../protocol/contractA/methods/desktop";
import { qk } from "../../query/keys";
import { addressFor, browserRefusal, useBrowserChanges, useBrowserNodes, useBrowserPage, useBrowserTabs, type PageNode } from "../../services/browser";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { ControlsButton, type Controls } from "./ControlsButton";
import * as s from "./stage.css";

const t = stageWords.browser;
/** One wheel turn scrolls the page this far (CSS px). */
const SCROLL = 600;
/** Wheel turns the same way closer together than this are one scroll. */
const WHEEL_GAP_MS = 250;

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function BrowserView({ botId, name, takeover, controls }: { botId: string; name: string; takeover: Takeover | undefined; controls: Controls }) {
  const reducedMotion = useReducedMotion();
  const held = takeover?.held_by_you === true;
  const someoneElse = takeover?.user_control === true && !held;
  const page = useBrowserPage(botId);
  const tabs = useBrowserTabs(botId).data ?? [];
  const changes = useBrowserChanges(botId, name);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [pageOpen, setPageOpen] = useState(false);
  const well = useRef<HTMLDivElement>(null);
  const data = page.data;
  const tabId = data?.tabId;
  const onTab = tabId === undefined ? {} : { tab_id: tabId };

  const act = (fn: () => void) => () => {
    if (!held) return;
    fn();
  };

  // The wheel scrolls the page: a native listener, so the Stage doesn't scroll instead.
  const wheel = useRef({ held, tabId, change: changes.change, last: { dir: "", at: 0 } });
  useEffect(() => {
    wheel.current = { ...wheel.current, held, tabId, change: changes.change };
  });
  useEffect(() => {
    const el = well.current;
    if (!el) return;
    const on = (e: WheelEvent) => {
      const w = wheel.current;
      if (!w.held || e.deltaY === 0) return;
      e.preventDefault();
      const dir = e.deltaY > 0 ? "down" : "up";
      const now = performance.now();
      if (w.last.dir === dir && now - w.last.at < WHEEL_GAP_MS) return;
      w.last = { dir, at: now };
      void w.change("scroll", { direction: dir, amount: SCROLL, ...(w.tabId === undefined ? {} : { tab_id: w.tabId }) });
    };
    el.addEventListener("wheel", on, { passive: false });
    return () => { el.removeEventListener("wheel", on); };
  }, []);

  const go = () => {
    const url = addressFor(draft ?? "");
    if (!url) {
      changes.refuse(t.refused.bad_request);
      return;
    }
    setDraft(undefined);
    void changes.change("navigate", { url, ...onTab });
  };

  let status: ReactNode;
  const problem = controls.error ?? changes.error ?? (page.error ? browserRefusal(page.error, name) : undefined);
  if (problem) status = <p className={s.statusError} role="alert">{problem}</p>;
  else if (controls.busy) status = <p className={s.statusWait} role="status">{stageWords.controls[controls.busy]}</p>;
  else if (someoneElse) status = <p className={s.statusWait} role="status">{stageWords.controls.other}</p>;
  else if (!held) status = <p className={s.status} role="status">{t.takeFirst}</p>;
  else status = <p className={s.statusYours} role="status">{stageWords.controls.yours(name)}</p>;

  return (
    <div className={s.browser}>
      <div className={s.browserTabs}>
        <div role="tablist" aria-label={t.tabs(name)} className={s.tabStrip}>
          {tabs.map((tab) => {
            const title = tab.title || t.untitled;
            return (
              <span key={tab.id} className={s.browserTab} data-active={tab.active}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab.active}
                  aria-disabled={!held}
                  className={s.browserTabName}
                  title={tab.url}
                  onClick={act(() => { if (!tab.active) void changes.change("tab_activate", { tab_id: tab.id }); })}
                >
                  {title}
                </button>
                <button type="button" className={s.browserTabClose} aria-label={t.closeTab(title)} aria-disabled={!held} onClick={act(() => { void changes.change("tab_close", { tab_id: tab.id }); })}>
                  <Icon d="M6 6l12 12M18 6L6 18" />
                </button>
              </span>
            );
          })}
        </div>
        <button type="button" className={s.iconButton} aria-label={t.newTab} aria-disabled={!held} onClick={act(() => { void changes.change("tab_new", { url: "about:blank" }); })}>
          <Icon d="M12 5v14M5 12h14" />
        </button>
      </div>
      <div className={s.browserBar}>
        <button type="button" className={s.iconButton} aria-label={t.back} aria-disabled={!held || data?.canBack === false} onClick={act(() => { if (data?.canBack !== false) void changes.change("back", onTab); })}>
          <Icon d="M15 6l-6 6 6 6" />
        </button>
        <button type="button" className={s.iconButton} aria-label={t.forward} aria-disabled={!held || data?.canForward !== true} onClick={act(() => { if (data?.canForward === true) void changes.change("forward", onTab); })}>
          <Icon d="M9 6l6 6-6 6" />
        </button>
        <button type="button" className={s.iconButton} aria-label={t.reload} aria-disabled={!held} onClick={act(() => { void changes.change("reload", onTab); })}>
          <Icon d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
        </button>
        <input
          className={s.address}
          aria-label={t.address}
          readOnly={!held}
          spellCheck={false}
          autoComplete="off"
          inputMode="url"
          value={draft ?? data?.url ?? ""}
          onChange={(e) => { setDraft(e.target.value); }}
          onFocus={(e) => { if (held) e.target.select(); }}
          onBlur={() => { setDraft(undefined); }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && draft !== undefined) {
              e.stopPropagation();
              setDraft(undefined);
              return;
            }
            if (e.key !== "Enter" || !held || e.nativeEvent.isComposing) return;
            e.preventDefault();
            go();
          }}
        />
        <button type="button" className={s.toggle} aria-expanded={pageOpen} aria-disabled={!held} onClick={act(() => { setPageOpen((o) => !o); })}>
          {t.page}
        </button>
      </div>
      <m.div ref={well} layoutId={`browser:${botId}`} className={s.browserWell} data-driving={held} transition={reduced(motion.card, reducedMotion)}>
        {data?.src ? (
          <img className={s.browserPicture} src={data.src} alt={t.picture(name)} draggable={false} />
        ) : (
          !problem && <div className={s.veil}><p className={s.veilWords}>{t.loading(name)}</p></div>
        )}
        {pageOpen && held && (
          <PageDrawer
            botId={botId}
            onClick={(n) => { void changes.change("click", { ref: n.ref, ...onTab }, { reread: [qk.browserPage(botId)] }); }}
            onType={(n, text) => { void changes.change("type", { ref: n.ref, text, submit: true, ...onTab }, { reread: [qk.browserPage(botId)] }); }}
            onClose={() => { setPageOpen(false); }}
          />
        )}
      </m.div>
      <div className={s.foot}>
        {status}
        {data && (
          <p className={s.pageLine}>
            <span className={s.pageTitle}>{data.title}</span>
            <span className={s.pageUrl}>{data.url}</span>
          </p>
        )}
        <span className={s.spacer} />
        <ControlsButton held={held} someoneElse={someoneElse} controls={controls} />
      </div>
    </div>
  );
}

function PageDrawer({ botId, onClick, onType, onClose }: { botId: string; onClick: (n: PageNode) => void; onType: (n: PageNode, text: string) => void; onClose: () => void }) {
  const nodes = useBrowserNodes(botId, true).data;
  const [find, setFind] = useState("");
  const shown = (nodes ?? []).filter((n) => n.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div
      role="dialog"
      aria-label={t.page}
      className={s.drawer}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <h2 className={s.drawerTitle}>{t.page}</h2>
      <p className={s.drawerLede}>{t.pageLede}</p>
      <input className={s.address} aria-label={t.pageFilter} placeholder={t.pageFilter} value={find} onChange={(e) => { setFind(e.target.value); }} />
      {nodes === undefined ? (
        <p className={s.drawerLede} role="status">{t.pageLoading}</p>
      ) : shown.length === 0 ? (
        <p className={s.drawerLede}>{t.pageEmpty}</p>
      ) : (
        <ul className={s.appList}>
          {shown.map((n) => (
            <li key={n.ref}>
              {n.kind === "click" ? (
                <button type="button" className={s.app} onClick={() => { onClick(n); }}>
                  <span className={s.appName}>{n.name}</span>
                  <span className={s.appWords}>{n.role}</span>
                </button>
              ) : (
                <TypeInto node={n} onType={onType} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TypeInto({ node, onType }: { node: PageNode; onType: (n: PageNode, text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <input
      className={s.address}
      aria-label={node.name}
      placeholder={node.name}
      value={text}
      onChange={(e) => { setText(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing || !text) return;
        e.preventDefault();
        onType(node, text);
        setText("");
      }}
    />
  );
}
