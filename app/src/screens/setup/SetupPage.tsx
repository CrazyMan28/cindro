/**
 * The setup page (S11, `/setup`, bars hidden; PLAN S11 build notes): one place that follows
 * Core's onboarding phase. `appearance`: pick a look and a brain, then wake Cindro. `active`: the
 * setup chat with a glance strip, Finish later and I'm done. `suspended`: Resume. `completed`:
 * You're set, with Do it now for anything left.
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { useId, useState } from "react";
import { BrainPickerCard } from "../../cards/BrainPickerCard";
import { DeviceCodeCard } from "../../cards/DeviceCodeCard";
import { SecureFieldCard } from "../../cards/SecureFieldCard";
import { setup as t } from "../../copy/strings";
import { motion, reduced, stagger } from "../../design/motion";
import { vars } from "../../design/theme.css";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { useLiveNow } from "../../services/chat";
import {
  brainName,
  CODE_LIFE_MS,
  copyAndOpen,
  coreWords,
  type OnboardingState,
  type Provider,
  useDeviceCode,
  useDoItNow,
  useOnboarding,
  useReloadOnboarding,
  useSaveProviderKey,
  useSetupActions,
} from "../../services/onboarding";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Skeleton } from "../../ui/Skeleton";
import { ChatSpace } from "../chat/BotSpace";
import * as s from "./setup.css";

const BODIES = ["blob", "circle", "drop", "star", "flower", "cloud", "clover"] as const;
const EXEC = "exec";

export function SetupPage() {
  const st = useOnboarding();
  const reload = useReloadOnboarding();
  if (!st) {
    return (
      <div className={s.stage}>
        <div className={s.column}><Skeleton loading onRetry={reload}>{null}</Skeleton></div>
      </div>
    );
  }
  if (st.done === true || st.phase === "completed") return <YoureSet st={st} />;
  if (st.phase === "suspended") return <Paused />;
  if (st.phase === "active") return <SetupChat st={st} />;
  return <Appearance st={st} />;
}

// ── the look and the brain ─────────────────────────────────────────────────

function Appearance({ st }: { st: OnboardingState }) {
  const actions = useSetupActions();
  const name = st.executive.name || "Cindro";
  const [body, setBody] = useState(st.executive.face.body || "blob");
  const [colour, setColour] = useState((st.executive.face.colour || tokens.botPalette[0]).toLowerCase());
  const [personality, setPersonality] = useState(st.executive.personality);
  const [picked, setPicked] = useState<string | undefined>(st.selection?.provider || undefined);
  const [fixing, setFixing] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const personalityId = useId();
  const provider = st.providers.find((p) => p.id === picked);
  const model = provider?.models[0];
  const canWake = provider?.available === true && model !== undefined && !busy;

  const pick = (id: string) => {
    setPicked(id);
    setError(undefined);
    const p = st.providers.find((x) => x.id === id);
    setFixing(p && !p.available ? id : undefined);
  };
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

  return (
    <div className={s.stage}>
      <div className={s.column}>
        <header className={s.hero}>
          <Face name={name} body={body} color={colour} personality={personality} state={busy ? "thinking" : "idle"} size={tokens.size.facePanel} />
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
          <label className={s.sectionTitle} htmlFor={personalityId}>{t.personality}</label>
          <input id={personalityId} className={s.input} maxLength={240} value={personality} placeholder={t.personalityHint} onChange={(e) => { setPersonality(e.target.value); }} />
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>{t.brain}</h2>
          <BrainPickerCard providers={st.providers} picked={picked} onPick={pick} />
          {fixing && fixing === picked && provider && <Fix provider={provider} />}
        </section>

        {error && <p role="alert" className={s.error}>{error}</p>}
        <button type="button" className={s.wake} disabled={!canWake} onClick={wake}>{busy ? t.waking : t.wake(name)}</button>
      </div>
    </div>
  );
}

/** A provider that isn't ready yet, fixed in place: a ChatGPT code, a vault card, or Core's words. */
function Fix({ provider }: { provider: Provider }) {
  if (provider.id === "codex" || provider.id.startsWith("codex")) return <DeviceCodeSlot />;
  if (provider.id.startsWith("api:")) return <KeySlot provider={provider} />;
  return <p className={s.note}>{provider.status || t.claudeHere}</p>;
}

function DeviceCodeSlot() {
  const { state, again } = useDeviceCode();
  const now = useLiveNow(state.step === "code");
  const left = state.step === "code" ? state.until - now : CODE_LIFE_MS;
  return (
    <DeviceCodeCard
      state={state}
      leftMs={left}
      lifeMs={CODE_LIFE_MS}
      onCopyOpen={() => { if (state.step === "code") copyAndOpen(state.code, state.url); }}
      onAgain={again}
    />
  );
}

