/**
 * Devices (P04): one line until opened (with no devices, the adds right there), then each device
 * with what bots may use on it (a line on the closed row, capability switches when opened), Forget
 * under More, Add a phone (Core's QR, cleaned), Add a computer and the browser extension's code on
 * Core's own computer, and Sharing where this computer can share. Focus never drops to the page:
 * Esc closes the innermost fold and goes back to its button.
 */
import { Code as CodeIcon, Folder, Monitor, MousePointer2, SquareTerminal } from "lucide-react";
import { motion as m } from "motion/react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { connected as common, devices as copy, ui as uiCopy } from "../../../copy/strings";
import { growFrom, motion, reduced } from "../../../design/motion";
import type { LinkRole } from "../../../protocol/link/CoreLink";
import {
  clock,
  type Code,
  type CodeKind,
  type DeviceRow,
  isLoopback,
  kindLabel,
  type LendKey,
  lendSummary,
  type PairState,
  qrElements,
  spaced,
  SWITCHES,
  useDevices,
  useDevicesUi,
  useForget,
  useLend,
  useLendChange,
  useRefetchDevices,
  useRole,
  useSecondsLeft,
  useShare,
  useSharing,
} from "../../../services/devices";
import { useAskCindro } from "../../../services/settings";
import { useReducedMotion } from "../../../shell/useReducedMotion";
import { CopyButton } from "../../../ui/CopyButton";
import { CountdownRing } from "../../../ui/CountdownRing";
import { ReceiptPill } from "../../../ui/ReceiptPill";
import { Skeleton } from "../../../ui/Skeleton";
import { Toggle3 } from "../../../ui/Toggle3";
import { srOnly } from "../../../ui/ui.css";
import * as c from "../connected/connected.css";
import { Section } from "../you/Section";
import * as s from "./devices.css";
import { Fold } from "./Fold";

const ICONS: Readonly<Record<(typeof SWITCHES)[number], ReactNode>> = {
  files: <Folder />,
  desktop: <Monitor />,
  claude: <CodeIcon />,
  exec: <SquareTerminal />,
};

/** Esc in a fold closes that fold, not the sheet: true when it was Esc (the caller closes and refocuses). */
function isEsc(e: KeyboardEvent): boolean {
  if (e.key !== "Escape") return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}

/** Core's refusal in its own words, with Retry (never an endless outline). */
export function Refusal({ why, onRetry }: { why: string; onRetry: () => void }) {
  return (
    <div className={c.buttons}>
      <p className={c.error} role="alert">{why}</p>
      <button type="button" className={c.small} onClick={onRetry}>
        {uiCopy.retry}
      </button>
    </div>
  );
}

export function DevicesSection() {
  const role = useRole();
  const { list, error } = useDevices();
  const refetch = useRefetchDevices();
  const ui = useDevicesUi();
  const anchor = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const online = list?.filter((d) => d.online).length ?? 0;
  const empty = list?.length === 0;
  const pairedRow = ui.paired ? list?.find((d) => d.id === ui.paired) : undefined;

  // Another section asked for Devices (Coding's Add a computer): bring it into view.
  useEffect(() => {
    if (ui.reveal === 0) return;
    // Focus brings it into view (the sheet scrolls to it).
    anchor.current?.closest("section")?.focus();
  }, [ui.reveal]);

  // A device just paired: focus moves to its row.
  useEffect(() => {
    if (!pairedRow) return;
    listRef.current?.querySelector<HTMLElement>(`[data-device="${CSS.escape(pairedRow.id)}"] button`)?.focus();
  }, [pairedRow]);

  return (
    <Section row="devices" title={copy.title}>
      <div ref={anchor} className={s.summary}>
        {error ? (
          <Refusal why={error} onRetry={refetch} />
        ) : (
          <Skeleton loading={!list} onRetry={refetch} lines={1}>
            <p className={s.summaryText}>{list && list.length > 0 ? copy.summary(list.length, online) : copy.none}</p>
          </Skeleton>
        )}
        {list && list.length > 0 && (
          <button
            ref={opener}
            type="button"
            className={c.small}
            aria-expanded={ui.open}
            aria-label={ui.open ? common.closeThing(copy.title) : common.openThing(copy.title)}
            onClick={() => { ui.setOpen(!ui.open); }}
          >
            {ui.open ? common.close : common.open}
          </button>
        )}
      </div>
      <Fold
        open={list !== undefined && (ui.open || empty)}
        className={`${c.fold} ${s.groups}`}
        onKeyDown={(e) => {
          if (empty || !isEsc(e)) return;
          ui.setOpen(false);
          opener.current?.focus();
        }}
      >
        {list && list.length > 0 && (
          <div className={s.group}>
            <ul ref={listRef} className={c.list} aria-label={copy.title}>
              {list.map((d) => (
                <DeviceItem key={d.id} device={d} role={role} fresh={d.id === ui.paired} />
              ))}
            </ul>
          </div>
        )}
        <AddArea role={role} empty={empty} pairedName={pairedRow?.name} />
        {role !== "phone" && <Sharing />}
      </Fold>
    </Section>
  );
}

