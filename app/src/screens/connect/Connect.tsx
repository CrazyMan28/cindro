/**
 * Connect (S01, FEATURES N.remote-core-pairing, N.tailnet-discovery, N.lend-settings): draws
 * machine.ts as one paper card that changes content. A local Core that answers goes straight in
 * with no screen; otherwise the two tiles, then the servers on the tailnet (or the address), the
 * 6-digit code, and what bots may use here. Errors sit inline above what was typed, in plain
 * words with their fix (actionsFor); each step's heading takes the focus. Back to Today is always
 * there, except while a changed identity blocks.
 */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { connect as copy, errors, pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import type { Lend } from "../../native/connect";
import { type ConnectFlow, useConnectFlow } from "../../services/connect";
import { useReadiness, useRetry } from "../../services/services";
import * as shell from "../../shell/shell.css";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Button } from "../../ui/Button";
import { ICON_STROKE, type IconName, icons } from "../../ui/icons";
import * as ui from "../../ui/ui.css";
import * as s from "./connect.css";
import { type ActionId, actionsFor, canGoBack, type ConnectState, isError, isLocalFailure, serverName } from "./machine";

export function Connect() {
  const navigate = useNavigate();
  const { why } = useSearch({ strict: false });
  const toHome = () => navigate({ to: "/home" });
  const flow = useConnectFlow(toHome, why);
  const readiness = useReadiness();
  const retryLink = useRetry();
  const reducedMotion = useReducedMotion();
  const { state } = flow;
  // A local Core that answers goes straight in: no screen flashes up first.
  if (state.phase === "done") return null;
  // The link's own Retry, where Connect has no way to reach this computer's Core itself (with one,
  // picking On this PC is that retry) and the card offers none: never two Retry buttons.
  const linkRetry = readiness === "offline" && !flow.canUseLocal && !actionsFor(state).some((a) => a.id === "retry");
  // Code and pairing are one step: the field stays put while it pairs.
  const step = state.phase === "pairing" ? "code" : state.phase;
  return (
    <div className={shell.page}>
      <h1 className={shell.h1}>{pages.connect.title}</h1>
      <p className={shell.lede}>{pages.connect.lede}</p>
      <div className={shell.sections}>
        <section className={s.card} aria-label={pages.connect.title}>
          <AnimatePresence mode="wait" initial={false}>
            <m.div
              key={step}
              className={s.step}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: motion.fade }}
              transition={reduced(motion.card, reducedMotion)}
            >
              <Step flow={flow} />
            </m.div>
          </AnimatePresence>
        </section>
        {state.phase !== "identity_changed" && (
          <div className={s.after}>
            {linkRetry && (
              <Button variant="primary" onClick={retryLink}>
                {errors.offline.fix}
              </Button>
            )}
            <Button variant="quiet" onClick={() => { void toHome(); }}>
              {pages.actions.backToToday}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The step's heading: focused when the step appears, so the place is kept. */
function Heading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <h2 ref={ref} className={s.title} tabIndex={-1}>
      {children}
    </h2>
  );
}

function Step({ flow }: { flow: ConnectFlow }) {
  const { state, send } = flow;
  if (isError(state) && state.phase !== "manual" && state.phase !== "code") return <Problem flow={flow} />;
  switch (state.phase) {
    case "probing":
    case "recall":
      return <Looking title={copy.where} status={copy.looking} />;
    case "finding":
      return <Looking title={copy.found} status={copy.finding} />;
    case "choose":
      return (
        <>
          <Heading>{copy.where}</Heading>
          <div className={s.tiles}>
            <Tile icon="monitor" title={copy.here.title} hint={copy.here.hint} onClick={() => { send({ type: "pick", target: "local" }); }} />
            <Tile icon="network" title={copy.remote.title} hint={copy.remote.hint} onClick={() => { send({ type: "pick", target: "remote" }); }} />
          </div>
        </>
      );
    case "found":
      return (
        <>
          <Heading>{copy.found}</Heading>
          <div className={s.tiles}>
            {state.servers.map((sv) => (
              <Tile
                key={sv.host}
                icon="server"
                title={sv.name}
                hint={sv.host}
                offline={!sv.reachable}
                onClick={() => { send({ type: "select", host: sv.host }); }}
              />
            ))}
          </div>
          <Footer flow={flow}>
            <Button variant="quiet" onClick={() => { send({ type: "type_address" }); }}>
              {copy.actions.type_address}
            </Button>
          </Footer>
        </>
      );
    case "manual":
      return <AddressStep flow={flow} invalid={state.error === "bad_address"} />;
    case "code":
    case "pairing":
      return <CodeStep flow={flow} />;
    case "lend":
      return <LendStep key={state.deviceId} initial={state.lend} flow={flow} />;
    default:
      return null;
  }
}

