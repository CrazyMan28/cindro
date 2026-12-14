/**
 * The setup page (S11, `/setup`, bars hidden; PLAN S11 build notes): one place that follows
 * Core's onboarding phase. `appearance`: pick a look and a brain, then wake Cindro. `active`: the
 * setup chat with a glance strip, Finish later and I'm done. `suspended`: Resume. `completed`:
 * You're set, with Do it now for anything left.
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { useId, useRef, useState } from "react";
import { BrainPickerCard } from "../../cards/BrainPickerCard";
import { DeviceCodeCard } from "../../cards/DeviceCodeCard";
import { SecureFieldCard } from "../../cards/SecureFieldCard";
import { setup as t } from "../../copy/strings";
import { motion, reduced, stagger } from "../../design/motion";
import { vars } from "../../design/theme.css";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { Ready } from "../../routes/pages";
import { useLiveNow } from "../../services/chat";
import {
  type BrainStatus,
  brainName,
  brainStatus,
  CODE_LIFE_MS,
  copyAndOpen,
  coreWords,
  type OnboardingState,
  type Provider,
  SETUP_FACE,
  useDeviceCode,
  useDoItNow,
  useOnboarding,
  useRefetchWhenSaved,
  useReloadOnboarding,
  useSaveProviderKey,
  useSetupActions,
  useTalkAbout,
} from "../../services/onboarding";
import { useWindowWidth } from "../../shell/hooks";
import { sizeClass } from "../../shell/layout";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Skeleton } from "../../ui/Skeleton";
import { WakeParticles } from "../wake/WakeParticles";
import { ChatSpace } from "../chat/BotSpace";
import * as s from "./setup.css";

const BODIES = ["blob", "circle", "drop", "star", "flower", "cloud", "clover"] as const;
const EXEC = "exec";

export function SetupPage() {
  const st = useOnboarding();
  if (!st) return <SetupLoading />;
  if (st.done === true || st.phase === "completed") return <YoureSet st={st} />;
  if (st.phase === "suspended") return <Paused st={st} />;
  if (st.phase === "active") return <SetupChat st={st} />;
  return <Appearance st={st} />;
}

/** Page-shaped outlines while Core answers; with no Core at all, Ready leads to Connect. */
function SetupLoading() {
  const reload = useReloadOnboarding();
  return (
    <Ready>
      <div className={s.stage}>
        <div className={s.column}>
          <span className={s.loadingFace} aria-hidden="true" />
          <Skeleton loading onRetry={reload}>{null}</Skeleton>
        </div>
      </div>
    </Ready>
  );
}

// ── the look and the brain ─────────────────────────────────────────────────

/** Core starts the executive in a colour outside the palette (#E8EAED): start from the first one. */
const startColour = (c: string): string => {
  const hex = c.toLowerCase();
  return PALETTE.includes(hex) ? hex : (PALETTE[0] ?? hex);
};
const PALETTE: readonly string[] = tokens.botPalette.map((h) => h.toLowerCase());

