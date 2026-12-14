/**
 * Devices (P04): one line until opened, then each device with what bots may use on it, Forget
 * under More, Add a phone (Core's QR, cleaned), Add a computer and the browser extension's code on
 * Core's own computer, and Sharing where this is a Windows computer that can share.
 */
import { useMemo, useState } from "react";
import { connected as common, devices as copy } from "../../../copy/strings";
import type { DeviceLend } from "../../../protocol/contractA/methods/devices";
import type { LinkRole } from "../../../protocol/link/CoreLink";
import {
  clock,
  type Code,
  type CodeKind,
  type DeviceRow,
  freshDevice,
  kindLabel,
  type LendKey,
  qrElements,
  spaced,
  useDeviceList,
  useForget,
  useLend,
  useLendChange,
  usePairCode,
  useRefetchDevices,
  useRole,
  useSecondsLeft,
  useShare,
  useSharing,
} from "../../../services/devices";
import { Segmented } from "../../../ui/Segmented";
import { Skeleton } from "../../../ui/Skeleton";
import { Toggle3 } from "../../../ui/Toggle3";
import { ui } from "../../../copy/strings";
import * as c from "../connected/connected.css";
import { Section } from "../you/Section";
import * as s from "./devices.css";

const SWITCHES = ["files", "desktop", "claude", "exec"] as const;

export function DevicesSection() {
  const role = useRole();
  const list = useDeviceList();
  const refetch = useRefetchDevices();
  const [open, setOpen] = useState(false);
  const online = list?.filter((d) => d.online).length ?? 0;
  return (
    <Section row="devices" title={copy.title}>
      <Skeleton loading={!list} onRetry={refetch} lines={1}>
        <div className={s.summary}>
          <p className={s.summaryText}>{list && list.length > 0 ? copy.summary(list.length, online) : copy.none}</p>
          <button
            type="button"
            className={c.small}
            aria-expanded={open}
            aria-label={open ? common.closeThing(copy.title) : common.openThing(copy.title)}
            onClick={() => { setOpen((o) => !o); }}
          >
            {open ? common.close : common.open}
          </button>
        </div>
      </Skeleton>
      {open && list && (
        <div className={c.fold}>
          {list.length > 0 && (
            <ul className={c.list} aria-label={copy.title}>
              {list.map((d) => (
                <DeviceItem key={d.id} device={d} role={role} />
              ))}
            </ul>
          )}
          <AddArea role={role} list={list} />
          {role !== "phone" && <Sharing />}
        </div>
      )}
    </Section>
  );
}

function DeviceItem({ device, role }: { device: DeviceRow; role: LinkRole }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);
  const { forget, error } = useForget();
  const name = device.name;
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{name}</h5>
          <span className={c.itemSub}>
            <span className={s.dot} data-online={device.online} aria-hidden="true" />
            {copy.sub(kindLabel(device.kind), device.online ? copy.online : copy.offline)}
          </span>
        </div>
        <div className={c.buttons}>
          <button type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(name) : common.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
            {open ? common.close : common.open}
          </button>
          {role !== "phone" && (
            <button type="button" className={c.quiet} aria-expanded={more} aria-label={common.moreFor(name)} onClick={() => { setMore((m) => !m); setAsking(false); }}>
              {common.more}
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className={c.fold}>
          {role === "phone" ? (
            <p className={c.hint}>{copy.onComputer}</p>
          ) : device.kind === "phone" ? (
            <p className={c.hint}>{copy.onPhone(name)}</p>
          ) : (
            <LendGroup device={device} />
          )}
        </div>
      )}
      {more && (
        <div className={c.fold}>
          {asking ? (
            <>
              <p className={c.line}>{copy.forgetWill(name)}</p>
              <div className={c.buttons}>
                <button type="button" className={c.danger} onClick={() => { void forget(device.id, name); }}>
                  {copy.forget}
                </button>
                <button type="button" className={c.quiet} onClick={() => { setAsking(false); }}>
                  {common.cancel}
                </button>
              </div>
            </>
          ) : (
            <div className={c.buttons}>
              <button type="button" className={c.small} onClick={() => { setAsking(true); }}>
                {copy.forgetThing(name)}
              </button>
            </div>
          )}
          {error && <p className={c.error} role="alert">{error}</p>}
        </div>
      )}
    </li>
  );
}

function LendGroup({ device }: { device: DeviceRow }) {
  const lend = useLend(device.id, true);
  const change = useLendChange(device.id, device.name);
  const refetch = useRefetchDevices();
  const value = (l: DeviceLend, k: LendKey) => (change.pending === k ? "pending" : l[k] === true ? "on" : "off");
  // The group shows once Core has said what's allowed: never a switch that guesses.
  if (!lend) return <Skeleton loading onRetry={refetch} lines={3}>{null}</Skeleton>;
  return (
    <fieldset className={s.lend}>
      <legend className={c.subhead}>{copy.may(device.name)}</legend>
      {SWITCHES.map((k) => (
        <Toggle3 key={k} label={copy.switches[k]} value={value(lend, k)} onChange={(next) => { change.set(k, next); }} />
      ))}
      <div className={s.share}>
        <span className={c.line} aria-hidden="true">{copy.real}</span>
        <Segmented
          label={copy.real}
          options={[
            { id: "never", label: copy.realChoices.never },
            { id: "ask", label: copy.realChoices.ask },
          ]}
          value={lend.real === "ask" ? "ask" : "never"}
          onChange={(next) => { change.set("real", next); }}
        />
      </div>
      <p className={c.hint}>{change.pending === "real" ? ui.waitingForFingerprint : copy.realHint}</p>
      {change.note && <p className={c.error} role="status">{change.note}</p>}
    </fieldset>
  );
}