/** The tiles' outlines while it looks (BRIEF §4: content-shaped, after skeletonDelay); words for screen readers only. */
function Looking({ title, status }: { title: string; status: string }) {
  return (
    <>
      <h2 className={s.title}>{title}</h2>
      <p className={shell.srOnly} role="status" aria-label={status}>
        {status}
      </p>
      <div className={s.tiles} aria-hidden="true">
        <Tile icon="monitor" title={copy.here.title} hint={copy.here.hint} skeleton />
        <Tile icon="network" title={copy.remote.title} hint={copy.remote.hint} skeleton />
      </div>
    </>
  );
}

interface TileProps {
  icon: IconName;
  title: string;
  hint: string;
  offline?: boolean;
  skeleton?: boolean;
  onClick?: () => void;
}

function Tile({ icon, title, hint, offline = false, skeleton = false, onClick }: TileProps) {
  const Icon = icons[icon];
  const Chevron = icons.chevron;
  const body = (
    <>
      <span className={s.tileIcon} aria-hidden="true">
        <Icon className={s.icon} strokeWidth={ICON_STROKE} />
      </span>
      <span className={s.tileText}>
        <span className={s.tileTitle}>{title}</span>
        <span className={s.tileHint}>
          {hint}
          {offline && <span className={s.chip}>{copy.offlineChip}</span>}
        </span>
      </span>
      <Chevron className={s.chevron} strokeWidth={ICON_STROKE} aria-hidden="true" />
    </>
  );
  if (skeleton) {
    return (
      <div className={s.tileSkeleton} data-skeleton="tile">
        {body}
      </div>
    );
  }
  return (
    <button type="button" className={s.tile} data-offline={offline || undefined} onClick={onClick}>
      {body}
    </button>
  );
}

/** The card's last row: Back on the left (where it means something), the main action on the right. */
function Footer({ flow, children }: { flow: ConnectFlow; children?: ReactNode }) {
  return (
    <div className={s.footer}>
      {canGoBack(flow.state) ? (
        <Button variant="quiet" onClick={() => { flow.send({ type: "back" }); }}>
          {copy.back}
        </Button>
      ) : (
        <span />
      )}
      <div className={s.footerEnd}>{children}</div>
    </div>
  );
}

/** An inline error: what happened and why, in plain words. The fix is the form under it, or its buttons. */
function Alert({ what, why, children }: { what: string; why: ReactNode; children?: ReactNode }) {
  return (
    <div className={s.alert} role="alert">
      <p className={s.alertWhat}>{what}</p>
      <p className={s.alertWhy}>{why}</p>
      {children}
    </div>
  );
}

function Problem({ flow }: { flow: ConnectFlow }) {
  const { state, act, note, canUseLocal } = flow;
  const { what, why } = problemText(state);
  const actions = actionsFor(state).filter((a) => canUseLocal || a.id !== "use_local");
  return (
    <>
      <div className={s.problem} role="alert">
        <Heading>{what}</Heading>
        <p className={s.hint}>{why}</p>
      </div>
      {note && <p className={s.note}>{copy.notes[note]}</p>}
      <Footer flow={flow}>
        {actions.map((a) => (
          <Button key={a.id} variant={a.primary ? "primary" : "secondary"} onClick={() => { act(a.id); }}>
            {label(a.id)}
          </Button>
        ))}
      </Footer>
    </>
  );
}