function Appearance({ st }: { st: OnboardingState }) {
  const actions = useSetupActions();
  const reload = useReloadOnboarding();
  const still = useReducedMotion();
  const name = st.executive.name || t.cindro;
  const [body, setBody] = useState(st.executive.face.body || "blob");
  const [colour, setColour] = useState(() => startColour(st.executive.face.colour));
  const [personality, setPersonality] = useState(st.executive.personality);
  const [picked, setPicked] = useState<string | undefined>(st.selection?.provider || undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const brains = useRef<HTMLDivElement>(null);
  const personalityId = useId();
  const hintId = useId();
  const provider = st.providers.find((p) => p.id === picked);
  const model = provider?.models[0];
  const canWake = provider?.available === true && model !== undefined && !busy;

  const pick = (id: string) => {
    setPicked(id);
    setError(undefined);
  };
  const another = () => { brains.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus(); };
  const wake = () => {
    if (!provider || !model) return;
    setBusy(true);
    setError(undefined);
    const effort = model.efforts[0];
    actions
      .start({ body, colour, personality, provider: provider.id, model: model.id, ...(effort ? { effort } : {}) })
      .catch((e: unknown) => { setError(coreWords(e)); })
      .finally(() => { setBusy(false); });
  };
  const look = { botName: name, botColor: colour, botBody: body };

  return (
    <div className={s.stage}>
      <div className={s.column}>
        <header className={s.hero}>
          <span className={s.heroFace}>
            {busy && !still && <WakeParticles color={colour} />}
            <m.span layoutId={SETUP_FACE} className={s.faceSlot} animate={{ scale: busy && !still ? tokens.motion.swell : 1 }} transition={reduced(motion.big, still)}>
              <Face name={name} body={body} color={colour} personality={personality} state={busy ? "thinking" : "idle"} size={tokens.size.facePanel} />
            </m.span>
          </span>
          <h1 className={s.h1}>{t.wakeTitle}</h1>
          <p className={s.lede}>{t.wakeLede}</p>
        </header>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>{t.body}</h2>
          <Radios label={t.body} className={s.chips} options={BODIES.map((b) => ({ id: b, label: t.bodies[b] ?? b }))} value={body} onChange={setBody} itemClass={s.chip} />
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>{t.colour}</h2>
          <Radios
            label={t.colour}
            className={s.swatches}
            options={tokens.botPalette.map((hex, i) => ({ id: hex.toLowerCase(), label: t.colours[i] ?? hex, swatch: vars.bot[i] }))}
            value={colour}
            onChange={setColour}
            itemClass={s.swatch}
          />
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}><label htmlFor={personalityId}>{t.personality}</label></h2>
          <textarea id={personalityId} className={s.textarea} rows={2} maxLength={240} value={personality} placeholder={t.personalityHint} onChange={(e) => { setPersonality(e.target.value); }} />
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>{t.brain}</h2>
          <BrainPickerCard providers={st.providers} picked={picked} onPick={pick} onRecheck={reload} groupRef={brains} />
          {provider && !provider.available && <Fix key={provider.id} provider={provider} look={look} onAnother={another} onRecheck={reload} />}
        </section>

        <div className={s.wakeBar}>
          {error && <p role="alert" className={s.error}>{error}</p>}
          {!canWake && !busy && <p id={hintId} className={s.hint}>{t.wakeHint}</p>}
          <button type="button" className={s.wake} disabled={!canWake} aria-describedby={!canWake && !busy ? hintId : undefined} onClick={wake}>
            {busy ? t.waking : t.wake(name)}
          </button>
        </div>
      </div>
    </div>
  );
}

interface Look {
  botName: string;
  botColor: string;
  botBody: string;
}

/**
 * A brain that isn't ready yet, fixed in place with one way on (BRIEF #18): a ChatGPT code, a
 * vault card, "Pick another brain" or "Check again". Core's own words stay under Details.
 */
function Fix({ provider, look, onAnother, onRecheck }: { provider: Provider; look: Look; onAnother: () => void; onRecheck: () => void }) {
  const status = brainStatus(provider);
  if (status.fix === "code") return <DeviceCodeSlot look={look} />;
  if (status.fix === "key") return <KeySlot provider={provider} onRecheck={onRecheck} />;
  return <FixNote status={status} raw={provider.status} onAnother={onAnother} onRecheck={onRecheck} />;
}

function FixNote({ status, raw, onAnother, onRecheck }: { status: BrainStatus; raw: string; onAnother: () => void; onRecheck: () => void }) {
  return (
    <div className={s.fixNote}>
      <p className={s.note}>{status.long}</p>
      {raw && (
        <details className={s.details}>
          <summary>{t.coreSaid}</summary>
          <p className={s.note}>{raw}</p>
        </details>
      )}
      {status.fix === "another" ? (
        <button type="button" className={s.secondary} onClick={onAnother}>{t.anotherBrain}</button>
      ) : (
        <button type="button" className={s.secondary} onClick={onRecheck}>{t.checkAgain}</button>
      )}
    </div>
  );
}

function DeviceCodeSlot({ look }: { look: Look }) {
  const { state, again } = useDeviceCode();
  const now = useLiveNow(state.step === "code");
  const left = state.step === "code" ? state.until - now : CODE_LIFE_MS;
  return (
    <DeviceCodeCard
      state={state}
      leftMs={left}
      lifeMs={CODE_LIFE_MS}
      {...look}
      wide
      onCopyOpen={() => { if (state.step === "code") copyAndOpen(state.code, state.url); }}
      onAgain={again}
    />
  );
}

function KeySlot({ provider, onRecheck }: { provider: Provider; onRecheck: () => void }) {
  const { state, save } = useSaveProviderKey(provider.id);
  useRefetchWhenSaved(state.step === "saved");
  const after = brainStatus(provider);
  return (
    <>
      <SecureFieldCard label={brainName(provider)} state={state} wide onSave={save} />
      {state.step === "saved" && after.fix === "recheck" && <FixNote status={after} raw={provider.status} onAnother={onRecheck} onRecheck={onRecheck} />}
    </>
  );
}

interface RadioOption {
  id: string;
  label: string;
  swatch?: string | undefined;
}