function DeviceItem({ device, role, fresh }: { device: DeviceRow; role: LinkRole; fresh: boolean }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);
  const { forget, error } = useForget();
  const still = useReducedMotion();
  const li = useRef<HTMLLIElement>(null);
  const openBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const askBtn = useRef<HTMLButtonElement>(null);
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const backToAsk = useRef(false);
  const name = device.name;
  const computer = device.kind !== "phone";
  const canOpen = role !== "phone" && computer;
  const { lend } = useLend(device.id, canOpen);
  const state = device.online ? copy.online : copy.offline;
  const sub = device.waiting > 0 ? copy.subWaiting(kindLabel(device.kind), state, device.waiting) : copy.sub(kindLabel(device.kind), state);
  const uses = role === "phone" ? (computer ? copy.onComputerSub : copy.onPhoneSub) : !computer ? copy.onPhoneSub : lend ? lendSummary(lend) : undefined;

  // The question opens on Cancel (the safe answer); Cancel goes back to the button that asked.
  useEffect(() => {
    if (asking) cancelBtn.current?.focus();
    else if (backToAsk.current) {
      backToAsk.current = false;
      askBtn.current?.focus();
    }
  }, [asking]);

  const gone = async () => {
    if (!(await forget(device.id, name))) return;
    // Focus moves on before the row leaves: the next row, else the one before, else Add a phone.
    const next = li.current?.nextElementSibling ?? li.current?.previousElementSibling;
    const target = next?.querySelector<HTMLElement>("button") ?? li.current?.closest("section")?.querySelector<HTMLElement>("[data-add='phone']");
    target?.focus();
  };

  return (
    <m.li
      ref={li}
      className={fresh ? `${c.item} ${s.fresh}` : c.item}
      data-device={device.id}
      {...(fresh ? { layoutId: "pair-card" } : {})}
      transition={reduced(motion.land, still)}
    >
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{name}</h5>
          <span className={`${c.itemSub} ${s.state}`}>
            <span className={s.dot} data-online={device.online} aria-hidden="true" />
            <span>{sub}</span>
          </span>
          {uses && <span className={s.uses}>{uses}</span>}
        </div>
        <div className={c.buttons}>
          {canOpen && (
            <button ref={openBtn} type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(name) : common.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
              {open ? common.close : common.open}
            </button>
          )}
          {role !== "phone" && (
            <button ref={moreBtn} type="button" className={c.quiet} aria-expanded={more} aria-label={common.moreFor(name)} onClick={() => { setMore((x) => !x); setAsking(false); }}>
              {common.more}
            </button>
          )}
        </div>
      </div>
      <Fold
        open={open && canOpen}
        className={c.fold}
        onKeyDown={(e) => {
          if (!isEsc(e)) return;
          setOpen(false);
          openBtn.current?.focus();
        }}
      >
        <LendGroup device={device} />
      </Fold>
      <Fold
        open={more}
        className={c.fold}
        onKeyDown={(e) => {
          if (!isEsc(e)) return;
          setMore(false);
          setAsking(false);
          moreBtn.current?.focus();
        }}
      >
        {asking ? (
          <>
            <p className={c.line}>{copy.forgetWill(name)}</p>
            <div className={c.buttons}>
              <button type="button" className={c.danger} onClick={() => { void gone(); }}>
                {copy.forget}
              </button>
              <button ref={cancelBtn} type="button" className={c.quiet} onClick={() => { backToAsk.current = true; setAsking(false); }}>
                {common.cancel}
              </button>
            </div>
          </>
        ) : (
          <div className={c.buttons}>
            <button ref={askBtn} type="button" className={`${c.quiet} ${s.dangerQuiet}`} onClick={() => { setAsking(true); }}>
              {copy.forgetThing(name)}
            </button>
          </div>
        )}
        {error && <p className={c.error} role="alert">{error}</p>}
      </Fold>
    </m.li>
  );
}