const label = (id: ActionId): string => copy.actions[id];

function problemText(state: ConnectState): { what: string; why: string } {
  switch (state.phase) {
    case "none":
    case "tailscale_missing":
    case "tailscale_signed_out":
    case "no_local":
    case "key_refused":
      return copy.errors[state.phase];
    case "identity_changed":
      return copy.errors.identity(state.host ? serverName(state.host) : "Cindro Core");
    case "failed": {
      if (!isLocalFailure(state.code)) return copy.errors.failed;
      const l = copy.errors.local;
      const why = state.code === "unsupported" ? l.unsupported : state.code === "keychain" ? l.keychain : l.other;
      return { what: l.what, why };
    }
    default:
      return copy.errors.failed;
  }
}

function AddressStep({ flow, invalid }: { flow: ConnectFlow; invalid: boolean }) {
  const [host, setHost] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const hintId = useId();
  useEffect(() => { if (invalid) field.current?.focus(); }, [invalid]);
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        flow.send({ type: "address", host });
      }}
    >
      <Heading>{copy.addressTitle}</Heading>
      {invalid && (
        <Alert
          what={copy.errors.bad_address.what}
          why={
            <>
              {copy.errors.bad_address.why} <code className={s.example}>{copy.addressPlaceholder}</code>
            </>
          }
        />
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="connect-address">
          {copy.address}
        </label>
        <input
          ref={field}
          id="connect-address"
          className={s.input}
          value={host}
          placeholder={copy.addressPlaceholder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={hintId}
          onChange={(e) => { setHost(e.target.value); }}
        />
        <p id={hintId} className={s.hint}>
          {copy.addressHint}
        </p>
      </div>
      <Footer flow={flow}>
        <button type="submit" className={ui.button.primary} data-variant="primary">
          {copy.next}
        </button>
      </Footer>
    </form>
  );
}

const CELLS = [0, 1, 2, 3, 4, 5] as const;

function CodeStep({ flow }: { flow: ConnectFlow }) {
  const { state, send, act } = flow;
  const host = "host" in state ? (state.host ?? "") : "";
  const name = serverName(host);
  const pairing = state.phase === "pairing";
  const error = state.phase === "code" ? state.error : undefined;
  const [code, setCode] = useState(state.phase === "code" ? (state.code ?? "") : "");
  const [focused, setFocused] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const hintId = useId();
  useEffect(() => { if (error === "refused" || error === "bad_code") field.current?.focus(); }, [error]);

  const submit = (value: string) => { send({ type: "submit_code", code: value }); };
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        submit(code);
      }}
    >
      <Heading>{copy.codeTitle(name)}</Heading>
      <p id={hintId} className={s.hint}>
        {copy.codeHint}
      </p>
      {error === "unreachable" && (
        <Alert {...copy.errors.unreachable(name)}>
          <div className={s.alertActions}>
            <Button variant="primary" onClick={() => { act("retry"); }}>
              {copy.actions.retry}
            </Button>
          </div>
        </Alert>
      )}
      {error === "refused" && <Alert {...copy.errors.refused(name)} />}
      {error === "bad_code" && <Alert {...copy.errors.bad_code} />}
      <div className={s.code} data-focused={focused || undefined}>
        {CELLS.map((i) => {
          const digit = code[i] ?? "";
          const active = focused && (i === code.length || (i === 5 && code.length === 6));
          return (
            <span key={i} className={s.cell} data-code-cell="" data-filled={digit !== "" || undefined} data-active={active || undefined}>
              {digit}
            </span>
          );
        })}
        <input
          ref={field}
          className={s.codeInput}
          aria-label={copy.code}
          aria-describedby={hintId}
          aria-invalid={error === "refused" || error === "bad_code" || undefined}
          value={code}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          disabled={pairing}
          onFocus={() => { setFocused(true); }}
          onBlur={() => { setFocused(false); }}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
            setCode(digits);
            // The sixth digit pairs; Pair stays for whoever wants it.
            if (digits.length === 6) submit(digits);
          }}
        />
      </div>
      {pairing && (
        <p className={s.hint} role="status">
          {copy.pairing(name)}
        </p>
      )}
      <Footer flow={flow}>
        <button type="submit" className={ui.button.primary} data-variant="primary" disabled={pairing}>
          {copy.pair}
        </button>
      </Footer>
    </form>
  );
}