function KeySlot({ provider }: { provider: Provider }) {
  const { state, save } = useSaveProviderKey(provider.id);
  return <SecureFieldCard label={brainName(provider)} state={state} onSave={save} />;
}

interface RadioOption {
  id: string;
  label: string;
  swatch?: string | undefined;
}

/** A row of radio buttons (arrow keys move and pick). A swatch has only its colour and a name. */
function Radios({ label, options, value, onChange, className, itemClass }: {
  label: string;
  options: readonly RadioOption[];
  value: string;
  onChange: (id: string) => void;
  className: string;
  itemClass: string;
}) {
  const move = (from: number, by: number, el: HTMLElement) => {
    const i = (from + by + options.length) % options.length;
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
            if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); move(i, 1, e.currentTarget); }
            if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); move(i, -1, e.currentTarget); }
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
  const [error, setError] = useState<string | undefined>(undefined);
  const run = (fn: () => Promise<void>, then?: () => void) => {
    setError(undefined);
    fn().then(then, (e: unknown) => { setError(coreWords(e)); });
  };
  return (
    <div className={s.chatPage}>
      <div className={s.bar}>
        <ul className={s.glance} aria-label={t.glance}>
          {order(st.objectives).map((k) => {
            const state = st.objectives[k] ?? "open";
            return (
              <li key={k} className={s.glanceItem} data-state={state}>
                <span aria-hidden="true">{state === "addressed" ? "✓" : state === "skipped" ? "–" : "○"}</span>
                <span>{t.objectives[k] ?? k}</span>
                <span className={s.glanceState}>{t.state[state] ?? state}</span>
              </li>
            );
          })}
        </ul>
        <div className={s.barActions}>
          <button type="button" className={s.quiet} onClick={() => { run(() => actions.suspend(), () => { void navigate({ to: "/home" }); }); }}>{t.finishLater}</button>
          <button type="button" className={s.secondary} disabled={st.busy === true} onClick={() => { run(() => actions.finish()); }}>{t.done}</button>
        </div>
      </div>
      {error && <p role="alert" className={s.error}>{error}</p>}
      {st.session_state === "error" && (
        <div className={s.retry}>
          <button type="button" className={s.secondary} onClick={() => { run(() => actions.retry()); }}>{t.retry}</button>
        </div>
      )}
      <ChatSpace botId={EXEC} sessionId={st.session_id} />
    </div>
  );
}

// ── paused ─────────────────────────────────────────────────────────────────

function Paused() {
  const actions = useSetupActions();
  const navigate = useNavigate();
  const [error, setError] = useState<string | undefined>(undefined);
  return (
    <div className={s.stage}>
      <div className={s.column}>
        <header className={s.hero}>
          <h1 className={s.h1}>{t.pausedTitle}</h1>
          <p className={s.lede}>{t.pausedLede}</p>
        </header>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.next}>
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
  const name = st.executive.name || "Cindro";
  return (
    <div className={s.stage}>
      <div className={s.column}>
        <header className={s.hero}>
          <Face name={name} body={st.executive.face.body || "blob"} color={st.executive.face.colour || tokens.botPalette[0]} state="happy" size={tokens.size.facePanel} />
          <h1 className={s.h1}>{t.setTitle}</h1>
          <p className={s.lede}>{t.setLede}</p>
        </header>
        <ul className={s.list} aria-label={t.setList}>
          {order(st.objectives).map((k, i) => {
            const state = st.objectives[k] ?? "open";
            const label = t.objectives[k] ?? k;
            return (
              <m.li
                key={k}
                className={s.row}
                data-state={state}
                initial={{ opacity: 0, x: still ? 0 : -tokens.space.s3 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ ...reduced(motion.land, still), delay: still ? 0 : stagger(i) }}
              >
                <span className={s.tick} aria-hidden="true">{state === "addressed" ? "✓" : "–"}</span>
                <span className={s.rowLabel}>{label}</span>
                {state === "addressed" ? (
                  <span className={s.rowState}>{t.state.addressed}</span>
                ) : (
                  <button type="button" className={s.quiet} onClick={() => { doItNow(label); }}>{t.doItNow}</button>
                )}
              </m.li>
            );
          })}
        </ul>
        <div className={s.next}>
          <button type="button" className={s.secondary} onClick={() => { void navigate({ to: "/home" }); }}>{t.showAround}</button>
          <button type="button" className={s.secondary} onClick={() => { void navigate({ to: "/team/$botId", params: { botId: EXEC } }); }}>{t.startTask}</button>
        </div>
      </div>
    </div>
  );
}