function LendGroup({ device }: { device: DeviceRow }) {
  const ask = useAskCindro();
  const { lend, error, retry } = useLend(device.id, true);
  const change = useLendChange(device.id, device.name);
  const value = (k: LendKey, on: boolean) => (change.pending(k) ? "pending" : on ? "on" : "off");
  const note = (k: LendKey) => {
    const n = change.note(k);
    return n ? <p className={c.error} role="status">{n}</p> : null;
  };
  if (error) return <Refusal why={error} onRetry={retry} />;
  // The group shows once Core has said what's allowed: never a switch that guesses.
  if (!lend) return <Skeleton loading onRetry={retry} lines={3}>{null}</Skeleton>;
  return (
    <fieldset className={s.lend}>
      <legend className={srOnly}>{copy.may(device.name)}</legend>
      {lend.paused && (
        <div className={s.paused}>
          <p className={c.waiting}>{copy.pausedLine(device.name)}</p>
          <button type="button" className={c.small} aria-disabled={change.pending("paused") || undefined} onClick={() => { if (!change.pending("paused")) change.set("paused", false); }}>
            {copy.resume}
          </button>
          {change.pending("paused") && <p className={c.waiting}>{uiCopy.waitingForOk}</p>}
          {note("paused")}
        </div>
      )}
      <div className={s.caps}>
        {SWITCHES.map((k) => (
          <div key={k} className={s.cap}>
            <Toggle3 label={copy.switches[k]} hint={copy.hints[k]} icon={ICONS[k]} value={value(k, lend[k])} onChange={(next) => { change.set(k, next); }} />
            {note(k)}
          </div>
        ))}
      </div>
      <div className={s.caution}>
        <Toggle3
          label={copy.real}
          hint={copy.realHint}
          icon={<MousePointer2 />}
          value={value("real", lend.real === "ask")}
          onChange={(on) => { change.set("real", on ? "ask" : "never"); }}
        />
        {note("real")}
      </div>
      {change.error && (
        <div className={c.buttons}>
          <p className={c.error} role="status">{change.error}</p>
          <button type="button" className={c.quiet} onClick={() => { ask(copy.lendAsk(device.name)); }}>
            {copy.askCindro}
          </button>
        </div>
      )}
    </fieldset>
  );
}

const KIND_LABEL: Readonly<Record<CodeKind, string>> = { phone: copy.addPhone, client: copy.addComputer, extension: copy.extension };