/** A row of radio buttons (arrows, Home and End move and pick). A swatch has only its colour and a name. */
function Radios({ label, options, value, onChange, className, itemClass }: {
  label: string;
  options: readonly RadioOption[];
  value: string;
  onChange: (id: string) => void;
  className: string;
  itemClass: string;
}) {
  const move = (to: number, el: HTMLElement) => {
    const i = (to + options.length) % options.length;
    const o = options[i];
    if (!o) return;
    onChange(o.id);
    (el.parentElement?.children[i] as HTMLElement | undefined)?.focus();
  };
  const current = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          aria-label={o.swatch ? o.label : undefined}
          tabIndex={i === current ? 0 : -1}
          className={itemClass}
          style={o.swatch ? { background: o.swatch } : undefined}
          onClick={() => { onChange(o.id); }}
          onKeyDown={(e) => {
            const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: options.length - 1 }[e.key];
            if (to === undefined) return;
            e.preventDefault();
            move(to, e.currentTarget);
          }}
        >
          {o.swatch ? null : o.label}
        </button>
      ))}
    </div>
  );
}

// ── the setup chat ─────────────────────────────────────────────────────────

const KNOWN: readonly string[] = t.objectiveOrder;
const order = (objectives: Readonly<Record<string, string>>): string[] => [
  ...KNOWN.filter((k) => k in objectives),
  ...Object.keys(objectives).filter((k) => !KNOWN.includes(k)),
];

function SetupChat({ st }: { st: OnboardingState }) {
  const actions = useSetupActions();
  const navigate = useNavigate();
  const width = useWindowWidth();
  const compact = sizeClass(width) === "compact";
  const [error, setError] = useState<string | undefined>(undefined);
  const run = (fn: () => Promise<void>, then?: () => void) => {
    setError(undefined);
    fn().then(then, (e: unknown) => { setError(coreWords(e)); });
  };
  const finishLater = (
    <button type="button" className={s.quiet} onClick={() => { run(() => actions.suspend(), () => { void navigate({ to: "/home" }); }); }}>{t.finishLater}</button>
  );
  const done = <button type="button" className={s.secondary} disabled={st.busy === true} onClick={() => { run(() => actions.finish()); }}>{t.done}</button>;
  return (
    <div className={s.chatPage}>
      <div className={s.bar} data-compact={compact}>
        <Glance st={st} compact={compact} />
        <div className={s.barActions}>
          {finishLater}
          {done}
        </div>
      </div>
      {error && <p role="alert" className={s.error}>{error}</p>}
      {st.session_state === "error" && (
        <div className={s.retry}>
          <button type="button" className={s.secondary} onClick={() => { run(() => actions.retry()); }}>{t.retry}</button>
        </div>
      )}
      <div className={s.chatBody}>
        <ChatSpace botId={EXEC} sessionId={st.session_id} stage />
      </div>
    </div>
  );
}

/**
 * What's set up so far (BRIEF §6.15): what's done as green pills, then one quiet "N to go" chip
 * that opens the whole list. Each item puts "Let's set up …" in the setup chat's composer.
 * On a phone: dots and the chip only.
 */