function AddArea({ role, list }: { role: LinkRole; list: DeviceRow[] }) {
  const pair = usePairCode();
  const [which, setWhich] = useState<CodeKind | undefined>(undefined);
  const [known, setKnown] = useState<ReadonlySet<string> | undefined>(undefined);
  const fresh = which === "extension" ? undefined : freshDevice(list, known);
  const start = (kind: CodeKind) => {
    if (which === kind) {
      setWhich(undefined);
      pair.drop();
      return;
    }
    setWhich(kind);
    setKnown(new Set(list.map((d) => d.id)));
    pair.mint(kind);
  };
  const host = role === "admin";
  return (
    <div className={c.fold}>
      <div className={s.adds}>
        <button type="button" className={c.small} aria-expanded={which === "phone"} onClick={() => { start("phone"); }}>
          {copy.addPhone}
        </button>
        {host && (
          <button type="button" className={c.small} aria-expanded={which === "client"} onClick={() => { start("client"); }}>
            {copy.addComputer}
          </button>
        )}
        {host && (
          <button type="button" className={c.quiet} aria-expanded={which === "extension"} onClick={() => { start("extension"); }}>
            {copy.extension}
          </button>
        )}
      </div>
      {fresh && <p className={c.good} role="status">{copy.paired(fresh.name)}</p>}
      {which && !fresh && (
        <div role="group" aria-label={which === "phone" ? copy.addPhone : which === "client" ? copy.addComputer : copy.extension} className={s.pair}>
          {pair.error ? (
            <div className={s.pairText}>
              <p className={c.error}>{pair.error}</p>
              <NewCode onNew={() => { pair.mint(which); }} />
            </div>
          ) : pair.code ? (
            <Countdown key={`${pair.code.code}:${String(pair.code.expiresAt)}`} kind={which} code={pair.code} onNew={() => { pair.mint(which); }} />
          ) : (
            <p className={c.hint} aria-busy="true">…</p>
          )}
        </div>
      )}
    </div>
  );
}

function NewCode({ onNew }: { onNew: () => void }) {
  return (
    <div className={c.buttons}>
      <button type="button" className={c.small} onClick={onNew}>
        {copy.newCode}
      </button>
    </div>
  );
}

function Countdown({ kind, code, onNew }: { kind: CodeKind; code: Code; onNew: () => void }) {
  const left = useSecondsLeft(code.expiresAt);
  const qr = useMemo(() => (kind === "phone" ? qrElements(code.qr) : null), [kind, code.qr]);
  if (left === 0) {
    return (
      <div className={s.pairText}>
        <p className={c.line}>{copy.ranOut}</p>
        <NewCode onNew={onNew} />
      </div>
    );
  }
  return (
    <>
      {qr && (
        <div className={s.qr} role="img" aria-label={copy.scan}>
          {qr}
        </div>
      )}
      <div className={s.pairText}>
        {kind === "phone" && <p className={c.hint}>{copy.phoneHint}</p>}
        {kind === "client" && <p className={c.hint}>{copy.computerHint}</p>}
        {kind === "client" && code.host && (
          <>
            <span className={c.subhead}>{copy.address}</span>
            <p className={s.address}>{code.host}</p>
          </>
        )}
        <span className={c.subhead}>{copy.code}</span>
        <p className={s.code} data-testid="pair-code">{spaced(code.code)}</p>
        {kind === "extension" && <p className={c.hint}>{copy.extensionHint}</p>}
        <span className={s.timer} role="timer">{clock(left)}</span>
        <NewCode onNew={onNew} />
      </div>
    </>
  );
}

function Sharing() {
  const envs = useSharing(true);
  const { share, error } = useShare();
  if (!envs || envs.length === 0) return null;
  return (
    <div className={c.fold}>
      <span className={c.subhead}>{copy.sharing}</span>
      <p className={c.hint}>{copy.sharingHint}</p>
      <ul className={c.list} aria-label={copy.sharing}>
        {envs.map((env) => (
          <li key={env.id} className={s.share}>
            <span className={c.line} aria-hidden="true">{env.label}</span>
            <Segmented
              label={env.label}
              options={[
                { id: "off", label: copy.shareChoices.off },
                { id: "ask", label: copy.shareChoices.ask },
              ]}
              value={env.choice}
              onChange={(next) => { share(env.id, next); }}
            />
          </li>
        ))}
      </ul>
      {error && <p className={c.error} role="status">{error}</p>}
    </div>
  );
}