const LEND_KEYS = [
  ["files", "folder"],
  ["desktop", "desktop"],
  ["claude", "terminal"],
] as const;

function LendStep({ initial, flow }: { initial: Lend; flow: ConnectFlow }) {
  const [lend, setLend] = useState(initial);
  const realId = useId();
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        flow.save(lend);
      }}
    >
      <Heading>{copy.lendTitle}</Heading>
      <p className={s.hint}>{copy.lendHint}</p>
      <div className={s.lendList}>
        {LEND_KEYS.map(([k, icon]) => (
          <LendCard
            key={k}
            icon={icon}
            title={copy.lend[k].label}
            will={copy.lend[k].will}
            on={lend[k]}
            onChange={(on) => { setLend({ ...lend, [k]: on }); }}
          />
        ))}
        <div className={s.lendCard}>
          <span className={s.tileIcon} aria-hidden="true">
            <icons.monitor className={s.icon} strokeWidth={ICON_STROKE} />
          </span>
          <span className={s.tileText}>
            <span id={realId} className={s.lendTitle}>
              {copy.real}
            </span>
            <span className={s.tileHint}>{copy.realWill[lend.real]}</span>
          </span>
          <Segmented
            className={s.realChoice}
            labelledBy={realId}
            value={lend.real}
            options={[
              ["ask", copy.realAsk],
              ["never", copy.realNever],
            ]}
            onChange={(real) => { setLend({ ...lend, real }); }}
          />
        </div>
      </div>
      {flow.saveFailed && <Alert what={copy.saveFailedWhat} why={copy.saveFailed} />}
      <Footer flow={flow}>
        <button type="submit" className={ui.button.primary} data-variant="primary" disabled={flow.saving}>
          {copy.save}
        </button>
      </Footer>
    </form>
  );
}

interface LendCardProps {
  icon: IconName;
  title: string;
  will: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/** One thing bots may use: the whole card toggles its switch. */
function LendCard({ icon, title, will, on, onChange }: LendCardProps) {
  const titleId = useId();
  const willId = useId();
  const Icon = icons[icon];
  return (
    <div
      className={s.lendCard}
      data-lend-card=""
      data-on={on || undefined}
      onClick={(e) => {
        // A click on the switch itself toggles it already.
        if ((e.target as HTMLElement).closest('[role="switch"]')) return;
        onChange(!on);
      }}
    >
      <span className={s.tileIcon} aria-hidden="true">
        <Icon className={s.icon} strokeWidth={ICON_STROKE} />
      </span>
      <span className={s.tileText}>
        <span id={titleId} className={s.lendTitle}>
          {title}
        </span>
        <span id={willId} className={s.tileHint}>
          {will}
        </span>
      </span>
      <button
        type="button"
        role="switch"
        className={ui.toggle}
        aria-checked={on}
        aria-labelledby={titleId}
        aria-describedby={willId}
        data-state={on ? "on" : "off"}
        onClick={() => { onChange(!on); }}
      />
    </div>
  );
}

interface SegmentedProps<T extends string> {
  className: string;
  labelledBy: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}

/** A two-option pill (a radio group): arrows move the choice. */
function Segmented<T extends string>({ className, labelledBy, value, options, onChange }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (to: number) => {
    const n = options.length;
    const i = ((to % n) + n) % n;
    const opt = options[i];
    if (!opt) return;
    onChange(opt[0]);
    refs.current[i]?.focus();
  };
  const at = options.findIndex(([v]) => v === value);
  return (
    <div className={`${s.segmented} ${className}`} role="radiogroup" aria-labelledby={labelledBy}>
      {options.map(([v, text], i) => (
        <button
          key={v}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          className={s.segment}
          aria-checked={v === value}
          tabIndex={v === value ? 0 : -1}
          onClick={() => { onChange(v); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              move(at + 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              move(at - 1);
            }
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