function Glance({ st, compact }: { st: OnboardingState; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const keys = order(st.objectives);
  const stateOf = (k: string) => st.objectives[k] ?? "open";
  const done = keys.filter((k) => stateOf(k) === "addressed");
  const left = keys.length - done.length;
  const talk = useTalkAbout(st.session_id);
  return (
    <nav className={s.glance} aria-label={t.glance}>
      {compact ? (
        <span className={s.dots} aria-hidden="true">
          {keys.map((k) => <span key={k} className={s.dot} data-state={stateOf(k)} />)}
        </span>
      ) : (
        done.map((k) => (
          <button key={k} type="button" className={s.glanceDone} onClick={() => { talk(k); }}>
            <span aria-hidden="true">{t.marks.done}</span>
            {t.objectives[k] ?? k}
          </button>
        ))
      )}
      <button type="button" className={s.glanceLeft} aria-expanded={open} aria-controls={listId} onClick={() => { setOpen((o) => !o); }}>
        {left > 0 ? t.toGo(left) : t.allDone}
      </button>
      {open && (
        <ul id={listId} className={s.glancePop} aria-label={t.glanceAll}>
          {keys.map((k) => (
            <li key={k}>
              <button type="button" className={s.glanceItem} data-state={stateOf(k)} onClick={() => { setOpen(false); talk(k); }}>
                <Tick state={stateOf(k)} />
                <span>{t.objectives[k] ?? k}</span>
                <span className={s.glanceState}>{t.state[stateOf(k)] ?? stateOf(k)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

/** ✓ done, – skipped, and an open ring drawn in CSS (DESIGN §4.5). */
function Tick({ state }: { state: string }) {
  if (state === "addressed") return <span className={s.tickDone} aria-hidden="true">{t.marks.done}</span>;
  if (state === "skipped") return <span className={s.tickSkipped} aria-hidden="true">{t.marks.skipped}</span>;
  return <span className={s.ring} aria-hidden="true" />;
}

// ── paused ─────────────────────────────────────────────────────────────────

function Paused({ st }: { st: OnboardingState }) {
  const actions = useSetupActions();
  const navigate = useNavigate();
  const [error, setError] = useState<string | undefined>(undefined);
  const name = st.executive.name || t.cindro;
  const keys = order(st.objectives);
  const done = keys.filter((k) => st.objectives[k] === "addressed");
  return (
    <div className={s.stageCentred}>
      <div className={s.column}>
        <header className={s.hero}>
          <Face name={name} body={st.executive.face.body || "blob"} color={startColour(st.executive.face.colour)} state="sleeping" size={tokens.size.facePanel} />
          <h1 className={s.h1}>{t.pausedTitle}</h1>
          <p className={s.lede}>{t.pausedLede}</p>
          <p className={s.progress}>{t.progress(done.length, keys.length)}</p>
          {done.length > 0 && (
            <ul className={s.pills} aria-label={t.setList}>
              {done.map((k) => <li key={k} className={s.donePill}><span aria-hidden="true">{t.marks.done}</span>{t.objectives[k] ?? k}</li>)}
            </ul>
          )}
        </header>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.stack}>
          <button type="button" className={s.wake} onClick={() => { actions.resume().catch((e: unknown) => { setError(coreWords(e)); }); }}>{t.resume}</button>
          <button type="button" className={s.quiet} onClick={() => { void navigate({ to: "/home" }); }}>{t.goHome}</button>
        </div>
      </div>
    </div>
  );
}

// ── you're set ─────────────────────────────────────────────────────────────

function YoureSet({ st }: { st: OnboardingState }) {
  const navigate = useNavigate();
  const doItNow = useDoItNow();
  const still = useReducedMotion();
  const name = st.executive.name || t.cindro;
  const keys = order(st.objectives);
  const done = keys.filter((k) => st.objectives[k] === "addressed").length;
  return (
    <div className={s.stage}>
      <div className={s.column}>
        <header className={s.hero}>
          <Face name={name} body={st.executive.face.body || "blob"} color={startColour(st.executive.face.colour)} state="happy" size={tokens.size.facePanel} />
          <h1 className={s.h1}>{t.setTitle}</h1>
          <p className={s.lede}>{done > 0 ? t.setLede(name) : t.setNone}</p>
        </header>
        <ul className={s.list} aria-label={t.setList}>
          {keys.map((k, i) => {
            const state = st.objectives[k] ?? "open";
            const label = t.objectives[k] ?? k;
            const inner = (
              <>
                <m.span
                  className={s.tickSlot}
                  initial={{ scale: still ? 1 : 0, opacity: still ? 0 : 1 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ ...reduced(motion.land, still), delay: still ? 0 : stagger(i + 1) }}
                >
                  <Tick state={state} />
                </m.span>
                <span className={s.rowLabel}>{label}</span>
              </>
            );
            return (
              <m.li
                key={k}
                className={s.rowItem}
                data-state={state}
                initial={{ opacity: 0, x: still ? 0 : -tokens.space.s3 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ ...reduced(motion.land, still), delay: still ? 0 : stagger(i) }}
              >
                {state === "addressed" ? (
                  <div className={s.row}>
                    {inner}
                    <span className={s.rowState}>{t.state.addressed}</span>
                  </div>
                ) : (
                  <button type="button" className={s.rowButton} aria-label={t.doItNowFor(label)} onClick={() => { doItNow(k); }}>
                    {inner}
                    <span className={s.rowState}>{t.doItNow}</span>
                    <span className={s.chevron} aria-hidden="true">{t.marks.more}</span>
                  </button>
                )}
              </m.li>
            );
          })}
        </ul>
        <div className={s.next}>
          <button type="button" className={s.wake} onClick={() => { void navigate({ to: "/team/$botId", params: { botId: EXEC } }); }}>{t.startTask}</button>
          <button type="button" className={s.secondary} onClick={() => { void navigate({ to: "/home" }); }}>{t.showAround}</button>
        </div>
      </div>
    </div>
  );
}
