/**
 * Phone number (P09, computers only): Twilio's Account SID and Auth token from two hidden fields,
 * sent once in one secure call, with the Twilio number and the public address; Test; which line
 * answers the number; and the verified numbers. A verify code lives only in this fold's state.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import type { CallLine } from "../../../protocol/contractA/methods/phone";
import { qk } from "../../../query/keys";
import { hasLine, lineName, phoneRefusal, useCallerIds, useCallSettings, usePhoneConfig, useTwilioSave, useTwilioSetting, useTwilioTest, useVerify } from "../../../services/phone";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";
import * as s from "./phone.css";

const w = copy.number;

export function PhoneNumberFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const config = usePhoneConfig();
  const twilio = config.data?.twilio;
  let line: string | undefined;
  if (config.data) line = twilio?.configured ? w.connected(twilio.from_number) : w.notConnected;
  else if (config.error) line = phoneRefusal(config.error);
  return (
    <Fold row="calls-number" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneConfig() }); }}>
      <TwilioForm sidSaved={twilio?.has_account_sid === true} tokenSaved={twilio?.has_auth_token === true} from={twilio?.from_number ?? ""} address={twilio?.public_base_url ?? ""} />
      <TestLine />
      <AnswersNumber value={twilio?.inbound_extension ?? ""} />
      <Verified />
    </Fold>
  );
}

function TwilioForm({ sidSaved, tokenSaved, from: savedFrom, address: savedAddress }: { sidSaved: boolean; tokenSaved: boolean; from: string; address: string }) {
  const save = useTwilioSave();
  const sid = useRef<SecureFieldHandle>(null);
  const token = useRef<SecureFieldHandle>(null);
  const [from, setFrom] = useState(savedFrom);
  const [address, setAddress] = useState(savedAddress);
  const fromId = useId();
  const addressId = useId();
  const send = () => {
    if (save.busy) return;
    const patch: Record<string, string> = {};
    const sidValue = sid.current?.take() ?? "";
    const tokenValue = token.current?.take() ?? "";
    if (sidValue) patch.twilio_account_sid = sidValue;
    if (tokenValue) patch.twilio_auth_token = tokenValue;
    patch.twilio_from_number = from.trim();
    patch.twilio_public_base_url = address.trim();
    void save.run({ action: "set", patch });
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{w.twilio}</legend>
      <p className={c.hint}>{w.twilioHint}</p>
      <label className={c.label}>
        <span>
          {w.sid}
          {sidSaved && <span className={c.badgeGood}>{w.savedSecret}</span>}
        </span>
        <SecureField ref={sid} label={w.sid} />
      </label>
      <label className={c.label}>
        <span>
          {w.token}
          {tokenSaved && <span className={c.badgeGood}>{w.savedSecret}</span>}
        </span>
        <SecureField ref={token} label={w.token} />
      </label>
      <label className={c.label} htmlFor={fromId}>
        {w.from}
      </label>
      <input id={fromId} className={c.input} type="tel" autoComplete="off" value={from} onChange={(e) => { setFrom(e.target.value); }} />
      <label className={c.label} htmlFor={addressId}>
        {w.address}
      </label>
      <input id={addressId} className={c.input} type="url" autoComplete="off" value={address} onChange={(e) => { setAddress(e.target.value); }} />
      <p className={c.hint}>{w.addressHint}</p>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={save.busy || undefined} onClick={send}>
          {w.save}
        </button>
      </div>
      <Said outcome={save.outcome} onAgain={save.again} savedWords={w.saved} canAgain={false} />
    </fieldset>
  );
}

function TestLine() {
  const test = useTwilioTest();
  return (
    <div className={c.buttons}>
      <button type="button" className={c.small} aria-disabled={test.busy || undefined} onClick={() => { if (!test.busy) void test.run(); }}>
        {w.test}
      </button>
      {test.result && (
        <p role="status" className={test.result.good ? c.good : c.line}>
          {test.result.words}
        </p>
      )}
    </div>
  );
}

function AnswersNumber({ value }: { value: string }) {
  const settings = useCallSettings();
  const set = useTwilioSetting();
  const id = useId();
  const lines: CallLine[] = settings.data?.bots.filter(hasLine) ?? [];
  if (lines.length === 0) return null;
  return (
    <div className={c.label}>
      <label htmlFor={id}>{w.answers}</label>
      <select
        id={id}
        className={c.input}
        value={value}
        aria-disabled={set.busy || undefined}
        onChange={(e) => { void set.run({ action: "set", patch: { twilio_inbound_extension: e.target.value } }); }}
      >
        {lines.map((b) => (
          <option key={b.extension} value={b.extension}>
            {`${lineName(b)} · ${copy.who.lineOf(b.extension)}`}
          </option>
        ))}
      </select>
      <Said outcome={set.outcome} onAgain={set.again} />
    </div>
  );
}

function Verified() {
  const ids = useCallerIds();
  const verify = useVerify();
  const [adding, setAdding] = useState(false);
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const numberId = useId();
  const nameId = useId();
  const step = verify.step;
  return (
    <div className={c.fold}>
      <h5 className={c.subhead}>{w.verified}</h5>
      <p className={c.hint}>{w.verifiedHint}</p>
      {ids.error && <p className={c.hint}>{phoneRefusal(ids.error)}</p>}
      {ids.data && (
        <ul className={c.list} aria-label={w.verified}>
          {ids.data.caller_ids.map((n) => (
            <li key={n.phone_number} className={c.item}>
              <div className={c.itemText}>
                <span className={c.itemName}>{n.friendly_name || n.phone_number}</span>
                {n.friendly_name && <span className={c.itemSub}>{n.phone_number}</span>}
              </div>
            </li>
          ))}
          {ids.data.caller_ids.length === 0 && <li className={c.hint}>{w.noVerified}</li>}
        </ul>
      )}
      {!adding ? (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { setAdding(true); }}>
            {w.add}
          </button>
        </div>
      ) : (
        <fieldset className={c.form}>
          <legend className={c.legend}>{w.add}</legend>
          <label className={c.label} htmlFor={numberId}>
            {w.number}
          </label>
          <input id={numberId} className={c.input} type="tel" autoComplete="off" value={number} onChange={(e) => { setNumber(e.target.value); }} />
          <label className={c.label} htmlFor={nameId}>
            {w.name}
          </label>
          <input id={nameId} className={c.input} type="text" autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); }} />
          <div className={c.buttons}>
            <button
              type="button"
              className={c.primary}
              aria-disabled={step.kind === "busy" || !number.trim() || undefined}
              onClick={() => { if (step.kind !== "busy" && number.trim()) void verify.start(number.trim(), name.trim()); }}
            >
              {w.verify}
            </button>
            <button
              type="button"
              className={c.quiet}
              onClick={() => {
                setAdding(false);
                verify.reset();
              }}
            >
              {copy.cancel}
            </button>
          </div>
          {(step.kind === "calling" || step.kind === "notYet") && (
            <>
              <p role="status" className={c.line}>
                {step.kind === "calling" ? w.calling(step.number, step.code) : w.notYet(step.number)}
              </p>
              {step.kind === "notYet" && (
                <p className={c.line}>
                  <span className={s.code}>{step.code}</span>
                </p>
              )}
              <div className={c.buttons}>
                <button type="button" className={c.small} onClick={() => { void verify.check(step.number, step.code); }}>
                  {w.check}
                </button>
              </div>
            </>
          )}
          {step.kind === "verified" && (
            <p role="status" className={c.good}>
              {w.isVerified(step.number)}
            </p>
          )}
          {step.kind === "failed" && (
            <p role="alert" className={c.error}>
              {step.why}
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}