function AddArea({ role, empty, pairedName }: { role: LinkRole; empty: boolean; pairedName: string | undefined }) {
  const ui = useDevicesUi();
  const triggers = useRef<Partial<Record<CodeKind, HTMLButtonElement | null>>>({});
  const host = role === "admin";
  const kinds: CodeKind[] = host ? ["phone", "client", "extension"] : ["phone"];
  const back = () => {
    const k = ui.which;
    ui.close();
    if (k) triggers.current[k]?.focus();
  };
  return (
    <div className={s.group}>
      <div className={s.adds}>
        {kinds.map((k) => (
          <button
            key={k}
            ref={(el) => { triggers.current[k] = el; }}
            type="button"
            data-add={k}
            className={empty && k === "phone" ? c.primary : c.small}
            aria-expanded={ui.which === k}
            onClick={() => { ui.start(k); }}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {pairedName && (
        <div role="status">
          <ReceiptPill tone="done" parts={[copy.paired(pairedName)]} />
        </div>
      )}
      {ui.which && <CodeCard kind={ui.which} state={ui.pair} onNew={ui.again} onClose={back} />}
    </div>
  );
}

function CodeCard({ kind, state, onNew, onClose }: { kind: CodeKind; state: PairState; onNew: () => void; onClose: () => void }) {
  const ask = useAskCindro();
  const still = useReducedMotion();
  const code = state.step === "code" ? state.code : undefined;
  const left = useSecondsLeft(code?.expiresAt ?? 0);
  const label = KIND_LABEL[kind];
  const expired = code !== undefined && left === 0;
  const asking = state.step === "asking";
  // New code is one stable button (focus stays on it while the code changes); quiet while the
  // code is fresh, a real button once it's nearly gone or a new one is needed.
  const urgent = expired || state.step === "error" || state.step === "heldNo" || (code !== undefined && left < 60);
  const offerNew = state.step === "code" || asking || state.step === "error" || state.step === "heldNo";
  return (
    <m.div
      role="group"
      aria-label={label}
      className={s.pair}
      layoutId="pair-card"
      initial={still ? { opacity: 0 } : growFrom}
      animate={{ opacity: 1, scale: 1 }}
      transition={reduced(motion.card, still)}
      onKeyDown={(e) => {
        if (isEsc(e)) onClose();
      }}
    >
      <div className={s.pairHead}>
        <span className={s.groupHead} aria-hidden="true">{label}</span>
        <button type="button" className={c.quiet} aria-label={common.closeThing(label)} onClick={onClose}>
          {common.close}
        </button>
      </div>
      {asking && (
        <>
          {kind === "phone" && <div className={s.qrWait} aria-hidden="true" />}
          <p className={c.hint} role="status" aria-busy="true">{copy.making}</p>
        </>
      )}
      {code && <CodeBody kind={kind} code={code} left={left} expired={expired} onAsk={() => { ask(copy.reachAsk); }} />}
      {state.step === "held" && <p className={c.waiting} role="status">{copy.heldCode}</p>}
      {state.step === "heldApplied" && (
        <div className={s.pairText}>
          <p className={c.line} role="status">{copy.heldApplied}</p>
          <button type="button" className={c.small} onClick={() => { ask(copy.pairAsk); }}>
            {copy.askCindro}
          </button>
        </div>
      )}
      {state.step === "heldNo" && <p className={c.error} role="status">{copy.heldNo}</p>}
      {state.step === "error" && <p className={c.error} role="alert">{state.error}</p>}
      <div className={c.buttons}>
        {offerNew && (
          <button type="button" className={urgent ? c.small : c.quiet} aria-disabled={asking || undefined} onClick={() => { if (!asking) onNew(); }}>
            {copy.newCode}
          </button>
        )}
        {code && !expired && <CopyButton text={code.code} label={copy.copyCode} />}
      </div>
    </m.div>
  );
}

function CodeBody({ kind, code, left, expired, onAsk }: { kind: CodeKind; code: Code; left: number; expired: boolean; onAsk: () => void }) {
  const qr = useMemo(() => (kind === "phone" ? qrElements(code.qr) : null), [kind, code.qr]);
  const unreachable = kind === "client" && isLoopback(code.host);
  return (
    <>
      {qr && (
        <div className={s.qr} role="img" aria-label={copy.scan} data-gone={expired || undefined}>
          {qr}
        </div>
      )}
      <div className={s.pairText}>
        {kind === "phone" && <p className={c.hint}>{copy.phoneHint}</p>}
        {kind === "client" && !unreachable && <p className={c.hint}>{copy.computerHint}</p>}
        {unreachable && (
          <>
            <p className={c.error}>{copy.unreachable}</p>
            <button type="button" className={c.small} onClick={onAsk}>
              {copy.askCindro}
            </button>
          </>
        )}
        {kind === "client" && !unreachable && (
          <>
            <span className={s.groupHead}>{copy.address}</span>
            <p className={s.address}>{code.host}</p>
            <CopyButton text={code.host} label={copy.copyAddress} />
          </>
        )}
        <div className={s.codeRow}>
          <CountdownRing left={left} total={code.life / 1000}>
            <span className={s.timer} role="timer" aria-label={copy.codeLeft(clock(left))}>
              {clock(left)}
            </span>
          </CountdownRing>
          <div className={s.codeText}>
            <span className={s.groupHead}>{copy.code}</span>
            <p className={s.code} data-testid="pair-code">{spaced(code.code)}</p>
          </div>
        </div>
        {expired && <p className={c.line} role="status">{copy.ranOut}</p>}
        {kind === "extension" && <p className={c.hint}>{copy.extensionHint}</p>}
      </div>
    </>
  );
}

function Sharing() {
  const view = useSharing(true);
  const { share, turnOn, busy, error } = useShare();
  if (view.kind === "hidden") return null;
  return (
    <div className={s.group}>
      <span className={s.groupHead}>{copy.sharing}</span>
      <p className={c.hint}>{copy.sharingHint}</p>
      {view.kind === "none" ? (
        <div className={c.buttons}>
          <button type="button" className={c.small} aria-disabled={busy !== undefined || undefined} onClick={() => { if (busy === undefined) turnOn(); }}>
            {copy.turnOn}
          </button>
        </div>
      ) : (
        <>
          {view.paused && <p className={c.line}>{copy.sharingOff}</p>}
          <ul className={c.list} aria-label={copy.sharing}>
            {view.envs.map((env) => (
              <li key={env.id} className={s.cap}>
                <Toggle3
                  label={copy.shareThing(env.place)}
                  hint={env.choice === "on" ? copy.shareOn : copy.shareAsks}
                  value={busy === env.id ? "pending" : env.choice === "off" ? "off" : "on"}
                  onChange={(on) => { share(env.id, on ? "ask" : "off"); }}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p className={c.error} role="status">{error}</p>}
    </div>
  );
}
