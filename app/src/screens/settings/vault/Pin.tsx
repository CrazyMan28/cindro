/**
 * Recovery PIN (P07): set once, then only changed (Core has no remove). Two SecureFields that
 * must match and be 6 to 12 digits, compared inside the fields; a change also takes the current
 * PIN. The PIN is sent once in a secure call. A lock says until when; with a fingerprint phone,
 * the line says what the PIN is still for.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { when } from "../../../services/safety";
import { pinOk, usePinChange, useRecoveryPin } from "../../../services/vault";
import { SecureField, type SecureFieldHandle, type SecureShape } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

const EMPTY: SecureShape = { length: 0, digits: true };

const fingerprintPhone = (phones: readonly unknown[]): boolean =>
  phones.some((p) => typeof p === "object" && p !== null && (p as { biometric?: unknown }).biometric === true);

export function PinFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const q = useRecoveryPin();
  const st = q.data;
  const locked = st !== undefined && !st.usable && st.locked_until > 0;
  let line: string | undefined;
  if (st) line = locked ? copy.pin.lockedUntil(when(st.locked_until)) : st.set ? copy.pin.set : copy.pin.notSet;
  return (
    <Fold row="vault-pin" title={copy.pin.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.recoveryPin() }); }}>
      {st && fingerprintPhone(st.approval_phones) && <p className={c.line}>{copy.pin.phoneSigns}</p>}
      {st && <PinForm change={st.set} />}
    </Fold>
  );
}

function PinForm({ change }: { change: boolean }) {
  const pin = usePinChange();
  const current = useRef<SecureFieldHandle>(null);
  const next = useRef<SecureFieldHandle>(null);
  const again = useRef<SecureFieldHandle>(null);
  const [cur, setCur] = useState<SecureShape>(EMPTY);
  const [a, setA] = useState<SecureShape>(EMPTY);
  const [b, setB] = useState<SecureShape>(EMPTY);
  const [same, setSame] = useState(false);
  // The two new PINs are compared inside the fields, never read out.
  const onNext = useCallback((sh: SecureShape) => { setA(sh); setSame(next.current?.sameAs(again.current) ?? false); }, []);
  const onAgain = useCallback((sh: SecureShape) => { setB(sh); setSame(next.current?.sameAs(again.current) ?? false); }, []);
  const ready = pinOk(a.length, a.digits) && b.length === a.length && same && (!change || cur.length > 0) && !pin.busy;

  const save = () => {
    if (!ready) return;
    const value = next.current?.take() ?? "";
    again.current?.clear();
    const currentPin = change ? (current.current?.take() ?? "") : "";
    if (!value) return;
    void pin.run(change ? { pin: value, current_pin: currentPin } : { pin: value });
  };

  const fromPhone = pin.outcome.kind === "failed" && pin.outcome.code === "independent_authorization_required";
  const title = change ? copy.pin.changeTitle : copy.pin.setTitle;
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{title}</legend>
      {change && (
        <label className={c.label}>
          {copy.pin.current}
          <SecureField ref={current} label={copy.pin.current} numeric onShape={setCur} />
        </label>
      )}
      <label className={c.label}>
        {copy.pin.next}
        <SecureField ref={next} label={copy.pin.next} numeric onShape={onNext} />
      </label>
      <label className={c.label}>
        {copy.pin.again}
        <SecureField ref={again} label={copy.pin.again} numeric onShape={onAgain} />
      </label>
      <p className={c.hint}>{copy.pin.rule}</p>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={!ready} onClick={save}>
          {copy.pin.save}
        </button>
      </div>
      {fromPhone ? (
        <p className={c.error} role="status">
          {copy.pin.fromPhone}
        </p>
      ) : (
        <Said outcome={pin.outcome} onAgain={pin.again} canAgain={false} />
      )}
    </fieldset>
  );
}
